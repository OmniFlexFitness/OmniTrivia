import { Category, Question, QuestionType, RoundConfig } from "../types";
import { DEFAULT_DIFFICULTY, QuestionDifficulty, isDifficulty } from "./difficulty";
import { longestRound, renumberRounds } from "./questionSet";

/**
 * Saved drafts of the review screen.
 *
 * Setting a night up is the expensive part of it: a few minutes of Claude
 * writing rounds, then however long the host spends rewriting, reordering
 * and pinning. All of that used to live in one window's memory until
 * APPROVE & OPEN LOBBY, and a reload, a closed tab or "I'll finish this
 * tomorrow" threw it away. A draft is that work kept on this device: the
 * rounds with every question in them, in order, and the review settings
 * that go with them (each category's prompt, the pinned questions, the
 * night's difficulty).
 *
 * Two kinds, kept apart:
 *
 * - **Saved drafts**, which the host names and saves on purpose. A list,
 *   newest first, capped so a host who saves every night does not fill the
 *   browser's quota.
 * - **The autosave**, one slot the review screen writes on every change and
 *   clears when the game is approved or deliberately restarted. It is the
 *   safety net for the reload nobody meant to do, not a library.
 *
 * Both live in localStorage, on the host's machine, like the rest of a
 * host's setup (the category pool, the format picker). Everything read back
 * is checked before it is trusted — an older build's format, a half-written
 * record or a hand-edited one is skipped, never allowed to take the host's
 * screen down — in the same spirit as `isHostState` in hostSession.
 */

export const DRAFTS_KEY = "omnitrivia:review-drafts";
export const AUTOSAVE_KEY = "omnitrivia:review-autosave";

/** Most saved drafts kept. The oldest goes when a new one would pass it. */
export const MAX_DRAFTS = 20;

/** The id the autosave answers to wherever a draft id is expected. */
export const AUTOSAVE_ID = "autosave";

export type DraftSource = "generated" | "imported" | "mixed";

export interface ReviewDraft {
  id: string;
  name: string;
  /** Epoch milliseconds. */
  savedAt: number;
  roundsConfig: RoundConfig[];
  totalRounds: number;
  questionsPerRound: number;
  /** The night's level, which a regeneration uses when nothing else is chosen. */
  questionDifficulty: QuestionDifficulty;
  /**
   * Each round's standing prompt, by round number. The rounds carry their own
   * (`RoundConfig.instructions`) as well; this copy is what a draft read by
   * an older build of the review screen still finds.
   */
  roundInstructions?: Record<string, string>;
  lockedQuestionIds?: string[];
  contentWarning?: string | null;
  source: DraftSource;
  /** For the autosave: the saved draft it was editing, if any. */
  linkedDraftId?: string | null;
  version: 1;
}

/** What a draft is made from: the review screen's part of the game state. */
export interface DraftInput {
  roundsConfig: readonly RoundConfig[];
  questionDifficulty: QuestionDifficulty;
  lockedQuestionIds?: readonly string[];
  contentWarning?: string | null;
  /** Whether the rounds came from an import (the importer was used). */
  imported: boolean;
  /** The saved draft this review was loaded from or last saved as. */
  linkedDraftId?: string | null;
}

/* ------------------------------------------------------------------ *
 * Checking what comes back
 * ------------------------------------------------------------------ */

const QUESTION_TYPES = new Set<string>(Object.values(QuestionType));

const isCategory = (value: unknown): value is Category => {
  const c = value as Category | null;
  return Boolean(
    c &&
      typeof c === "object" &&
      typeof c.id === "string" &&
      typeof c.name === "string" &&
      typeof c.icon === "string" &&
      typeof c.color === "string",
  );
};

/**
 * A question the review screen can render and the game can play: an id, the
 * text, an array of string options, a numeric correct index, and a format the
 * game knows (or none, which is multiple choice).
 */
export const isDraftQuestion = (value: unknown): value is Question => {
  const q = value as Question | null;
  return Boolean(
    q &&
      typeof q === "object" &&
      typeof q.id === "string" &&
      q.id !== "" &&
      typeof q.text === "string" &&
      typeof q.category === "string" &&
      Array.isArray(q.options) &&
      q.options.every((option) => typeof option === "string") &&
      typeof q.correctIndex === "number" &&
      (q.type === undefined || QUESTION_TYPES.has(q.type)) &&
      (q.correctIndices === undefined || (Array.isArray(q.correctIndices) && q.correctIndices.every((i) => typeof i === "number"))) &&
      (q.pairs === undefined || (Array.isArray(q.pairs) && q.pairs.every((p) => typeof p === "string"))),
  );
};

const isDraftRound = (value: unknown): value is RoundConfig => {
  const r = value as RoundConfig | null;
  return Boolean(
    r &&
      typeof r === "object" &&
      isCategory(r.category) &&
      Array.isArray(r.questions) &&
      r.questions.length > 0 &&
      r.questions.every(isDraftQuestion),
  );
};

/**
 * A draft, if this is one. Strict about the rounds — a draft with one bad
 * question is refused whole rather than loaded with a hole in it — and
 * forgiving about the settings around them, which are filled in from the
 * rounds or the defaults when they are missing.
 */
export const parseDraft = (value: unknown): ReviewDraft | null => {
  const d = value as Partial<ReviewDraft> | null;
  if (!d || typeof d !== "object") return null;
  if (d.version !== 1) return null;
  if (typeof d.id !== "string" || d.id === "") return null;
  if (typeof d.savedAt !== "number" || !Number.isFinite(d.savedAt)) return null;
  if (!Array.isArray(d.roundsConfig) || d.roundsConfig.length === 0) return null;
  if (!d.roundsConfig.every(isDraftRound)) return null;

  const instructions =
    d.roundInstructions && typeof d.roundInstructions === "object"
      ? Object.fromEntries(
          Object.entries(d.roundInstructions).filter(
            (entry): entry is [string, string] => typeof entry[1] === "string",
          ),
        )
      : undefined;

  // Renumbered, so a draft edited by hand still has rounds 1, 2, 3; each
  // round's prompt filled in from the map when the round itself lost it.
  const roundsConfig = renumberRounds(
    d.roundsConfig.map((round, index) => {
      const fromMap = instructions?.[String(round.roundNumber ?? index + 1)];
      return typeof round.instructions !== "string" && fromMap
        ? { ...round, instructions: fromMap }
        : round;
    }),
  );

  return {
    id: d.id,
    name: typeof d.name === "string" && d.name.trim() ? d.name : defaultDraftName(roundsConfig, d.savedAt),
    savedAt: d.savedAt,
    roundsConfig,
    totalRounds: roundsConfig.length,
    questionsPerRound: longestRound(roundsConfig),
    questionDifficulty: isDifficulty(d.questionDifficulty) ? d.questionDifficulty : DEFAULT_DIFFICULTY,
    ...(instructions ? { roundInstructions: instructions } : {}),
    lockedQuestionIds: Array.isArray(d.lockedQuestionIds)
      ? d.lockedQuestionIds.filter((id): id is string => typeof id === "string")
      : [],
    contentWarning: typeof d.contentWarning === "string" ? d.contentWarning : null,
    source: d.source === "imported" || d.source === "mixed" ? d.source : "generated",
    linkedDraftId: typeof d.linkedDraftId === "string" ? d.linkedDraftId : null,
    version: 1,
  };
};

/** Every draft in a stored list that is still a draft. Never throws. */
export const parseDrafts = (raw: string | null | undefined): ReviewDraft[] => {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(parseDraft)
      .filter((draft): draft is ReviewDraft => draft !== null)
      .sort((a, b) => b.savedAt - a.savedAt);
  } catch {
    return [];
  }
};

export const serializeDrafts = (drafts: readonly ReviewDraft[]): string => JSON.stringify(drafts);

/* ------------------------------------------------------------------ *
 * Building one
 * ------------------------------------------------------------------ */

/** "Dec 18 9:41 PM", in the host's own locale. */
const when = (at: number): string => {
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(new Date(at));
  } catch {
    return new Date(at).toISOString().slice(0, 16).replace("T", " ");
  }
};

/**
 * "3 rounds · Science, History, Christmas · Dec 18 9:41 PM": enough to tell
 * one night's draft from another in a list without opening it.
 */
export const defaultDraftName = (rounds: readonly RoundConfig[], at: number = Date.now()): string => {
  const names = [...new Set(rounds.map((round) => round.category.name))];
  const shown = names.length > 4 ? `${names.slice(0, 4).join(", ")} +${names.length - 4}` : names.join(", ");
  return `${rounds.length} round${rounds.length === 1 ? "" : "s"} · ${shown} · ${when(at)}`;
};

/**
 * Where the questions came from, for the label in the list: an import, a
 * generated set, or an import the host then generated more questions into
 * (a generated question carries the level it was written at; an imported
 * or hand-written one carries none).
 */
export const draftSource = (rounds: readonly RoundConfig[], imported: boolean): DraftSource => {
  const generated = rounds.some((round) => round.questions.some((q) => q.difficulty !== undefined));
  if (!imported) return "generated";
  return generated ? "mixed" : "imported";
};

export const buildDraft = (
  input: DraftInput,
  options: { id: string; name?: string; now?: number },
): ReviewDraft => {
  const now = options.now ?? Date.now();
  const roundsConfig = renumberRounds(input.roundsConfig);
  const roundInstructions = Object.fromEntries(
    roundsConfig
      .filter((round) => (round.instructions ?? "").trim() !== "")
      .map((round) => [String(round.roundNumber), round.instructions!]),
  );
  // Only pins on questions that are still in the game.
  const ids = new Set(roundsConfig.flatMap((round) => round.questions.map((q) => q.id)));
  return {
    id: options.id,
    name: options.name?.trim() || defaultDraftName(roundsConfig, now),
    savedAt: now,
    roundsConfig,
    totalRounds: roundsConfig.length,
    questionsPerRound: longestRound(roundsConfig),
    questionDifficulty: input.questionDifficulty,
    ...(Object.keys(roundInstructions).length > 0 ? { roundInstructions } : {}),
    lockedQuestionIds: (input.lockedQuestionIds ?? []).filter((id) => ids.has(id)),
    contentWarning: input.contentWarning ?? null,
    source: draftSource(roundsConfig, input.imported),
    linkedDraftId: input.linkedDraftId ?? null,
    version: 1,
  };
};

/* ------------------------------------------------------------------ *
 * This device's copy
 * ------------------------------------------------------------------ */

const read = (key: string): string | null => {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
};

/** Writes, and says whether it took — a full quota or private mode will not. */
const write = (key: string, value: string): boolean => {
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
};

/** Saved drafts, newest first. */
export const listDrafts = (): ReviewDraft[] => parseDrafts(read(DRAFTS_KEY));

export const getDraft = (id: string): ReviewDraft | null =>
  id === AUTOSAVE_ID ? readAutosave() : listDrafts().find((draft) => draft.id === id) ?? null;

export const newDraftId = (): string =>
  `draft-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

export type SaveDraftResult = { ok: true; draft: ReviewDraft } | { ok: false; reason: string };

/**
 * Save the review as a draft: a new one, or over the draft `id` names when
 * the host is saving again from one they loaded. The list is capped at
 * MAX_DRAFTS, oldest dropped.
 */
export const saveDraft = (
  input: DraftInput,
  options: { id?: string | null; name?: string } = {},
): SaveDraftResult => {
  if (input.roundsConfig.length === 0) return { ok: false, reason: "There is nothing to save yet." };
  const existing = listDrafts();
  const previous = options.id ? existing.find((draft) => draft.id === options.id) : undefined;
  const draft = buildDraft(
    { ...input, linkedDraftId: null },
    {
      id: previous?.id ?? newDraftId(),
      // Saving again keeps the name it was given, unless a new one is typed.
      name: options.name?.trim() || previous?.name,
    },
  );
  const next = [draft, ...existing.filter((d) => d.id !== draft.id)].slice(0, MAX_DRAFTS);
  return write(DRAFTS_KEY, serializeDrafts(next))
    ? { ok: true, draft }
    : {
        ok: false,
        reason:
          "This browser would not store the draft — it may be in private mode or out of space. Download the CSV instead.",
      };
};

export const deleteDraft = (id: string): ReviewDraft[] => {
  if (id === AUTOSAVE_ID) {
    clearAutosave();
    return listDrafts();
  }
  const next = listDrafts().filter((draft) => draft.id !== id);
  write(DRAFTS_KEY, serializeDrafts(next));
  return next;
};

export const readAutosave = (): ReviewDraft | null => {
  const raw = read(AUTOSAVE_KEY);
  if (!raw) return null;
  try {
    return parseDraft(JSON.parse(raw));
  } catch {
    return null;
  }
};

/**
 * Whether the autosave holds nothing that is not already kept in a saved
 * draft: it is linked to one, and that draft has the same questions, in the
 * same order, with the same pins.
 *
 * The autosave is a single slot, and opening any draft starts writing that
 * slot again within a second. When the autosave is the only copy of a review
 * (never saved, or edited since its last save), loading something else
 * destroys it — so the setup screen asks first, unless this says there is
 * nothing to lose.
 */
export const autosaveIsSaved = (autosave: ReviewDraft, drafts: readonly ReviewDraft[]): boolean => {
  const linked = autosave.linkedDraftId ? drafts.find((draft) => draft.id === autosave.linkedDraftId) : undefined;
  if (!linked) return false;
  const shape = (draft: ReviewDraft) =>
    JSON.stringify({ rounds: draft.roundsConfig, pins: [...(draft.lockedQuestionIds ?? [])].sort() });
  return shape(linked) === shape(autosave);
};

export const writeAutosave = (input: DraftInput): boolean =>
  input.roundsConfig.length > 0 &&
  write(
    AUTOSAVE_KEY,
    JSON.stringify(buildDraft(input, { id: AUTOSAVE_ID, name: "Unsaved review" })),
  );

export const clearAutosave = (): void => {
  try {
    window.localStorage.removeItem(AUTOSAVE_KEY);
  } catch {
    // Nothing stored, or nothing that can be: either way there is no autosave.
  }
};
