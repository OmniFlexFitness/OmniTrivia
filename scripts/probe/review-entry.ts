/**
 * The review screen's editing tools, checked against the app's own services.
 *
 * The review screen is where a set is shaped before a room sees it, and the
 * ways its tools go wrong are quiet ones: a regenerated question that is the
 * question it replaced in other words, a category rewrite that moves or drops
 * a pinned question, a request that never told the model what to avoid, a
 * saved draft that comes back as something else — or does not come back. So:
 *
 *   1. Two questions that are the same question reworded are caught; two
 *      different questions are not; True/False alone never makes a duplicate.
 *   2. Picking distinct candidates refuses duplicates of what is there and of
 *      each other, and "same idea" mode refuses only the original word for word.
 *   3. Moving and pinning: a move is a move, a drag's new order reads back as
 *      one, and a category rewrite keeps pinned questions where they were —
 *      and replaces only the slots it was asked for, keeping a question moved
 *      in, unpinned or edited during the wait, and the old questions a short
 *      result did not replace.
 *   4. The request the model is sent carries the avoid list, the host's
 *      prompt and the "same idea" block when asked to, and nothing extra
 *      when not; the expert level is there and briefed like the others.
 *   5. Drafts round-trip, and a malformed one is skipped rather than loaded;
 *      an unsaved autosave is told apart from one a saved draft already
 *      holds; a draft opened with typed answers off loses its typed ones.
 *   6. A hand-written question is read by the importer's own rules: a good row
 *      converts, a bad one is refused with the importer's reason, and every
 *      format opened in the editor and saved unchanged is the same question,
 *      its picture, clock and margin included.
 *   7. A reviewed set downloads as a CSV that imports back as the same set.
 *
 * Run it with `npm run check-review-tools`.
 */
import "./dom-stub";
import { Question, QuestionType, RoundConfig } from "../../src/types";
import {
  avoidListFor,
  candidateCount,
  editorRowToQuestion,
  inferMove,
  isNearDuplicate,
  moveItem,
  normalizeForCompare,
  partitionDistinct,
  pickDistinct,
  questionToEditorRow,
  replaceTargets,
  replaceUnlocked,
  roundsForExport,
  roundsWithoutTypedAnswers,
  similarity,
  withReviewIds,
} from "../../src/services/reviewTools";
import {
  AUTOSAVE_ID,
  DRAFTS_KEY,
  MAX_DRAFTS,
  autosaveIsSaved,
  buildDraft,
  clearAutosave,
  defaultDraftName,
  deleteDraft,
  getDraft,
  listDrafts,
  parseDraft,
  parseDrafts,
  readAutosave,
  saveDraft,
  serializeDrafts,
  writeAutosave,
} from "../../src/services/drafts";
import { buildGenerationRequest, questionsFromGenerated } from "../../src/services/claudeService";
import { DIFFICULTY, DIFFICULTY_LEVELS, isDifficulty } from "../../src/services/difficulty";
import { exportRoundsToCSV, parseImportData } from "../../src/services/importService";
import { CHRISTMAS_CATEGORY } from "../../src/constants";

let failures = 0;
const check = (label: string, passed: boolean, detail = ""): void => {
  console.log(`${passed ? "ok  " : "FAIL"} ${label}${detail ? ` — ${detail}` : ""}`);
  if (!passed) failures += 1;
};
const section = (title: string): void => console.log(`\n${title}`);

let seq = 0;
const mc = (text: string, options: string[], correct: number, extra: Partial<Question> = {}): Question => ({
  id: `q${++seq}`,
  category: "Geography",
  text,
  options,
  correctIndex: correct,
  type: QuestionType.MULTIPLE_CHOICE,
  ...extra,
});
const tf = (text: string, value: boolean): Question => ({
  id: `q${++seq}`,
  category: "Science",
  text,
  options: ["True", "False"],
  correctIndex: value ? 0 : 1,
  type: QuestionType.TRUE_FALSE,
});

/* ------------------------------------------------------------------ *
 * 1. Telling questions apart
 * ------------------------------------------------------------------ */

section("1. Reworded duplicates are caught, different questions are not");

const capital = mc("What is the capital of France?", ["Paris", "Lyon", "Nice", "Lille"], 0);
const capitalReworded = mc("Which city is France's capital?", ["Marseille", "Paris", "Bordeaux", "Lyon"], 1);
const eiffel = mc("Which city is home to the Eiffel Tower?", ["Rome", "Paris", "Madrid", "Berlin"], 1);
const mercury = mc("Which planet is closest to the Sun?", ["Venus", "Mercury", "Mars", "Earth"], 1);
const redPlanet = mc("Which planet is known as the Red Planet?", ["Mars", "Venus", "Jupiter", "Saturn"], 0);
const nile = mc("What is the longest river in Africa?", ["Nile", "Congo", "Niger", "Zambezi"], 0);
const nileAgain = mc("Africa's longest river is which one?", ["Congo", "Nile", "Niger", "Orange"], 1);

check(
  "normalizing drops case, punctuation, accents, question words and the possessive",
  normalizeForCompare("What is the CAPITAL of France's?") === normalizeForCompare("capital france") &&
    normalizeForCompare("Café Crème") === normalizeForCompare("cafe creme"),
  `${normalizeForCompare("What is the CAPITAL of France's?")}`,
);
check("the same question reworded is a duplicate", isNearDuplicate(capitalReworded, [capital]), `${similarity(capital, capitalReworded).toFixed(2)}`);
check(
  "a different question with the same answer is a duplicate (same answer in other words)",
  isNearDuplicate(eiffel, [capital]),
  `${similarity(capital, eiffel).toFixed(2)}`,
);
check("a reworded question with the answer moved is a duplicate", isNearDuplicate(nileAgain, [nile]), `${similarity(nile, nileAgain).toFixed(2)}`);
check(
  "two different questions on the same subject are not duplicates",
  !isNearDuplicate(redPlanet, [mercury]) && !isNearDuplicate(mercury, [capital, nile, redPlanet]),
  `${similarity(mercury, redPlanet).toFixed(2)}`,
);
check(
  "identical text is a duplicate whatever the answer",
  isNearDuplicate(mc("What is the capital of France?", ["Lyon", "Paris"], 0), [capital]),
);

const tfA = tf("Sound travels faster in water than in air.", true);
const tfB = tf("Bats are blind.", false);
const tfC = tf("Lightning never strikes the same place twice.", false);
check(
  "true/false statements sharing an answer are not duplicates for it",
  !isNearDuplicate(tfB, [tfC]) && !isNearDuplicate(tfA, [tfB, tfC]),
  `${similarity(tfB, tfC).toFixed(2)}`,
);
check(
  "a small number shared as the answer proves nothing either",
  !isNearDuplicate(
    { ...mc("How many legs does a spider have?", ["8"], 0), type: QuestionType.NUMBER, options: ["8", "0"] },
    [{ ...mc("How many planets are in the Solar System?", ["8"], 0), type: QuestionType.NUMBER, options: ["8", "0"] }],
  ),
);
check(
  "a famous year shared as the answer does",
  isNearDuplicate(
    { ...mc("In what year did Apollo 11 land on the Moon?", []), type: QuestionType.NUMBER, options: ["1969", "0"] },
    [{ ...mc("When did humans first walk on the Moon?", []), type: QuestionType.NUMBER, options: ["1969", "0"] }],
  ),
);

/* ------------------------------------------------------------------ *
 * 2. Picking distinct candidates
 * ------------------------------------------------------------------ */

section("2. Only new questions survive, and they are new to each other too");

const roundNow = [capital, mercury];
const candidates = [
  capitalReworded, // a duplicate of what is there
  nile,
  nileAgain, // a duplicate of the candidate before it
  redPlanet,
  eiffel, // same answer as the capital question
];
const { picked, rejected } = partitionDistinct(candidates, roundNow, 3);
check(
  "duplicates of the round and of earlier candidates are turned away",
  picked.map((q) => q.id).join(",") === [nile.id, redPlanet.id].join(",") &&
    rejected.map((q) => q.id).join(",") === [capitalReworded.id, nileAgain.id, eiffel.id].join(","),
  `picked ${picked.map((q) => q.text).join(" / ")}`,
);
check("pickDistinct stops at the count it was asked for", pickDistinct([nile, redPlanet, tfA], [], 2).length === 2);
check(
  "same-idea mode: sharing the subject and answer is allowed, the original word for word is not",
  pickDistinct([capital, eiffel], [mercury], 1, [capital])[0]?.id === eiffel.id,
);
check(
  "same-idea mode still refuses a copy of another question in the round",
  pickDistinct([redPlanet], [mercury, redPlanet], 1, [capital]).length === 0,
);
check(
  "a request asks for a couple of spare candidates, never fewer than three",
  candidateCount(1) === 3 && candidateCount(2) === 4 && candidateCount(5) === 7,
);
const avoid = avoidListFor([{ roundNumber: 1, category: CHRISTMAS_CATEGORY, questions: [capital, tfB] }]);
check(
  "the avoid list carries each question with the answer it is about",
  avoid[0] === "What is the capital of France? (answer: Paris)" && avoid[1] === "Bats are blind. (answer: False)",
  avoid.join(" | "),
);
// An 80-question game: ten rounds of eight. The request keeps the last sixty
// lines, so writing for round 1 used to drop all of round 1 from the prompt.
const bigGame: RoundConfig[] = Array.from({ length: 10 }, (_, r) => ({
  roundNumber: r + 1,
  category: CHRISTMAS_CATEGORY,
  reviewId: `big-${r + 1}`,
  questions: Array.from({ length: 8 }, (_, i) => mc(`Round ${r + 1} question ${i + 1}?`, ["A", "B", "C", "D"], 0)),
}));
const focused = avoidListFor(bigGame, (round) => round.reviewId === "big-1");
const bigRequest = buildGenerationRequest("Christmas", 3, [QuestionType.MULTIPLE_CHOICE], "school", { avoid: focused });
check(
  "the round being written for goes last in the avoid list, so a big game's cut keeps it",
  focused.length === 80 &&
    focused.slice(-8).every((line) => line.startsWith("Round 1 question")) &&
    bigRequest.includes("Round 1 question 1? (answer: A)") &&
    bigRequest.includes("Round 1 question 8? (answer: A)") &&
    !bigRequest.includes("Round 2 question 1?"),
);
check(
  "without a focus the avoid list is the game in round order, as before",
  avoidListFor(bigGame)[0].startsWith("Round 1 question 1") && avoidListFor(bigGame)[79].startsWith("Round 10 question 8"),
);

/* ------------------------------------------------------------------ *
 * 3. Moving, dragging and pinning
 * ------------------------------------------------------------------ */

section("3. Reordering moves one question, and pins hold their place");

check("moveItem moves down", moveItem(["a", "b", "c", "d"], 0, 2).join("") === "bcad");
check("moveItem moves up", moveItem(["a", "b", "c", "d"], 3, 1).join("") === "adbc");
check("moveItem out of range changes nothing", moveItem(["a", "b"], 0, 5).join("") === "ab" && moveItem(["a", "b"], -1, 0).join("") === "ab");
check(
  "a drag's new order reads back as the single move that made it",
  JSON.stringify(inferMove(["a", "b", "c", "d"], ["b", "c", "a", "d"])) === JSON.stringify({ from: 0, to: 2 }) &&
    JSON.stringify(inferMove(["a", "b", "c", "d"], ["a", "d", "b", "c"])) === JSON.stringify({ from: 3, to: 1 }) &&
    JSON.stringify(inferMove(["a", "b"], ["b", "a"])) === JSON.stringify({ from: 0, to: 1 }) &&
    inferMove(["a", "b", "c"], ["a", "b", "c"]) === null &&
    inferMove(["a", "b", "c", "d"], ["b", "a", "d", "c"]) === null,
);

const [p1, p2, p3, p4] = [nile, mercury, redPlanet, capital];
const [f1, f2, f3] = [tfA, tfB, tfC];
const rewritten = replaceUnlocked([p1, p2, p3, p4], [p2.id, p4.id], [f1, f2]);
check(
  "a category rewrite keeps pinned questions in their places and fills the rest in order",
  rewritten.map((q) => q.id).join(",") === [f1.id, p2.id, f2.id, p4.id].join(","),
);
check(
  "asked for a longer round, the extra questions go on the end",
  replaceUnlocked([p1, p2], [p2.id], [f1, f2, f3]).map((q) => q.id).join(",") === [f1.id, p2.id, f2.id, f3.id].join(","),
);
check(
  "asked for a shorter one, unpinned slots with nothing to fill them go",
  replaceUnlocked([p1, p2, p3], new Set([p3.id]), [f1]).map((q) => q.id).join(",") === [f1.id, p3.id].join(","),
);
// What a category rewrite does when the answer lands on a round that moved on
// while Claude was writing. The targets are the unpinned questions as they
// were when the request went out.
const [a, b, c, x, y] = [nile, mercury, redPlanet, capital, tfA];
const [n1, n2, n3] = [tfB, tfC, mc("Which ocean is largest?", ["Pacific", "Atlantic", "Indian", "Arctic"], 0)];
check(
  "a question moved into the round during the wait is kept, not dropped for want of a fresh one",
  replaceTargets([a, b, c, x], [], [a, b, c], [n1, n2, n3], 0).map((q) => q.id).join(",") ===
    [n1.id, n2.id, n3.id, x.id].join(","),
);
check(
  "a question unpinned during the wait keeps its slot and uses up no fresh question",
  replaceTargets([a, y, b], [], [a, b], [n1, n2], 0).map((q) => q.id).join(",") === [n1.id, y.id, n2.id].join(","),
);
const aEdited = { ...a, text: "Which river is the longest in the world?" };
check(
  "a question edited by hand during the wait is kept: same id, but not the question that was sent",
  replaceTargets([aEdited, b], [], [a, b], [n1, n2], 1).map((q) => q.id).join(",") === [aEdited.id, n1.id, n2.id].join(",") &&
    replaceTargets([aEdited, b], [], [a, b], [n1, n2], 1)[0] === aEdited,
);
check(
  "a question pinned during the wait stays as it is",
  replaceTargets([a, b], [a.id], [a, b], [n1, n2], 0).map((q) => q.id).join(",") === [a.id, n1.id, n2.id].join(","),
);
check(
  "a short result at the round's own length keeps the old questions it did not replace",
  replaceTargets([a, b, c, x], [], [a, b, c, x], [n1], 3).map((q) => q.id).join(",") === [n1.id, b.id, c.id, x.id].join(","),
);
check(
  "a round shortened on purpose still ends at the length chosen, short result or not",
  // Four unpinned, the host asked for two, one came back: one old one stays.
  replaceTargets([a, b, c, x], [], [a, b, c, x], [n1], 1).map((q) => q.id).join(",") === [n1.id, b.id].join(",") &&
    replaceTargets([a, b, c, x], [], [a, b, c, x], [n1, n2], 0).map((q) => q.id).join(",") === [n1.id, n2.id].join(","),
);
const keyed = withReviewIds([
  { roundNumber: 1, category: CHRISTMAS_CATEGORY, questions: [p1] },
  { roundNumber: 2, category: CHRISTMAS_CATEGORY, questions: [p2], reviewId: "kept" },
]);
check(
  "every round gets a handle that survives renumbering, and one it had is kept",
  Boolean(keyed[0].reviewId) && keyed[1].reviewId === "kept" && keyed[0].reviewId !== keyed[1].reviewId,
);

/* ------------------------------------------------------------------ *
 * 4. What the model is told
 * ------------------------------------------------------------------ */

section("4. The request carries the avoid list, the prompt and the same-idea block when asked");

const types = [QuestionType.MULTIPLE_CHOICE, QuestionType.TRUE_FALSE];
const plain = buildGenerationRequest("Science", 3, types, "school");
check(
  "without options it is the request the app has always sent",
  plain.startsWith('Write 3 trivia questions about "Science" for a mixed room.\n' + DIFFICULTY.school.brief) &&
    plain.endsWith('unit is "" unless the format uses one.') &&
    !/Already in this game|host's instructions|Same idea/.test(plain),
);
const withAvoid = buildGenerationRequest("Science", 3, types, "school", {
  avoid: ["What is the capital of France? (answer: Paris)", "x".repeat(400)],
});
check(
  "the avoid list is numbered, under its heading, with long entries cut",
  withAvoid.includes("Already in this game — do NOT repeat any of these, and do not ask about the same fact, person, place, thing or answer in different words:") &&
    withAvoid.includes("1. What is the capital of France? (answer: Paris)") &&
    /\n2\. x{150,160}…/.test(withAvoid) &&
    !withAvoid.includes("x".repeat(200)),
);
const many = buildGenerationRequest("Science", 3, types, "school", {
  avoid: Array.from({ length: 90 }, (_, i) => `Question number ${i}`),
});
check(
  "a long game's avoid list keeps the last sixty lines (see avoidListFor for what goes last)",
  many.includes("60. Question number 89") && !many.includes("Question number 29\n") && !many.includes("61. "),
);
const withPrompt = buildGenerationRequest("Movies", 2, types, "quiz", {
  instructions: `  all about 80s movies ${"y".repeat(900)}`,
});
check(
  "the host's prompt is sent, trimmed and capped, under the format rules",
  withPrompt.includes("The host's instructions for these questions (follow them unless they contradict the format rules): all about 80s movies") &&
    !withPrompt.includes("y".repeat(600)) &&
    withPrompt.indexOf("host's instructions") > withPrompt.indexOf("Formats you may use"),
);
const sameIdea = buildGenerationRequest("Geography", 3, types, "expert", { basis: capital });
check(
  "same-idea mode names the question and its answer, and asks for a new one at the level above",
  sameIdea.includes("Same idea: rewrite this question's idea — the same subject/fact area — as a NEW question at the difficulty above") &&
    sameIdea.includes("do not return the original question: What is the capital of France? (answer: Paris)") &&
    sameIdea.includes(DIFFICULTY.expert.brief),
);
check(
  "blank options add nothing",
  buildGenerationRequest("Science", 3, types, "school", { avoid: [], instructions: "   " }) === plain,
);
check(
  "expert is a fourth level, last, briefed like the others",
  DIFFICULTY_LEVELS.length === 4 &&
    DIFFICULTY_LEVELS[3] === "expert" &&
    isDifficulty("expert") &&
    DIFFICULTY.expert.label === "Expert" &&
    DIFFICULTY.expert.brief.includes("Difficulty: EXPERT") &&
    DIFFICULTY.expert.brief.includes("The test for every question") &&
    DIFFICULTY.expert.brief.includes("Too hard") &&
    /one defensible, verifiable answer/.test(DIFFICULTY.expert.brief),
);
const stamped = questionsFromGenerated(
  "Science",
  [{ type: QuestionType.TRUE_FALSE, text: "Water boils at 100°C at sea level.", options: [], correctAnswer: "True", explanation: "", map: "", unit: "" }],
  1,
  "expert",
);
check("generated questions carry the level they were asked for", stamped[0]?.difficulty === "expert");
check(
  "and an older caller that names no level gets none",
  questionsFromGenerated("Science", [{ type: QuestionType.TRUE_FALSE, text: "Ice floats.", options: [], correctAnswer: "True", explanation: "", map: "", unit: "" }])[0]
    ?.difficulty === undefined,
);

/* ------------------------------------------------------------------ *
 * 5. Drafts
 * ------------------------------------------------------------------ */

section("5. Drafts come back exactly as saved, and a bad one never loads");

const rounds: RoundConfig[] = [
  { roundNumber: 1, category: { id: "science", name: "Science", icon: "🧬", color: "bg-green-500" }, questions: [mercury, tfA], instructions: "nothing about chemistry" },
  { roundNumber: 2, category: CHRISTMAS_CATEGORY, questions: [{ ...capital, difficulty: "quiz" }] },
];
const draft = buildDraft(
  { roundsConfig: rounds, questionDifficulty: "quiz", lockedQuestionIds: [tfA.id, "gone"], imported: false },
  { id: "d1", name: "Friday", now: Date.UTC(2026, 11, 18, 21, 41) },
);
const back = parseDrafts(serializeDrafts([draft]));
check(
  "serialize then parse gives back the same draft",
  back.length === 1 && JSON.stringify(back[0]) === JSON.stringify(draft),
);
check(
  "a draft keeps each category's instructions and only the pins on questions still in it",
  draft.roundInstructions?.["1"] === "nothing about chemistry" &&
    JSON.stringify(draft.lockedQuestionIds) === JSON.stringify([tfA.id]) &&
    draft.totalRounds === 2 &&
    draft.questionsPerRound === 2 &&
    draft.source === "generated",
);
check(
  "the default name says how many rounds, which categories and when",
  /^2 rounds · Science, Christmas · /.test(defaultDraftName(rounds, Date.UTC(2026, 11, 18, 21, 41))),
  defaultDraftName(rounds, Date.UTC(2026, 11, 18, 21, 41)),
);
const imported = buildDraft({ roundsConfig: rounds, questionDifficulty: "school", imported: true }, { id: "d2" });
check("an import with generated questions added is labelled mixed", imported.source === "mixed");

const broken = [
  null,
  "a string",
  { ...draft, version: 2 },
  { ...draft, id: "" },
  { ...draft, roundsConfig: [] },
  { ...draft, roundsConfig: [{ ...rounds[0], questions: [{ ...mercury, options: "Mercury" }] }] },
  { ...draft, roundsConfig: [{ ...rounds[0], questions: [{ ...mercury, id: undefined }] }] },
  { ...draft, roundsConfig: [{ ...rounds[0], questions: [{ ...mercury, type: "ESSAY" }] }] },
  { ...draft, roundsConfig: [{ ...rounds[0], category: { name: "No id" } }] },
  { ...draft, savedAt: "yesterday" },
];
check(
  "every malformed draft is refused",
  broken.every((value) => parseDraft(value) === null),
  broken.filter((value) => parseDraft(value) !== null).map((value) => JSON.stringify(value).slice(0, 60)).join(" | "),
);
const mixedList = parseDrafts(JSON.stringify([...broken, draft]));
check("a list with bad drafts in it still gives back the good one", mixedList.length === 1 && mixedList[0].id === "d1");
check("an unreadable list is an empty one, not a crash", parseDrafts("{not json").length === 0 && parseDrafts(null).length === 0);
const lenient = parseDraft({ ...draft, questionDifficulty: "impossible", totalRounds: 99, name: "" });
check(
  "missing or wrong settings around good rounds are filled in, not fatal",
  lenient !== null && lenient.questionDifficulty === "school" && lenient.totalRounds === 2 && lenient.name.startsWith("2 rounds"),
);

// Through the store this device keeps them in.
const input = { roundsConfig: rounds, questionDifficulty: "quiz" as const, lockedQuestionIds: [], imported: false };
const first = saveDraft(input, { name: "Night one" });
const again = first.ok ? saveDraft(input, { id: first.draft.id }) : first;
check(
  "saving again from a loaded draft overwrites it and keeps its name",
  first.ok && again.ok && listDrafts().length === 1 && listDrafts()[0].name === "Night one" && again.draft.id === first.draft.id,
);
for (let i = 0; i < MAX_DRAFTS + 3; i++) saveDraft(input, { name: `Night ${i}` });
const stored = listDrafts();
check(
  `the list is capped at ${MAX_DRAFTS}, newest first, oldest dropped`,
  stored.length === MAX_DRAFTS && stored[0].name === `Night ${MAX_DRAFTS + 2}` && !stored.some((d) => d.name === "Night one"),
);
deleteDraft(stored[0].id);
check("a deleted draft is gone", listDrafts().length === MAX_DRAFTS - 1 && getDraft(stored[0].id) === null);
window.localStorage.setItem(DRAFTS_KEY, JSON.stringify([{ junk: true }, ...JSON.parse(window.localStorage.getItem(DRAFTS_KEY)!)]));
check("junk in the stored list is skipped", listDrafts().length === MAX_DRAFTS - 1);

const savedOnce = saveDraft(input, { name: "Kept" });
const keptDraft = savedOnce.ok ? savedOnce.draft : null;
const linkedAutosave = buildDraft({ ...input, linkedDraftId: keptDraft?.id ?? null }, { id: AUTOSAVE_ID });
const editedAutosave = buildDraft(
  { ...input, roundsConfig: input.roundsConfig.slice(0, 1), linkedDraftId: keptDraft?.id ?? null },
  { id: AUTOSAVE_ID },
);
const unlinkedAutosave = buildDraft(input, { id: AUTOSAVE_ID });
check(
  "an autosave a saved draft already holds is safe to replace; an unsaved or since-edited one is not",
  keptDraft !== null &&
    autosaveIsSaved(linkedAutosave, listDrafts()) &&
    !autosaveIsSaved(editedAutosave, listDrafts()) &&
    !autosaveIsSaved(unlinkedAutosave, listDrafts()),
);
const typedRounds: RoundConfig[] = [
  {
    roundNumber: 1,
    category: CHRISTMAS_CATEGORY,
    questions: [
      capital,
      { ...mc("Which gas do plants take in?", ["Carbon dioxide"], 0), type: QuestionType.TYPE_ANSWER },
    ],
  },
  {
    roundNumber: 2,
    category: CHRISTMAS_CATEGORY,
    questions: [{ ...mc("Spell reindeer", ["reindeer"], 0), type: QuestionType.TYPE_ANSWER }],
  },
];
const untyped = roundsWithoutTypedAnswers(typedRounds);
check(
  "a draft opened with typed answers off loses its typed questions, and a round left empty",
  untyped.dropped === 2 &&
    untyped.rounds.length === 1 &&
    untyped.rounds[0].questions.length === 1 &&
    untyped.rounds[0].questions[0] === capital &&
    roundsWithoutTypedAnswers([typedRounds[1]]).rounds.length === 0,
);

check(
  "the autosave is its own slot, read back by its own id, and cleared",
  writeAutosave(input) &&
    readAutosave()?.id === AUTOSAVE_ID &&
    getDraft(AUTOSAVE_ID)?.roundsConfig.length === 2 &&
    (clearAutosave(), readAutosave() === null),
);

/* ------------------------------------------------------------------ *
 * 6. Writing one by hand
 * ------------------------------------------------------------------ */

section("6. A hand-written question is read by the importer's rules");

const good = editorRowToQuestion(
  { type: QuestionType.MULTIPLE_CHOICE, question: "Which reindeer has a red nose?", options: ["Rudolph", "Dasher", "Comet", "Blitzen"], correctAnswer: "Rudolph" },
  "Christmas",
  "manual-1",
);
check(
  "a valid row converts, keeping the id it was given",
  "question" in good && good.question.id === "manual-1" && good.question.correctIndex === 0 && good.question.category === "Christmas",
);
const bad = editorRowToQuestion(
  { type: QuestionType.MULTIPLE_CHOICE, question: "Which reindeer has a red nose?", options: ["Dasher", "Comet", "Blitzen"], correctAnswer: "Rudolph" },
  "Christmas",
  "manual-2",
);
check(
  "an invalid row is refused with the importer's own reason",
  "skip" in bad && bad.skip === "the answer matches none of the options",
  "skip" in bad ? bad.skip : "converted",
);
const badMatch = editorRowToQuestion(
  { type: QuestionType.MATCH, question: "Match them", options: ["France Paris", "Spain = Madrid"], correctAnswer: "See the pairs" },
  "Geography",
  "manual-3",
);
check("a match row without pairs is refused for it", "skip" in badMatch && /item = partner/.test(badMatch.skip));
check(
  "an empty question is refused",
  "skip" in editorRowToQuestion({ type: QuestionType.TRUE_FALSE, question: "  ", options: [], correctAnswer: "True" }, "X", "m"),
);

const everyFormat = parseImportData(
  [
    "type,category,question,option1,option2,option3,option4,option5,option6,correctAnswer,explanation,image,margin,unit,timeLimit",
    "MULTIPLE_CHOICE,Science,Which planet is red?,Mars,Venus,Jupiter,Mercury,,,Mars,Iron oxide.,https://example.com/mars.png,,,45",
    "MULTI_SELECT,Science,Which are gas giants?,Jupiter,Mars,Saturn,Venus,,,Jupiter|Saturn,,,,,",
    "TRUE_FALSE,Science,Sound travels faster in water than in air.,,,,,,,True,,,,,",
    "TYPE_ANSWER,Science,Which gas do plants take in?,Carbon dioxide,CO2,,,,,Carbon dioxide,,,,,",
    "SLIDER,History,In what year did Apollo 11 land?,1950,1990,1,1968,1970,,1969,,,high,,",
    "RANGE,Geography,How tall is Everest in metres?,5000,10000,10,,,,8849,,,,m,",
    "NUMBER,Science,How many days are in a leap year?,,,,,,,366,,,,days,",
    "PIN,Geography,Drop a pin on Paris,48.8566,2.3522,600,,,,Paris,,world,,,",
    "PUZZLE,History,Put these in order,World War I,World War II,Korean War,Vietnam War,,,x,,,,,",
    "MATCH,Science,Match the symbol to the element,Au = Gold,Ag = Silver,Fe = Iron,Na = Sodium,,,See the pairs,,,,,",
    "CATEGORIZE,Food,Fruit or vegetable?,Tomato = Fruit,Carrot = Vegetable,Apple = Fruit,Potato = Vegetable,,,See the groups,,,,,",
    "SCRAMBLE,Geography,The Big Apple,,,,,,,New York,,,,,",
  ].join("\n"),
);
const all = Object.values(everyFormat).flatMap((content) => content.questions);
const strip = (q: Question) => JSON.stringify({ ...q, id: "", category: "" });
const unchanged = all.filter((q) => {
  const result = editorRowToQuestion(questionToEditorRow(q), q.category, q.id);
  return "question" in result && strip(result.question) === strip(q);
});
check(
  "every format opened in the editor and saved unchanged is the same question",
  all.length === Object.values(QuestionType).length && unchanged.length === all.length,
  all.filter((q) => !unchanged.includes(q)).map((q) => q.type).join(", "),
);
const pictured = all.find((q) => q.type === QuestionType.MULTIPLE_CHOICE)!;
const margined = all.find((q) => q.type === QuestionType.SLIDER)!;
// What the editor sends when only the question text was changed: the row it
// opened with, plus the typo fix.
const typoFix = (q: Question) => {
  const row = questionToEditorRow(q);
  const result = editorRowToQuestion({ ...row, question: `${row.question} ` }, q.category, q.id);
  return "question" in result ? result.question : null;
};
check(
  "an edit keeps the picture, the clock and the margin the editor has no box for",
  pictured.image === "https://example.com/mars.png" &&
    pictured.timeLimit === 45 &&
    margined.margin === "high" &&
    typoFix(pictured)?.image === pictured.image &&
    typoFix(pictured)?.timeLimit === 45 &&
    typoFix(margined)?.margin === "high",
  JSON.stringify({ image: pictured.image, timeLimit: pictured.timeLimit, margin: margined.margin }),
);

/* ------------------------------------------------------------------ *
 * 7. Download CSV
 * ------------------------------------------------------------------ */

section("7. A reviewed set downloads as a CSV that imports back as the same set");

const twice: RoundConfig[] = [
  { roundNumber: 1, category: { id: "science", name: "Science", icon: "🧬", color: "bg-green-500" }, questions: all.filter((q) => q.category === "Science") },
  { roundNumber: 2, category: { id: "geography", name: "Geography", icon: "🌍", color: "bg-blue-500" }, questions: all.filter((q) => q.category === "Geography") },
  { roundNumber: 3, category: { id: "history", name: "History", icon: "📜", color: "bg-yellow-500" }, questions: all.filter((q) => q.category === "History") },
  { roundNumber: 4, category: { id: "food", name: "Food", icon: "🍔", color: "bg-amber-500" }, questions: all.filter((q) => q.category === "Food") },
];
const csv = exportRoundsToCSV(roundsForExport(twice));
const reimported = Object.values(parseImportData(csv)).flatMap((content) => content.questions);
const sameSet =
  reimported.length === all.length &&
  reimported.every((q) => all.some((original) => strip(original) === strip({ ...q, category: original.category })));
check("every question, in every format, comes back the same", sameSet, `${reimported.length} of ${all.length}`);
check(
  "the export keeps the order the host put each round in",
  reimported.filter((q) => q.category === "Science").map((q) => q.text).join("|") ===
    twice[0].questions.map((q) => q.text).join("|"),
);
const sameCategoryTwice = exportRoundsToCSV(
  roundsForExport([
    { roundNumber: 1, category: CHRISTMAS_CATEGORY, questions: [capital] },
    { roundNumber: 2, category: CHRISTMAS_CATEGORY, questions: [mercury] },
  ]),
);
check("a category played twice exports both of its rounds", sameCategoryTwice.split("\n").length === 3);

console.log(failures === 0 ? "\nAll review-tool checks passed.\n" : `\n${failures} check(s) failed.\n`);
process.exit(failures === 0 ? 0 : 1);
