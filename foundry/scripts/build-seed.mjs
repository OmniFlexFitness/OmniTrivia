/**
 * Builds the datasets the Foundry practice project is loaded from.
 *
 *   node foundry/scripts/build-seed.mjs             # read the live question bank
 *   node foundry/scripts/build-seed.mjs --offline   # read questions.csv instead
 *   node foundry/scripts/build-seed.mjs --bank my-export.csv
 *
 * Writes eight CSV files to foundry/seed/. Two kinds of data come out, and the
 * difference matters:
 *
 * - REAL: categories.csv and questions.csv are the question bank itself, one
 *   row per row of the sheet, reshaped into the columns foundry/ontology/
 *   ontology.json names. category_insights.csv is a header and no rows: it is
 *   the shape of the app's own INSIGHTS export, waiting for a real one.
 * - SYNTHETIC: game_nights.csv, rounds.csv, round_questions.csv, players.csv
 *   and answers.csv are simulated. OmniTrivia keeps no history: a game lives in
 *   the host's browser tab and is gone thirty minutes after it ends (see
 *   foundry/docs/01-source-data.md). So that there is something to build links,
 *   charts and actions on, this deals pretend free-for-all nights out of the
 *   real bank and scores them with the app's own point rules. Every synthetic
 *   row says so in an is_synthetic column.
 *
 * It is deterministic: the same bank gives the same files, byte for byte, so a
 * rebuild shows up in a diff as exactly what changed in the bank.
 *
 * It reads the app's files and imports nothing from src/. It is not part of
 * the build, the dev server or the deploy, and nothing in the app reads what
 * it writes.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const seedDir = join(root, "foundry", "seed");

/* ------------------------------------------------------------------ *
 * Values copied from the app. Each names where it came from, so a change
 * there is a one-line change here. check-seed.mjs does not compare them:
 * they only shape the synthetic nights, never the real question data.
 * ------------------------------------------------------------------ */

/** DEFAULT_QUESTION_BANK in src/constants.ts, as a CSV export of the same tab. */
const BANK_SHEET_ID = "1tEnMpZmax8QIyIrQvKOb5vuXdBhXRhcMh7wP3_CDIXc";
const BANK_GID = "2001";
const BANK_EXPORT_URL = `https://docs.google.com/spreadsheets/d/${BANK_SHEET_ID}/export?format=csv&gid=${BANK_GID}`;

/** CATEGORIES in src/constants.ts: the names that get a built-in icon and colour. */
const BUILT_IN_CATEGORIES = [
  { id: "science", name: "Science", icon: "🧬", color: "bg-green-500" },
  { id: "history", name: "History", icon: "📜", color: "bg-yellow-500" },
  { id: "geography", name: "Geography", icon: "🌍", color: "bg-blue-500" },
  { id: "entertainment", name: "Pop Culture", icon: "🎬", color: "bg-pink-500" },
  { id: "sports", name: "Sports", icon: "⚽", color: "bg-orange-500" },
  { id: "tech", name: "Tech", icon: "💻", color: "bg-purple-500" },
  { id: "art", name: "Art", icon: "🎨", color: "bg-red-500" },
  { id: "literature", name: "Literature", icon: "📚", color: "bg-indigo-500" },
  { id: "music", name: "Music", icon: "🎵", color: "bg-teal-500" },
  { id: "food", name: "Food", icon: "🍔", color: "bg-amber-500" },
];

/** Seconds on the clock per format: src/services/questionTypes.ts. */
const TYPE_SECONDS = {
  MULTIPLE_CHOICE: 15,
  MULTI_SELECT: 25,
  TRUE_FALSE: 12,
  TYPE_ANSWER: 25,
  SLIDER: 25,
  RANGE: 25,
  NUMBER: 25,
  PIN: 35,
  PUZZLE: 45,
  MATCH: 45,
  CATEGORIZE: 45,
  SCRAMBLE: 35,
};

/** answerPoints in src/services/lanes.ts. */
const CORRECT_BASE_POINTS = 100;
const TIME_BONUS_FULL_CLOCK = 150;
const FINAL_QUESTION_MULTIPLIER = 2;
/** PLACE_MULTIPLIERS in src/constants.ts: a free-for-all round's top three. */
const PLACE_MULTIPLIERS = [1.5, 1.25, 1.1];

/* ------------------------------------------------------------------ *
 * CSV in and out
 * ------------------------------------------------------------------ */

/** RFC 4180: quoted fields, doubled quotes, commas and newlines inside quotes. */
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
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      row.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && source[i + 1] === "\n") i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += char;
    }
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((cells) => cells.some((value) => value.trim() !== ""));
};

const csvCell = (value) => {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

const writeCsv = (name, columns, rows) => {
  const lines = [columns.join(","), ...rows.map((row) => columns.map((column) => csvCell(row[column])).join(","))];
  writeFileSync(join(seedDir, name), `${lines.join("\n")}\n`, "utf8");
  return rows.length;
};

/* ------------------------------------------------------------------ *
 * The question bank
 * ------------------------------------------------------------------ */

/** categoryIdFor in src/services/categoryPool.ts. */
const slug = (name) =>
  name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** "Column names are matched ignoring case and spaces" (QUESTION_FORMAT.md). */
const headerKey = (name) => name.toLowerCase().replace(/\s+/g, "");

const isTrueFalse = (value) => /^(true|false)$/i.test(value.trim());

/**
 * The format of a row whose type cell is blank: the flowchart under "How a row
 * becomes a question" in QUESTION_FORMAT.md.
 */
const inferType = (options, correctAnswer) => {
  if (options.length > 0) {
    return options.every(isTrueFalse) ? "TRUE_FALSE" : "MULTIPLE_CHOICE";
  }
  return isTrueFalse(correctAnswer) ? "TRUE_FALSE" : "TYPE_ANSWER";
};

/** readingAllowance in src/services/questionTypes.ts. */
const readingAllowance = (text) => {
  const length = text.trim().replace(/\s+/g, " ").length;
  return Math.min(10, Math.max(0, Math.ceil((length - 80) / 40)));
};

const readBank = async (args) => {
  const offline = args.includes("--offline");
  const bankArg = args.indexOf("--bank");
  if (bankArg !== -1) {
    const path = args[bankArg + 1];
    return { text: readFileSync(path, "utf8"), source: "question-bank", origin: path };
  }
  if (offline) {
    return { text: readFileSync(join(root, "questions.csv"), "utf8"), source: "questions-csv", origin: "questions.csv" };
  }
  const response = await fetch(BANK_EXPORT_URL);
  if (!response.ok) {
    throw new Error(
      `The question bank answered ${response.status}. Run with --offline to build from questions.csv, or --bank <file> for an export you already have.`,
    );
  }
  return { text: await response.text(), source: "question-bank", origin: BANK_EXPORT_URL };
};

const buildQuestions = (text, source) => {
  const [header, ...body] = parseCsv(text);
  const keys = header.map(headerKey);
  const column = (name) => keys.indexOf(name);
  const optionColumns = keys
    .map((key, index) => ({ index, match: /^option(\d+)$/.exec(key) }))
    .filter((entry) => entry.match)
    .sort((a, b) => Number(a.match[1]) - Number(b.match[1]))
    .map((entry) => entry.index);

  const questions = [];
  const categories = new Map();
  const seenIds = new Map();

  body.forEach((cells, rowIndex) => {
    const read = (name) => (column(name) === -1 ? "" : (cells[column(name)] ?? "").trim());
    const categoryName = read("category");
    const questionText = read("question");
    const correctAnswer = read("correctanswer");
    // "category, question and correctAnswer must all have something in them."
    if (!categoryName || !questionText || !correctAnswer) return;

    const options = optionColumns.map((index) => (cells[index] ?? "").trim()).filter(Boolean);
    const statedType = read("type").toUpperCase();
    const type = statedType || inferType(options, correctAnswer);

    // "Names that differ only in capitals are one category."
    const categoryId = slug(categoryName);
    if (!categories.has(categoryId)) {
      const builtIn = BUILT_IN_CATEGORIES.find((entry) => entry.name.toLowerCase() === categoryName.toLowerCase());
      categories.set(categoryId, {
        category_id: categoryId,
        name: categoryName,
        icon: builtIn?.icon ?? "",
        color: builtIn?.color ?? "",
        is_built_in: Boolean(builtIn),
        question_count: 0,
      });
    }
    categories.get(categoryId).question_count += 1;

    // A key that survives the sheet being re-sorted or added to: the same
    // category and wording is the same question. A row number would not be.
    const base = createHash("sha1").update(`${categoryId}\u0000${questionText.toLowerCase()}`).digest("hex").slice(0, 12);
    const repeat = seenIds.get(base) ?? 0;
    seenIds.set(base, repeat + 1);
    const questionId = repeat === 0 ? `q-${base}` : `q-${base}-${repeat + 1}`;

    // The one check the importer makes that a reader of the sheet can make
    // too: a multiple-choice answer has to be one of its options.
    const answerInOptions = options.some((option) => option.toLowerCase() === correctAnswer.toLowerCase());
    const playable = type !== "MULTIPLE_CHOICE" || answerInOptions;

    const sheetLimit = Number.parseFloat(read("timelimit"));
    const timeLimit = Number.isFinite(sheetLimit) && sheetLimit > 0 ? Math.min(120, Math.max(5, sheetLimit)) : null;
    const typeSeconds = TYPE_SECONDS[type];

    const question = {
      question_id: questionId,
      category_id: categoryId,
      category_name: categories.get(categoryId).name,
      question_text: questionText,
      question_type: type,
      type_was_inferred: !statedType,
      correct_answer: correctAnswer,
      options_display: options.join(" | "),
      option_count: options.length,
      explanation: read("explanation"),
      has_explanation: Boolean(read("explanation")),
      image: read("image"),
      margin: read("margin").toLowerCase(),
      unit: read("unit"),
      time_limit_seconds: timeLimit ?? "",
      clock_seconds: typeSeconds ? (timeLimit ?? typeSeconds + readingAllowance(questionText)) : "",
      text_length: questionText.length,
      is_playable: Boolean(typeSeconds) && playable,
      status: "active",
      source,
      source_row: rowIndex + 2,
    };
    options.slice(0, 8).forEach((option, index) => {
      question[`option_${index + 1}`] = option;
    });
    questions.push(question);
  });

  return { questions, categories: [...categories.values()].sort((a, b) => a.name.localeCompare(b.name)) };
};

/* ------------------------------------------------------------------ *
 * Synthetic nights
 * ------------------------------------------------------------------ */

/** mulberry32: small, seeded, and the same on every machine. */
const randomFrom = (seed) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const shuffled = (items, random) => {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
};

/** Made-up handles. Nobody real: the app has never stored a player's name. */
const REGULARS = [
  "Neon Narwhal", "Quizzy Rascal", "Captain Trivia", "Pixel Panda", "The Factoid",
  "Lucky Guess", "Brainwave", "Midnight Owl", "Sir Buzzalot", "Data Otter",
  "Kilo Kiwi", "Rogue Robin", "Vapor Fox", "Maple Moose", "Turbo Tortoise",
  "Echo Finch", "Static Lynx", "Comet Corgi",
];
const AVATARS = ["🐼", "🦊", "🦁", "🐯", "🐸", "🐙", "🦄", "🐲", "🤖", "👽", "👻", "🦉", "🐧", "🦜", "🐨", "🐺", "🦈", "🦋"];

/** How much harder a format plays than plain multiple choice, as a guess. */
const TYPE_DIFFICULTY = {
  MULTIPLE_CHOICE: 0,
  TRUE_FALSE: -0.6,
  MULTI_SELECT: 0.7,
  SLIDER: 0.5,
  RANGE: 0.4,
  NUMBER: 0.9,
  PIN: 0.6,
  PUZZLE: 0.5,
  MATCH: 0.3,
  CATEGORIZE: 0.3,
  SCRAMBLE: 0.2,
};
/** The formats that pay part of the points for a near miss. */
const NEAR_MISS_TYPES = new Set(["SLIDER", "NUMBER", "PIN", "RANGE"]);

const NIGHTS = 12;
const ROUNDS = 6;
const QUESTIONS_PER_ROUND = 5;
/** The first of twelve weekly nights. Fixed, so the files never drift with today's date. */
const FIRST_NIGHT = Date.UTC(2026, 8, 9);

const simulateNights = (questions, categories) => {
  const random = randomFrom(20261216);
  // Typed answers are off unless the host switches them on (README, "Question
  // formats"), so a default night never deals one.
  const dealable = questions.filter((question) => question.is_playable && question.question_type !== "TYPE_ANSWER");
  const byCategory = new Map(categories.map((category) => [category.category_id, []]));
  dealable.forEach((question) => byCategory.get(question.category_id).push(question));
  const playableCategories = categories.filter(
    (category) => byCategory.get(category.category_id).length >= QUESTIONS_PER_ROUND,
  );
  // A small bank (questions.csv has ten categories) plays fewer rounds.
  const rounds = Math.min(ROUNDS, playableCategories.length);

  // Each regular is good at some things and not others, the same way every night.
  const regulars = REGULARS.map((name, index) => ({
    name,
    avatar: AVATARS[index % AVATARS.length],
    skill: (random() - 0.5) * 2,
    affinity: new Map(categories.map((category) => [category.category_id, (random() - 0.5) * 2.4])),
    speed: 0.35 + random() * 0.4,
  }));

  const out = { gameNights: [], rounds: [], roundQuestions: [], players: [], answers: [] };

  for (let night = 0; night < NIGHTS; night += 1) {
    const heldOn = new Date(FIRST_NIGHT + night * 7 * 86400000).toISOString().slice(0, 10);
    const nightId = `gn-${heldOn}`;
    const field = shuffled(regulars, random).slice(0, 8 + Math.floor(random() * 7));
    const players = field.map((regular, index) => ({
      regular,
      player_id: `${nightId}-p${String(index + 1).padStart(2, "0")}`,
      answer_points: 0,
      bonus_points: 0,
      correct: 0,
      answered: 0,
    }));
    const nightCategories = shuffled(playableCategories, random).slice(0, rounds);

    nightCategories.forEach((category, roundIndex) => {
      const roundNumber = roundIndex + 1;
      const roundId = `${nightId}-r${String(roundNumber).padStart(2, "0")}`;
      const roundQuestions = shuffled(byCategory.get(category.category_id), random).slice(0, QUESTIONS_PER_ROUND);
      const roundPoints = new Map(players.map((player) => [player.player_id, 0]));

      out.rounds.push({
        round_id: roundId,
        game_night_id: nightId,
        round_number: roundNumber,
        category_id: category.category_id,
        bracket_side: "freeForAll",
        question_count: roundQuestions.length,
        is_synthetic: true,
      });

      roundQuestions.forEach((question, questionIndex) => {
        const position = questionIndex + 1;
        out.roundQuestions.push({ round_id: roundId, question_id: question.question_id, position });
        const seconds = question.clock_seconds;
        const multiplier = position === roundQuestions.length ? FINAL_QUESTION_MULTIPLIER : 1;

        players.forEach((player) => {
          const { regular } = player;
          const answered = random() > 0.04;
          const ability = regular.skill + regular.affinity.get(category.category_id) - TYPE_DIFFICULTY[question.question_type];
          const correct = answered && random() < 1 / (1 + Math.exp(-(0.4 + ability)));
          // A miss on a "how close" format sometimes still scores part.
          const close = answered && !correct && NEAR_MISS_TYPES.has(question.question_type) && random() < 0.35;
          const credit = correct ? 1 : close ? Math.round((0.2 + random() * 0.6) * 100) / 100 : 0;
          const timeLeft = answered ? Math.round(seconds * Math.min(0.95, regular.speed + (random() - 0.5) * 0.4) * 10) / 10 : 0;
          const safeTimeLeft = Math.max(0, timeLeft);
          const points =
            credit <= 0
              ? 0
              : Math.round(credit * (CORRECT_BASE_POINTS + safeTimeLeft * (TIME_BONUS_FULL_CLOCK / Math.max(1, seconds))) * multiplier);

          player.answer_points += points;
          player.answered += answered ? 1 : 0;
          player.correct += correct ? 1 : 0;
          roundPoints.set(player.player_id, roundPoints.get(player.player_id) + points);

          out.answers.push({
            answer_id: `${roundId}-q${position}-${player.player_id.slice(-3)}`,
            game_night_id: nightId,
            round_id: roundId,
            player_id: player.player_id,
            question_id: question.question_id,
            category_id: category.category_id,
            question_position: position,
            answered,
            is_correct: correct,
            credit,
            points,
            time_left_seconds: safeTimeLeft,
            clock_seconds: seconds,
            is_synthetic: true,
          });
        });
      });

      // A free-for-all round's top three count the round again, in part:
      // round points times (multiplier - 1). A round of zero places nobody.
      [...roundPoints.entries()]
        .filter(([, points]) => points > 0)
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, PLACE_MULTIPLIERS.length)
        .forEach(([playerId, points], place) => {
          players.find((player) => player.player_id === playerId).bonus_points += Math.round(
            points * (PLACE_MULTIPLIERS[place] - 1),
          );
        });
    });

    const ranked = [...players].sort(
      (a, b) => b.answer_points + b.bonus_points - (a.answer_points + a.bonus_points) || a.player_id.localeCompare(b.player_id),
    );
    ranked.forEach((player, index) => {
      out.players.push({
        player_id: player.player_id,
        game_night_id: nightId,
        name: player.regular.name,
        avatar: player.regular.avatar,
        is_bot: false,
        answer_points: player.answer_points,
        bonus_points: player.bonus_points,
        final_score: player.answer_points + player.bonus_points,
        final_place: index + 1,
        questions_answered: player.answered,
        questions_correct: player.correct,
        is_synthetic: true,
      });
    });

    out.gameNights.push({
      game_night_id: nightId,
      game_name: `Trivia Night ${heldOn}`,
      held_on: heldOn,
      format: "free-for-all",
      total_rounds: rounds,
      questions_per_round: QUESTIONS_PER_ROUND,
      player_count: players.length,
      champion_player_id: ranked[0].player_id,
      champion_name: ranked[0].regular.name,
      status: "played",
      notes: "",
      is_synthetic: true,
    });
  }

  out.players.sort((a, b) => a.player_id.localeCompare(b.player_id));
  return out;
};

/* ------------------------------------------------------------------ *
 * Run
 * ------------------------------------------------------------------ */

const QUESTION_COLUMNS = [
  "question_id", "category_id", "category_name", "question_text", "question_type", "type_was_inferred",
  "correct_answer", "options_display", "option_count",
  "option_1", "option_2", "option_3", "option_4", "option_5", "option_6", "option_7", "option_8",
  "explanation", "has_explanation", "image", "margin", "unit", "time_limit_seconds", "clock_seconds",
  "text_length", "is_playable", "status", "source", "source_row",
];

const bank = await readBank(process.argv.slice(2));
const { questions, categories } = buildQuestions(bank.text, bank.source);
if (questions.length === 0) throw new Error(`No questions could be read from ${bank.origin}.`);
const nights = simulateNights(questions, categories);

mkdirSync(seedDir, { recursive: true });
const written = {
  "categories.csv": writeCsv("categories.csv", ["category_id", "name", "icon", "color", "is_built_in", "question_count"], categories),
  "questions.csv": writeCsv("questions.csv", QUESTION_COLUMNS, questions),
  "category_insights.csv": writeCsv("category_insights.csv", ["category", "likes", "votes", "ballots", "rounds_played", "last_seen"], []),
  "game_nights.csv": writeCsv(
    "game_nights.csv",
    ["game_night_id", "game_name", "held_on", "format", "total_rounds", "questions_per_round", "player_count", "champion_player_id", "champion_name", "status", "notes", "is_synthetic"],
    nights.gameNights,
  ),
  "rounds.csv": writeCsv("rounds.csv", ["round_id", "game_night_id", "round_number", "category_id", "bracket_side", "question_count", "is_synthetic"], nights.rounds),
  "round_questions.csv": writeCsv("round_questions.csv", ["round_id", "question_id", "position"], nights.roundQuestions),
  "players.csv": writeCsv(
    "players.csv",
    ["player_id", "game_night_id", "name", "avatar", "is_bot", "answer_points", "bonus_points", "final_score", "final_place", "questions_answered", "questions_correct", "is_synthetic"],
    nights.players,
  ),
  "answers.csv": writeCsv(
    "answers.csv",
    ["answer_id", "game_night_id", "round_id", "player_id", "question_id", "category_id", "question_position", "answered", "is_correct", "credit", "points", "time_left_seconds", "clock_seconds", "is_synthetic"],
    nights.answers,
  ),
};

const byType = new Map();
questions.forEach((question) => byType.set(question.question_type, (byType.get(question.question_type) ?? 0) + 1));

console.log(`Read ${bank.origin}`);
console.log(`${questions.length} questions across ${categories.length} categories`);
[...byType.entries()].sort((a, b) => b[1] - a[1]).forEach(([type, count]) => console.log(`  ${String(count).padStart(5)}  ${type}`));
console.log(`${questions.filter((question) => !question.is_playable).length} marked unplayable`);
console.log("");
Object.entries(written).forEach(([name, count]) => console.log(`  ${String(count).padStart(5)} rows  foundry/seed/${name}`));
