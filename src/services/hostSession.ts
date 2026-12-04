import { GamePhase, GameState, Player } from "../types";
import { DEFAULT_DIFFICULTY, isDifficulty } from "./difficulty";
import { isTheme } from "./theme";
import { winBonuses } from "./bracket";

/**
 * The game a host can come back to.
 *
 * The host window *is* the game: the questions, the scores, the bracket and
 * every clock in the round live in its React state, and the room is claimed by
 * the device it runs on. So a host who closed the tab, hit back, or let a
 * laptop sleep used to lose the night — the room went with the window and
 * there was no door back in.
 *
 * Two things fix that. `proof.ts` holds the first: a password named when the
 * game is opened, which is what lets a device that has never seen this game be
 * trusted with it. This holds the second: a copy of everything durable about
 * the running game, kept on the host's machine and — when multiplayer is
 * configured — in the room itself, where only the host or a device that has
 * proved the password may read it. The answers are in there, so "only those
 * two" is the whole point.
 *
 * `src/services/seat.ts` is the same idea for a player's seat. This is the
 * host's, and it has to carry the game rather than just a name and an avatar.
 */

const SESSION_KEY = "omnitrivia:host-session";

/**
 * How long a game can sit abandoned and still be picked back up. Long enough
 * to cover a host sorting out a dead laptop mid-round, short enough that
 * tonight's PIN is not still reserved tomorrow.
 *
 * The same window is written into `firebase/database.rules.json`, which is
 * what lets any device reap a room nobody came back for.
 */
export const HOST_RESUME_TTL_MS = 30 * 60 * 1000;

/**
 * The part of the game worth keeping.
 *
 * Deliberately a whitelist rather than the whole of `GameState`: the transient
 * fields (a spinner, an error, whether a join is in flight) belong to the
 * window that was showing them, and restoring them would bring somebody
 * else's half-finished moment back with the game.
 */
export type PersistedHostState = Pick<
  GameState,
  | "phase"
  | "mode"
  | "players"
  | "currentPlayerId"
  | "gamePin"
  | "gameName"
  | "broadcastTitle"
  | "broadcastSubtitle"
  | "totalRounds"
  | "questionsPerRound"
  | "roundsConfig"
  | "currentRound"
  | "questionsQueue"
  | "usedCategories"
  | "selectedCategory"
  | "bracket"
  | "championId"
  | "lanes"
  | "broadcastQuestionIndex"
  | "broadcastRevealing"
  | "broadcastRevealSecondsLeft"
  | "autoAdvance"
  | "losersBracket"
  | "qualifyingRounds"
  | "roundRobin"
  | "freeForAll"
  | "matchPlay"
  | "botsEnabled"
  | "theme"
  | "typedAnswersEnabled"
  | "questionDifficulty"
  | "hostAnsweringEnabled"
  | "wheelSpinning"
  | "categoryRevealed"
  | "categoryLikes"
  | "categoryPoll"
  | "contentWarning"
>;

/**
 * The copy of the game the room holds.
 *
 * The seat bindings ride along with it because they are not part of the game
 * state and a host resuming on a *different* device has no other way to know
 * them: without them every phone in the room would be a device speaking for a
 * seat it cannot prove, and every answer would be dropped on the floor.
 */
export interface HostStateEnvelope {
  state: PersistedHostState;
  seats: [string, string][];
}

/** A game the host can come back to, and what it takes to prove they may. */
export interface HostSession {
  pin: string;
  /**
   * The id this host window published under. Restoring it means a projector
   * window that is still open keeps following the game rather than having to
   * be re-opened and re-latched.
   */
  hostId: string;
  /** `hostProof` of the password. The password itself is never written down. */
  proof: string;
  /**
   * Which device holds which seat, so players who joined from a phone keep
   * being allowed to answer for themselves after the host comes back.
   */
  seats: [string, string][];
  state: PersistedHostState;
  at: number;
}

/** Phases that are a game in progress rather than a host still setting one up. */
const RESUMABLE_PHASES = new Set<GamePhase>([
  GamePhase.LOBBY,
  GamePhase.CATEGORY_SELECT,
  GamePhase.PLAYING,
  GamePhase.ROUND_END,
  GamePhase.GAME_OVER,
]);

export const isResumablePhase = (phase: GamePhase): boolean =>
  RESUMABLE_PHASES.has(phase);

/** The durable half of the live game. */
export const captureHostState = (state: GameState): PersistedHostState => ({
  phase: state.phase,
  mode: state.mode,
  players: state.players,
  currentPlayerId: state.currentPlayerId,
  gamePin: state.gamePin,
  gameName: state.gameName,
  broadcastTitle: state.broadcastTitle,
  broadcastSubtitle: state.broadcastSubtitle,
  totalRounds: state.totalRounds,
  questionsPerRound: state.questionsPerRound,
  roundsConfig: state.roundsConfig,
  currentRound: state.currentRound,
  questionsQueue: state.questionsQueue,
  usedCategories: state.usedCategories,
  selectedCategory: state.selectedCategory,
  bracket: state.bracket,
  championId: state.championId,
  lanes: state.lanes,
  broadcastQuestionIndex: state.broadcastQuestionIndex,
  broadcastRevealing: state.broadcastRevealing,
  broadcastRevealSecondsLeft: state.broadcastRevealSecondsLeft,
  autoAdvance: state.autoAdvance,
  losersBracket: state.losersBracket,
  qualifyingRounds: state.qualifyingRounds,
  roundRobin: state.roundRobin,
  freeForAll: state.freeForAll,
  matchPlay: state.matchPlay,
  botsEnabled: state.botsEnabled,
  theme: state.theme,
  typedAnswersEnabled: state.typedAnswersEnabled,
  questionDifficulty: state.questionDifficulty,
  hostAnsweringEnabled: state.hostAnsweringEnabled,
  wheelSpinning: state.wheelSpinning,
  categoryRevealed: state.categoryRevealed,
  categoryLikes: state.categoryLikes,
  categoryPoll: state.categoryPoll,
  contentWarning: state.contentWarning,
});

/**
 * Whether a blob read back off a disk or out of the database is a game.
 *
 * Both sources are outside this window's control — an old build's format, a
 * half-written record, a room somebody else wrote into — and a malformed
 * restore would take the host's screen down with it.
 */
export const isHostState = (value: unknown): value is PersistedHostState => {
  const state = value as PersistedHostState | null;
  return Boolean(
    state &&
      typeof state === "object" &&
      typeof state.phase === "string" &&
      isResumablePhase(state.phase) &&
      Array.isArray(state.players) &&
      Array.isArray(state.roundsConfig) &&
      Array.isArray(state.questionsQueue) &&
      Array.isArray(state.lanes) &&
      Array.isArray(state.bracket) &&
      Array.isArray(state.categoryLikes) &&
      typeof state.currentRound === "number",
  );
};

/** A copy read back out of the room, if it is one. */
export const parseHostEnvelope = (
  payload?: string | null,
): HostStateEnvelope | null => {
  if (!payload) return null;
  try {
    const parsed = JSON.parse(payload) as Partial<HostStateEnvelope>;
    if (!isHostState(parsed?.state)) return null;

    return {
      state: parsed.state,
      seats: Array.isArray(parsed.seats) ? parsed.seats : [],
    };
  } catch {
    return null;
  }
};

/**
 * Every player's redemption points, as this build counts them: every point
 * they have answered their way to all game.
 *
 * A game saved by a build from before redemption counted every round only has
 * the points banked on the Redemption Table in there, and resuming it as it
 * was would decide third place on two rules at once — the rounds before the
 * save on the old one, the rounds after it on the new. So they are worked out
 * again from the total, which has always carried every answer point: the
 * score less the win bonuses already paid, which the resolved rounds of the
 * bracket record. A save from this build comes back exactly as it was,
 * because there the two are already the same number.
 */
const withRedemptionFromScore = (
  players: Player[],
  bracket: PersistedHostState["bracket"],
): Player[] => {
  const paid = new Map<string, number>();
  bracket
    .filter((round) => round.resolved)
    .forEach((round) =>
      Object.entries(winBonuses(round)).forEach(([id, bonus]) =>
        paid.set(id, (paid.get(id) ?? 0) + bonus),
      ),
    );

  return players.map((player) => ({
    ...player,
    redemptionScore: Math.max(
      player.redemptionScore ?? 0,
      player.score - (paid.get(player.id) ?? 0),
    ),
  }));
};

/** The game, put back together around the state the window already has. */
export const applyHostState = (
  previous: GameState,
  state: PersistedHostState,
  pin: string,
): GameState => ({
  ...previous,
  ...state,
  // Not a game that is already over, though: its places were called on the
  // screens before this window went away, and a reload is no reason to give
  // third place to somebody else after the prize has been handed out.
  players:
    state.phase === GamePhase.GAME_OVER
      ? state.players
      : withRedemptionFromScore(state.players, state.bracket),
  // A game saved before the loser's bracket existed was single elimination.
  losersBracket: state.losersBracket === true,
  // A game saved before qualifying rounds existed was elimination from round
  // one, and its bracket was drawn that way.
  qualifyingRounds:
    typeof state.qualifyingRounds === "number" ? state.qualifyingRounds : 0,
  // A game saved before round robins existed was a bracket.
  roundRobin: state.roundRobin === true,
  // A game saved before free-for-alls existed was not one.
  freeForAll: state.freeForAll === true,
  // A save from before match play has none, and that means off.
  matchPlay: state.matchPlay === true,
  // Games saved before bots could be turned off always allowed them.
  botsEnabled: state.botsEnabled !== false,
  // A game saved before themes keeps whatever this window is showing.
  theme: isTheme(state.theme) ? state.theme : previous.theme,
  // A game saved before typed answers had a switch was played with whatever
  // it was loaded with, so the setting only matters for what it was loaded
  // with; off is the default for anything loaded from here on.
  typedAnswersEnabled: state.typedAnswersEnabled === true,
  // A game saved before difficulty was a setting regenerates at the default.
  questionDifficulty: isDifficulty(state.questionDifficulty)
    ? state.questionDifficulty
    : DEFAULT_DIFFICULTY,
  // And one saved before the big screen's text was the host's to set keeps
  // whatever this window already has.
  broadcastTitle:
    typeof state.broadcastTitle === "string" ? state.broadcastTitle : previous.broadcastTitle,
  broadcastSubtitle:
    typeof state.broadcastSubtitle === "string"
      ? state.broadcastSubtitle
      : previous.broadcastSubtitle,
  gamePin: pin,
  isHost: true,
  // Whatever this window was before it became the host again.
  clientPin: null,
  clientPlayerId: null,
  joining: false,
  joinError: null,
  resuming: false,
  resumeError: null,
  loading: false,
  error: null,
  roomWarning: null,
});

export const saveHostSession = (session: Omit<HostSession, "at">): void => {
  try {
    window.localStorage.setItem(
      SESSION_KEY,
      JSON.stringify({ ...session, at: Date.now() }),
    );
  } catch {
    // Private mode or a full quota. The room's own copy is the other way back.
  }
};

/**
 * The game this browser was hosting, if it still holds one.
 *
 * `pin` narrows it to a particular game; without one this answers "what was
 * this browser hosting", which is what pre-fills the PIN on the way back in.
 */
export const readHostSession = (pin?: string | null): HostSession | null => {
  try {
    const raw = window.localStorage.getItem(SESSION_KEY);
    if (!raw) return null;

    const session = JSON.parse(raw) as HostSession;
    if (typeof session?.pin !== "string" || typeof session.at !== "number") {
      return null;
    }
    if (pin && session.pin !== pin) return null;
    if (Date.now() - session.at > HOST_RESUME_TTL_MS) return null;
    if (!isHostState(session.state)) return null;

    return { ...session, seats: Array.isArray(session.seats) ? session.seats : [] };
  } catch {
    return null;
  }
};

export const clearHostSession = (): void => {
  try {
    window.localStorage.removeItem(SESSION_KEY);
  } catch {
    // Nothing to clean up.
  }
};
