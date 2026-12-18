import { CategoryContent, Question, QuestionType, RoundConfig } from "../types";
import { QuestionRow, RowResult, rowToQuestion } from "./importService";
import { MAP_FRAMES, geoFromPinTarget, mapKeyFor } from "./mapProjection";

/**
 * The review screen's editing tools, minus the screen.
 *
 * The review screen is where a generated or imported set becomes the night
 * the host means to run: questions rewritten, reordered, pinned, written by
 * hand, whole categories added and dropped. Everything here is a pure
 * function over that content, for the same reason `questionSet` is: the
 * context can call it from an async action without caring about React, and
 * `scripts/check-review-tools.mjs` can drive it with no browser in the way.
 *
 * The part worth explaining is **distinctness**. The first regenerate button
 * asked Claude for "one question about Science" and swapped in whatever came
 * back — and what came back was very often the question it replaced, in
 * different words, or the question two slots down. The model has no idea
 * what is already on the screen, and every category has a few favourite
 * answers. So a regeneration now tells the model what to avoid (see
 * `buildGenerationRequest`), asks for more candidates than it needs, and then
 * checks every candidate here against what is already in the round, keeping
 * only the ones that are really new. A near-duplicate is refused rather than
 * accepted: swapping a question for itself is the bug, not a fallback.
 */

/* ------------------------------------------------------------------ *
 * Telling two questions apart
 * ------------------------------------------------------------------ */

/**
 * Words that say nothing about what a question is about: the question words,
 * the glue, and the filler trivia is written in ("which of these is known
 * as…"). Two questions that share only these share nothing.
 */
const STOPWORDS = new Set(
  (
    "a an the and or but nor of to in on at by for from with without into onto " +
    "about as is are was were be been being am do does did done has have had " +
    "it its it's this that these those there here then than so such " +
    "what which who whom whose when where why how whats " +
    "i you he she we they me him her us them my your his our their " +
    "can could would should will shall may might must " +
    "not no yes true false " +
    "one ones first name named called known famous following most more many much " +
    "also only just very ever often usually typically commonly " +
    "drop pin put order match sort these those each every all any some " +
    "s t"
  ).split(" "),
);

/**
 * Text as it is compared: lower case, accents and punctuation gone, the
 * possessive 's dropped, and a light plural stem — so "France's capital" and
 * "the capital of France" come out as the same two words.
 */
export const compareTokens = (text: string): string[] =>
  (text ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’ʼ]s\b/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((word) => word && !STOPWORDS.has(word))
    .map((word) => (word.length > 4 && word.endsWith("es") && !word.endsWith("ses") ? word.slice(0, -2) : word))
    .map((word) => (word.length > 3 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word));

/** The comparable form of a piece of text, as one string. */
export const normalizeForCompare = (text: string): string => compareTokens(text).join(" ");

/** Every option an answer could be, normalized, for an answer comparison. */
const normalAnswer = (value: string | undefined): string =>
  (value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/^(the|a|an)\s+/, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/**
 * The answer a question is marked right for, read the way the game reads it:
 * the correct option for the choice types, the canonical spelling for a
 * typed answer or a scramble, the number for the number types, the place for
 * a pin, and the whole order or set of pairs for a puzzle.
 */
export const correctAnswerOf = (question: Question): string => {
  const options = question.options ?? [];
  switch (question.type ?? QuestionType.MULTIPLE_CHOICE) {
    case QuestionType.MULTI_SELECT:
      return (question.correctIndices ?? [question.correctIndex])
        .map((index) => options[index])
        .filter(Boolean)
        .join(" | ");
    case QuestionType.TRUE_FALSE:
      return options[question.correctIndex] ?? "";
    case QuestionType.SLIDER:
    case QuestionType.RANGE:
      return options[3] === options[4] ? `${options[3] ?? ""}` : `${options[3]}-${options[4]}`;
    case QuestionType.NUMBER:
    case QuestionType.TYPE_ANSWER:
    case QuestionType.SCRAMBLE:
    case QuestionType.PIN:
      return options[0] ?? "";
    case QuestionType.PUZZLE:
      return options.join(" | ");
    case QuestionType.MATCH:
    case QuestionType.CATEGORIZE:
      return options.map((item, i) => `${item} = ${question.pairs?.[i] ?? ""}`).join(" | ");
    default:
      return options[question.correctIndex] ?? "";
  }
};

/**
 * Answers that two different questions share all the time, and so prove
 * nothing: true and false, yes and no, the puzzles' stand-in answers, and
 * small numbers — "4" answers a hundred different questions.
 */
const isTrivialAnswer = (answer: string): boolean =>
  answer.length < 2 ||
  /^(true|false|yes|no|see the pairs|see the groups)$/.test(answer) ||
  /^\d{1,2}$/.test(answer);

export interface QuestionSignature {
  /** The question's words, normalized, as a set. */
  tokens: string[];
  /** The normalized question, for an exact comparison. */
  text: string;
  /** The normalized correct answer, or "" when it proves nothing. */
  answer: string;
}

export const questionSignature = (question: Question): QuestionSignature => {
  const tokens = [...new Set(compareTokens(question.text))];
  const answer = normalAnswer(correctAnswerOf(question));
  return {
    tokens,
    text: tokens.join(" "),
    answer: isTrivialAnswer(answer) ? "" : answer,
  };
};

/**
 * How alike two questions are, from 0 to 1.
 *
 * The share of words they have in common (Jaccard), raised when they are
 * marked right for the same answer: "What is the capital of France?" and
 * "Which city is home to the Eiffel Tower?" share one word and one answer,
 * and a room would call them the same question. A shared answer alone is
 * worth 0.6 — on its own enough to count as a duplicate at the default
 * threshold — because the request this guards asks the model not to ask
 * "about the same … answer in different words". True/false, "yes" and small
 * numbers never count as a shared answer (see `isTrivialAnswer`).
 */
export const similarity = (a: Question, b: Question): number => {
  const sa = questionSignature(a);
  const sb = questionSignature(b);
  if (sa.text && sa.text === sb.text) return 1;

  const setB = new Set(sb.tokens);
  const shared = sa.tokens.filter((token) => setB.has(token)).length;
  const union = new Set([...sa.tokens, ...sb.tokens]).size;
  const jaccard = union === 0 ? 0 : shared / union;

  const sameAnswer = Boolean(sa.answer) && sa.answer === sb.answer;
  return sameAnswer ? Math.max(jaccard, 0.6 + 0.4 * jaccard) : jaccard;
};

/** The line a duplicate is drawn at. Tuned by the probe's examples. */
export const DUPLICATE_THRESHOLD = 0.6;

/** The same question once its wording is normalized — always a duplicate. */
export const sameText = (a: Question, b: Question): boolean => {
  const ta = normalizeForCompare(a.text);
  return ta !== "" ? ta === normalizeForCompare(b.text) : a.text.trim() === b.text.trim();
};

/** Whether a candidate is too close to anything already there. */
export const isNearDuplicate = (
  candidate: Question,
  existing: readonly Question[],
  threshold: number = DUPLICATE_THRESHOLD,
): boolean =>
  existing.some((other) => sameText(candidate, other) || similarity(candidate, other) >= threshold);

export interface DistinctPick {
  picked: Question[];
  /** The candidates turned away, for the retry's avoid list. */
  rejected: Question[];
}

/**
 * The first `count` candidates that are new: not a near duplicate of
 * anything in `existing`, of anything in `exactOnly` word for word, or of a
 * candidate already picked — a model asked for three questions sometimes
 * writes the same one twice.
 *
 * `exactOnly` is for "same idea" mode, where the candidate is *supposed* to
 * share its subject and maybe its answer with the original, so only the
 * original reworded to nothing new — the same text — is refused.
 */
export const partitionDistinct = (
  candidates: readonly Question[],
  existing: readonly Question[],
  count: number,
  exactOnly: readonly Question[] = [],
): DistinctPick => {
  const picked: Question[] = [];
  const rejected: Question[] = [];
  for (const candidate of candidates) {
    if (picked.length >= count) break;
    const duplicate =
      exactOnly.some((other) => sameText(candidate, other)) ||
      isNearDuplicate(candidate, [...existing, ...picked]);
    (duplicate ? rejected : picked).push(candidate);
  }
  return { picked, rejected };
};

export const pickDistinct = (
  candidates: readonly Question[],
  existing: readonly Question[],
  count: number,
  exactOnly: readonly Question[] = [],
): Question[] => partitionDistinct(candidates, existing, count, exactOnly).picked;

/**
 * How many questions to ask the model for when `needed` have to survive the
 * check: a couple spare, and never fewer than three, because a request for
 * one question gets the model's single favourite answer every time.
 */
export const candidateCount = (needed: number): number => Math.max(3, needed + 2);

/** One line of the avoid list: the question and the answer it is about. */
export const avoidLine = (question: Question): string => {
  const answer = correctAnswerOf(question).trim();
  return answer ? `${question.text} (answer: ${answer})` : question.text;
};

/**
 * Every question in the game, as the avoid list a regeneration sends.
 *
 * The request keeps only the LAST sixty lines of this list
 * (`buildGenerationRequest`), so the order is the priority. With `focus`,
 * that round's questions go last, after every other round, and so they are
 * the ones a big game never cuts: writing for round 1 of an 80-question game,
 * the model is still told what round 1 already asks, and it is the far-off
 * rounds that fall off instead. Without it, the rounds in game order.
 */
export const avoidListFor = (
  rounds: readonly RoundConfig[],
  focus?: (round: RoundConfig) => boolean,
): string[] => {
  if (!focus) return rounds.flatMap((round) => round.questions.map(avoidLine));
  const others = rounds.filter((round) => !focus(round));
  const target = rounds.filter((round) => focus(round));
  return [...others, ...target].flatMap((round) => round.questions.map(avoidLine));
};

/* ------------------------------------------------------------------ *
 * Rearranging a round
 * ------------------------------------------------------------------ */

/** The list with the item at `from` moved to `to`. Out of range, unchanged. */
export const moveItem = <T,>(list: readonly T[], from: number, to: number): T[] => {
  const out = [...list];
  if (from < 0 || from >= out.length || to < 0 || to >= out.length || from === to) return out;
  const [item] = out.splice(from, 1);
  out.splice(to, 0, item);
  return out;
};

/**
 * Which single move turns `before` into `after`, or null when it is not one.
 *
 * A drag hands back the whole new order, one slot at a time as the item
 * passes its neighbours; the context takes a move. This reads the move back
 * out of the order, so the drag goes through the same `moveQuestion` the
 * arrow buttons use.
 */
export const inferMove = (
  before: readonly string[],
  after: readonly string[],
): { from: number; to: number } | null => {
  if (before.length !== after.length) return null;
  let first = 0;
  while (first < before.length && before[first] === after[first]) first++;
  if (first === before.length) return null;
  let last = before.length - 1;
  while (last > first && before[last] === after[last]) last--;
  const down = { from: first, to: last };
  const up = { from: last, to: first };
  const same = (move: { from: number; to: number }) => {
    const moved = moveItem(before, move.from, move.to);
    return moved.every((id, i) => id === after[i]);
  };
  return same(down) ? down : same(up) ? up : null;
};

/**
 * A round rewritten around its pinned questions.
 *
 * Every pinned question stays where it is; every other slot takes the next
 * fresh question, in order. Fresh questions left over are appended (the host
 * asked for a longer round), and an unpinned slot with no fresh question left
 * for it goes (a shorter one). So the result is always the pinned questions
 * plus every fresh one.
 */
export const replaceUnlocked = (
  questions: readonly Question[],
  lockedIds: ReadonlySet<string> | readonly string[],
  fresh: readonly Question[],
): Question[] => {
  const locked = lockedIds instanceof Set ? lockedIds : new Set(lockedIds as readonly string[]);
  const queue = [...fresh];
  const out: Question[] = [];
  for (const question of questions) {
    if (locked.has(question.id)) out.push(question);
    else if (queue.length > 0) out.push(queue.shift()!);
  }
  return [...out, ...queue];
};

/**
 * A round rewritten when the new questions arrive, by the plan made when
 * they were asked for.
 *
 * `replaceUnlocked` works out the slots to fill from the round as it is when
 * the answer lands, but the number asked for was worked out from the round as
 * it was when the request went out, and the review screen stays live in
 * between. So a question moved into the round during the wait, one unpinned
 * during it, or one fixed by hand during it, took a fresh question meant for
 * another slot or was silently deleted once they ran out. Here only the
 * `targets` — the unpinned questions as they stood when the request went out,
 * matched by identity, so an edited question (same id, new object) is no
 * longer one — are replaced. Anything else in the round now is kept where it
 * is: pins, newcomers, questions unpinned since, and hand edits.
 *
 * Fresh questions fill the targets in order; any left over go on the end (the
 * host asked for a longer round). When they run out first — a partial result,
 * or a shorter round on purpose — up to `keepLeftovers` of the remaining
 * targets stay as they were, in order, and the rest go. The caller works that
 * number out from what the host asked for, so a round left at its own length
 * keeps its old questions rather than shrinking to the few that came back,
 * and a round the host shortened is shortened to the length they chose.
 */
export const replaceTargets = (
  questions: readonly Question[],
  lockedIds: ReadonlySet<string> | readonly string[],
  targets: readonly Question[],
  fresh: readonly Question[],
  keepLeftovers: number,
): Question[] => {
  const locked = lockedIds instanceof Set ? lockedIds : new Set(lockedIds as readonly string[]);
  const wanted = new Set(targets);
  const queue = [...fresh];
  let keep = Math.max(0, keepLeftovers);
  const out: Question[] = [];
  for (const question of questions) {
    // Pinned since the request went out: the host has said keep it.
    if (!wanted.has(question) || locked.has(question.id)) out.push(question);
    else if (queue.length > 0) out.push(queue.shift()!);
    else if (keep > 0) {
      out.push(question);
      keep -= 1;
    }
  }
  return [...out, ...queue];
};

/**
 * The rounds with their typed-answer questions taken out, a round left empty
 * dropped, and how many went: `withoutTypedAnswers` for a set that is already
 * rounds — a saved draft, opened on a night typed answers are off.
 */
export const roundsWithoutTypedAnswers = (
  rounds: readonly RoundConfig[],
): { rounds: RoundConfig[]; dropped: number } => {
  let dropped = 0;
  const kept = rounds
    .map((round) => {
      const questions = round.questions.filter((question) => question.type !== QuestionType.TYPE_ANSWER);
      dropped += round.questions.length - questions.length;
      return questions.length === round.questions.length ? round : { ...round, questions };
    })
    .filter((round) => round.questions.length > 0);
  return { rounds: kept, dropped };
};

/* ------------------------------------------------------------------ *
 * Ids
 * ------------------------------------------------------------------ */

let idSequence = 0;

/**
 * An id nothing else in this window has. Generated questions are named after
 * their category and the millisecond they arrived, and two rounds of the same
 * category regenerated at once can arrive in the same millisecond — so every
 * question the review screen adds is re-named on its way in.
 */
export const uniqueId = (prefix: string): string =>
  `${prefix}-${Date.now().toString(36)}-${(idSequence++).toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

export const withFreshIds = (questions: readonly Question[]): Question[] =>
  questions.map((question) => ({ ...question, id: uniqueId(question.id.slice(0, 40) || "q") }));

/** Every round given the stable handle async edits find it by. */
export const withReviewIds = (rounds: readonly RoundConfig[]): RoundConfig[] =>
  rounds.some((round) => !round.reviewId)
    ? rounds.map((round) => (round.reviewId ? round : { ...round, reviewId: uniqueId("round") }))
    : [...rounds];

/* ------------------------------------------------------------------ *
 * Writing one by hand
 * ------------------------------------------------------------------ */

/**
 * A question as the review screen's editor holds it: the same cells a
 * spreadsheet row has, because it goes through the same converter. A
 * hand-written question is graded by exactly the rules an imported one is,
 * and a row the importer would refuse is refused here with the importer's
 * own reason.
 */
export interface EditorRow {
  type: QuestionType;
  question: string;
  /** One per line in the editor: whatever the type's option columns hold. */
  options: string[];
  correctAnswer: string;
  explanation?: string;
  /** SLIDER, RANGE, NUMBER: what the number counts. */
  unit?: string;
  /** PIN: "world", "usa", or a picture's https URL. */
  map?: string;
  /*
   * The cells the editor has no box for, carried through untouched so a
   * save does not erase them: an imported question's picture (any format
   * but PIN, whose picture is `map`), its own clock and its answer margin.
   * Without these, fixing a typo in an imported picture question took the
   * picture away, put it back on the default clock and graded a slider
   * exact-only.
   */
  /** Any format but PIN: the picture shown with the question. */
  picture?: string;
  /** The question's own time limit in seconds, as its sheet cell holds it. */
  timeLimit?: string;
  /** SLIDER, RANGE, NUMBER: the answer margin, as its sheet cell holds it. */
  margin?: string;
}

/** An editor row through the importer's converter, exactly as a sheet row. */
export const editorRowToQuestion = (row: EditorRow, category: string, id: string): RowResult => {
  const sheetRow: QuestionRow = {
    type: row.type,
    category,
    question: row.question ?? "",
    options: (row.options ?? []).map((option) => String(option ?? "")),
    correctAnswer: row.correctAnswer ?? "",
    explanation: row.explanation ?? "",
    unit: row.unit ?? "",
    image: row.type === QuestionType.PIN ? (row.map ?? "").trim() || "world" : (row.picture ?? "").trim(),
    margin: row.margin ?? "",
    timeLimit: row.timeLimit ?? "",
  };
  if (!sheetRow.question.trim()) return { skip: "the question is empty" };
  return rowToQuestion(sheetRow, id);
};

/** A number for the editor: no trailing floating-point noise. */
const cellNumber = (value: number, places = 4): string =>
  String(Math.round(value * 10 ** places) / 10 ** places);

/**
 * A question as the editor row that would convert back to it — the inverse
 * of `editorRowToQuestion`, column for column, the same way the importer's
 * export reads one back out (`questionToRow` in importService), so opening a
 * question in the editor and saving it unchanged gives back the question.
 */
export const questionToEditorRow = (question: Question): EditorRow => {
  const type = question.type ?? QuestionType.MULTIPLE_CHOICE;
  const base = {
    type,
    question: question.text,
    explanation: question.explanation ?? "",
    unit: question.unit ?? "",
    // Cells the editor only carries (see EditorRow), read the way the CSV
    // export reads them (`questionToRow`). A PIN's picture is its map.
    picture: type === QuestionType.PIN ? "" : (question.image ?? ""),
    timeLimit: question.timeLimit ? String(question.timeLimit) : "",
    margin: question.margin ?? "",
  };
  const options = question.options ?? [];

  switch (type) {
    case QuestionType.TRUE_FALSE:
      return { ...base, options: [], correctAnswer: options[question.correctIndex] ?? "True" };
    case QuestionType.MULTI_SELECT:
      return {
        ...base,
        options: [...options],
        correctAnswer: (question.correctIndices ?? [question.correctIndex]).map((i) => options[i]).join(" | "),
      };
    case QuestionType.SLIDER:
    case QuestionType.RANGE:
      return {
        ...base,
        options: options.slice(0, 3),
        correctAnswer: options[3] === options[4] ? `${options[3] ?? ""}` : `${options[3]}-${options[4]}`,
      };
    case QuestionType.NUMBER: {
      const tolerance = Number(options[1] ?? 0);
      return { ...base, options: tolerance > 0 ? [String(tolerance)] : [], correctAnswer: options[0] ?? "" };
    }
    case QuestionType.PIN: {
      const key = mapKeyFor(question.image);
      const pin = question.pin ?? { x: 0.5, y: 0.5, radius: 0.06 };
      if (key) {
        const geo = geoFromPinTarget(MAP_FRAMES[key], pin);
        return {
          ...base,
          map: key,
          options: [cellNumber(geo.lat), cellNumber(geo.lng), cellNumber(geo.km, 0)],
          correctAnswer: options[0] ?? "",
        };
      }
      return {
        ...base,
        map: question.image ?? "",
        options: [pin.x * 100, pin.y * 100, pin.radius * 100].map((n) => cellNumber(n, 2)),
        correctAnswer: options[0] ?? "",
      };
    }
    case QuestionType.MATCH:
    case QuestionType.CATEGORIZE:
      return {
        ...base,
        options: options.map((item, i) => `${item} = ${question.pairs?.[i] ?? ""}`),
        correctAnswer: type === QuestionType.MATCH ? "See the pairs" : "See the groups",
      };
    case QuestionType.TYPE_ANSWER:
      return { ...base, options: [...options], correctAnswer: options[0] ?? "" };
    case QuestionType.SCRAMBLE:
      return { ...base, options: [], correctAnswer: options[0] ?? "" };
    case QuestionType.PUZZLE:
      return { ...base, options: [...options], correctAnswer: options.join(" | ") };
    case QuestionType.MULTIPLE_CHOICE:
    default:
      return { ...base, options: [...options], correctAnswer: options[question.correctIndex] ?? "" };
  }
};

/**
 * What each format's lines in the editor mean, for the hint under the
 * options box — the same column rules QUESTION_FORMAT.md documents and
 * Claude is given (TYPE_INSTRUCTIONS in claudeService).
 */
export const EDITOR_HINTS: Record<QuestionType, { options: string; answer: string }> = {
  [QuestionType.MULTIPLE_CHOICE]: {
    options: "One choice per line — usually four.",
    answer: "The right choice, exactly as written above.",
  },
  [QuestionType.MULTI_SELECT]: {
    options: "One choice per line — four or five.",
    answer: "Every right choice, separated by | (Jupiter | Saturn).",
  },
  [QuestionType.TRUE_FALSE]: {
    options: "Leave empty — the statement is the question.",
    answer: "True or False.",
  },
  [QuestionType.TYPE_ANSWER]: {
    options: "Every spelling to accept, one per line, canonical first. Empty: derived from the answer.",
    answer: "The canonical answer.",
  },
  [QuestionType.SLIDER]: {
    options: "Three lines: min, max, step.",
    answer: "The answer, or the band that counts (1968-1970).",
  },
  [QuestionType.RANGE]: {
    options: "Three lines: min, max, step.",
    answer: "The exact number.",
  },
  [QuestionType.NUMBER]: {
    options: "Optional: one line, how far off still counts as exact.",
    answer: "The number, digits only.",
  },
  [QuestionType.PIN]: {
    options: "Three lines: latitude, longitude, radius in km (on a picture: % across, % down, % radius).",
    answer: "The place's name.",
  },
  [QuestionType.PUZZLE]: {
    options: "The items in the CORRECT order, one per line.",
    answer: "Leave as is, or the same items joined with |.",
  },
  [QuestionType.MATCH]: {
    options: "One pair per line: item = partner (France = Paris).",
    answer: "See the pairs",
  },
  [QuestionType.CATEGORIZE]: {
    options: "One per line: item = group (Tomato = Fruit).",
    answer: "See the groups",
  },
  [QuestionType.SCRAMBLE]: {
    options: "Leave empty.",
    answer: "The word to unscramble.",
  },
};

/* ------------------------------------------------------------------ *
 * Getting a set back out
 * ------------------------------------------------------------------ */

/**
 * The rounds as `exportRoundsToCSV` takes them. Keyed by round rather than
 * by category: a game that plays a category twice would otherwise export
 * only one of them.
 */
export const roundsForExport = (
  rounds: readonly RoundConfig[],
): { [key: string]: CategoryContent } =>
  Object.fromEntries(
    rounds.map((round) => [
      `round-${round.roundNumber}`,
      { category: round.category, questions: round.questions },
    ]),
  );
