/**
 * Checks foundry/seed/ against foundry/ontology/ontology.json.
 *
 *   node foundry/scripts/check-seed.mjs
 *
 * The seed files are what gets uploaded to Foundry and the ontology file is
 * what gets built on top of them, by hand. This is what stops the two drifting
 * apart: a column the design names that the file does not have, a primary key
 * that repeats (a failed build in Foundry), a foreign key that points at
 * nothing (a link with nothing on the end of it), or a value that will not
 * read as the type the design gives it.
 *
 * It needs no network and no dependencies. It exits 1 on the first run that
 * finds anything wrong.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const ontology = JSON.parse(readFileSync(join(root, "ontology", "ontology.json"), "utf8"));

const parseCsv = (text) => {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  const source = text.replace(/^﻿/, "");
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") {
      row.push(cell);
      cell = "";
    } else if (char === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += char;
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
};

const readTable = (name) => {
  const [header, ...body] = parseCsv(readFileSync(join(root, "seed", name), "utf8"));
  return { header, rows: body.map((cells) => Object.fromEntries(header.map((column, index) => [column, cells[index] ?? ""]))) };
};

const TYPE_CHECKS = {
  String: () => true,
  Integer: (value) => /^-?\d+$/.test(value),
  Double: (value) => /^-?\d+(\.\d+)?$/.test(value),
  Boolean: (value) => value === "true" || value === "false",
  Date: (value) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)),
};

let failures = 0;
const report = (ok, label, detail = "") => {
  if (!ok) failures += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? ` — ${detail}` : ""}`);
};

const tables = new Map();
const table = (name) => {
  if (!tables.has(name)) tables.set(name, readTable(name));
  return tables.get(name);
};
const objectType = (apiName) => ontology.objectTypes.find((entry) => entry.apiName === apiName);
const columnOf = (type, propertyApiName) => type.properties.find((property) => property.apiName === propertyApiName)?.column;
const keysOf = (apiName) => {
  const type = objectType(apiName);
  return new Set(table(type.dataset).rows.map((row) => row[columnOf(type, type.primaryKey)]));
};

for (const type of ontology.objectTypes) {
  const { header, rows } = table(type.dataset);
  const backed = type.properties.filter((property) => property.column);

  const missing = backed.filter((property) => !header.includes(property.column)).map((property) => property.column);
  report(missing.length === 0, `${type.apiName}: every property's column is in ${type.dataset}`, missing.join(", "));

  const unmapped = header.filter((column) => !backed.some((property) => property.column === column));
  report(unmapped.length === 0, `${type.apiName}: every column of ${type.dataset} is a property`, unmapped.join(", "));

  const apiNames = type.properties.map((property) => property.apiName);
  report(new Set(apiNames).size === apiNames.length, `${type.apiName}: property names are unique`);
  report(apiNames.includes(type.primaryKey) && apiNames.includes(type.titleKey), `${type.apiName}: primary key and title key are properties`);

  const keyColumn = columnOf(type, type.primaryKey);
  const keys = rows.map((row) => row[keyColumn]);
  const blank = keys.filter((key) => key === "").length;
  report(blank === 0 && new Set(keys).size === keys.length, `${type.apiName}: ${keyColumn} is filled in and unique`, `${keys.length} rows`);

  const badValues = [];
  for (const property of backed) {
    const check = TYPE_CHECKS[property.type];
    if (!check) {
      badValues.push(`${property.apiName} has unknown type ${property.type}`);
      continue;
    }
    const bad = rows.find((row) => row[property.column] !== "" && !check(row[property.column]));
    if (bad) badValues.push(`${property.column}="${bad[property.column]}" is not ${property.type}`);
  }
  report(badValues.length === 0, `${type.apiName}: every value reads as its property's type`, badValues.join("; "));

  for (const property of backed.filter((entry) => entry.foreignKey)) {
    const targets = keysOf(property.foreignKey);
    const orphans = rows.filter((row) => row[property.column] !== "" && !targets.has(row[property.column])).length;
    report(orphans === 0, `${type.apiName}.${property.apiName} points at a ${property.foreignKey} that exists`, orphans ? `${orphans} do not` : "");
  }
}

for (const link of ontology.linkTypes) {
  const from = objectType(link.from);
  const to = objectType(link.to);
  if (!from || !to) {
    report(false, `link ${link.apiName}: both ends are object types`);
    continue;
  }
  if (link.cardinality === "many-to-many") {
    const { rows } = table(link.joinDataset);
    const [fromColumn, toColumn] = link.joinColumns;
    const fromKeys = keysOf(link.from);
    const toKeys = keysOf(link.to);
    const orphans = rows.filter((row) => !fromKeys.has(row[fromColumn]) || !toKeys.has(row[toColumn])).length;
    const pairs = new Set(rows.map((row) => `${row[fromColumn]}\u0000${row[toColumn]}`));
    report(orphans === 0 && pairs.size === rows.length, `link ${link.apiName}: every pair in ${link.joinDataset} joins two objects, once`, `${rows.length} pairs`);
  } else {
    const [typeName, propertyName] = link.foreignKey.split(".");
    const property = objectType(typeName)?.properties.find((entry) => entry.apiName === propertyName);
    report(Boolean(property) && typeName === link.to && property.foreignKey === link.from, `link ${link.apiName}: ${link.foreignKey} is a foreign key to ${link.from}`);
  }
}

for (const action of ontology.actionTypes) {
  const unknown = action.parameters.map((parameter) => parameter.type).filter((type) => type.startsWith("Trivia") && !objectType(type));
  report(unknown.length === 0, `action ${action.apiName}: its object parameters are object types`, unknown.join(", "));
}
for (const type of ontology.objectTypes) {
  for (const property of type.properties.filter((entry) => entry.editedBy)) {
    const unknown = property.editedBy.filter((name) => !ontology.actionTypes.some((action) => action.apiName === name));
    report(unknown.length === 0, `${type.apiName}.${property.apiName}: the actions that edit it exist`, unknown.join(", "));
  }
}

// The synthetic nights have to add up, or a chart built on them teaches the wrong thing.
const players = table("players.csv").rows;
const answers = table("answers.csv").rows;
const pointsByPlayer = new Map();
answers.forEach((answer) => pointsByPlayer.set(answer.player_id, (pointsByPlayer.get(answer.player_id) ?? 0) + Number(answer.points)));
const offPlayers = players.filter(
  (player) =>
    Number(player.answer_points) !== (pointsByPlayer.get(player.player_id) ?? 0) ||
    Number(player.final_score) !== Number(player.answer_points) + Number(player.bonus_points),
).length;
report(offPlayers === 0, "every player's score is the sum of their answers plus their bonuses", offPlayers ? `${offPlayers} are not` : `${players.length} players`);

const championsOk = table("game_nights.csv").rows.every((night) => {
  const field = players.filter((player) => player.game_night_id === night.game_night_id);
  const first = field.find((player) => player.final_place === "1");
  return field.length === Number(night.player_count) && first?.player_id === night.champion_player_id &&
    field.every((player) => Number(player.final_score) <= Number(first.final_score));
});
report(championsOk, "every night's champion is its highest scorer, and its player count is right");

const synthetic = ontology.objectTypes.filter((type) => type.data === "synthetic");
const unlabelled = synthetic.filter((type) => table(type.dataset).rows.some((row) => row.is_synthetic !== "true")).map((type) => type.dataset);
report(unlabelled.length === 0, "every synthetic row says it is synthetic", unlabelled.join(", "));

console.log("");
console.log(
  `${ontology.objectTypes.length} object types, ${ontology.linkTypes.length} link types, ${ontology.actionTypes.length} action types — ` +
    (failures === 0 ? "the seed matches the design." : `${failures} check(s) failed.`),
);
process.exit(failures === 0 ? 0 : 1);
