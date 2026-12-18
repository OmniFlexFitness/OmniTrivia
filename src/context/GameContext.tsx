import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useRef,
  useCallback,
} from "react";
import {
  Answer,
  Category,
  CategoryContent,
  GameState,
  GamePhase,
  GameMode,
  LaneStatus,
  Player,
  Question,
  QuestionType,
  RemoteCommand,
  RoundConfig,
} from "../types";
import {
  BOT_ACCURACY,
  BOT_MAX_THINK_SECONDS,
  BOT_MIN_THINK_SECONDS,
  BOT_NAMES,
  DEFAULT_QUALIFYING_ROUNDS,
  FINAL_BEST_OF,
  MAX_QUALIFYING_ROUNDS,
  REVEAL_DURATION,
  TIMER_DURATION,
  AVATARS,
  AVATAR_COLORS,
  CATEGORIES,
  CHRISTMAS_CATEGORY,
} from "../constants";
import {
  GENERATABLE_TYPES,
  MAX_INSTRUCTIONS_LENGTH,
  generateQuestions,
} from "../services/claudeService";
import {
  EditorRow,
  avoidLine,
  avoidListFor,
  candidateCount,
  editorRowToQuestion,
  isNearDuplicate,
  moveItem,
  partitionDistinct,
  replaceTargets,
  roundsWithoutTypedAnswers,
  uniqueId,
  withFreshIds,
  withReviewIds,
} from "../services/reviewTools";
import {
  AUTOSAVE_ID,
  DraftInput,
  SaveDraftResult,
  clearAutosave,
  deleteDraft,
  getDraft,
  saveDraft,
  writeAutosave,
} from "../services/drafts";
import { readCategoryPool } from "../services/categoryPool";
import { botAnswerFor } from "../services/botAnswers";
import {
  categoryFor,
  describeSkipped,
  fetchDefaultQuestionBank,
  parseImportDataWithReport,
} from "../services/importService";
import {
  playableQuestions,
  playableRounds,
} from "../services/questionQuality";
import {
  buildRoundsFromContent,
  longestRound,
  randomizeRounds,
  renumberRounds,
  shuffle,
  shuffleOptions,
  withoutTypedAnswers,
} from "../services/questionSet";
import { wheelCategories } from "../services/wheel";
import {
  buildFirstRound,
  championAtEnd,
  gameFormat,
  enterRound,
  fieldIsHeldFor,
  openingOptions,
  settleRound,
} from "../services/bracket";
import {
  addLaneSeconds,
  advanceBroadcast,
  advancePlayerNow,
  buildRoundLanes,
  closeLaneQuestion,
  laneAnswers,
  openBroadcastRevealIfDue,
  recordLaneAnswer,
  retireOpenSeats,
  retirePlayerSeats,
  roomAnswerAvailable,
  roundIsComplete,
  setBroadcastAnswerShown,
  setLanePaused,
  setPlayerInactive,
  stopRoundInPlace,
  syncLaneRosters,
  tickRound,
} from "../services/lanes";
import {
  applyCategoryLike,
  applyCategoryVote,
  buildCategoryPoll,
} from "../services/preferences";
import {
  recordBallot,
  recordCategoryLike,
  recordCategoryVote,
  recordRoundPlayed,
} from "../services/insights";
import { buildSnapshot } from "../services/snapshot";
import { clearSeat, pinSeatToUrl, readSeat, saveSeat } from "../services/seat";
import {
  applyHostState,
  captureHostState,
  clearHostSession,
  parseHostEnvelope,
  readHostSession,
  saveHostSession,
} from "../services/hostSession";
import type { PersistedHostState } from "../services/hostSession";
import {
  PLAYER_CODE_LENGTH,
  hostProof,
  playerProof,
  suggestHostPassword,
} from "../services/proof";
import {
  Theme,
  applyTheme,
  isTheme,
  readThemePreference,
} from "../services/theme";
import {
  applyBotsSetting,
  botsSettingOpen,
  readBotsPreference,
  saveBotsPreference,
} from "../services/bots";
import {
  formatsToGenerate,
  readFormatPreference,
  readTypedAnswersPreference,
  saveTypedAnswersPreference,
} from "../services/formatPreference";
import {
  QuestionDifficulty,
  readDifficultyPreference,
  saveDifficultyPreference,
} from "../services/difficulty";
import {
  maySpeakFor,
  resolveJoinRequest,
  verifiedRejoinCode,
} from "../services/seats";
import {
  DEFAULT_BROADCAST_SUBTITLE,
  DEFAULT_BROADCAST_TITLE,
  MAX_BROADCAST_SUBTITLE_LENGTH,
  MAX_BROADCAST_TITLE_LENGTH,
  readBroadcastTextPreference,
  saveBroadcastTextPreference,
} from "../services/broadcastText";
import {
  bindRemote,
  judgeRemoteHello,
  judgeRemoteMessage,
  liveRemotes,
  PAIRING_KEY_PARAM,
} from "../services/remoteControl";
import type { RemoteBinding, RemoteBindings } from "../services/remoteControl";
import type { SeatBindings } from "../services/seats";
import {
  acceptsLatecomers,
  admit,
  admitAll,
  creditLatecomer,
  takesNewPlayers,
  turnAway,
} from "../services/latecomers";
import {
  allocatePin,
  claimRoomAsHost,
  clearStoredSnapshot,
  fetchHostState,
  openBroadcastWindow,
  publishHostSecret,
  publishHostState,
  postMessage,
  publishSnapshot,
  registerRoom,
  remoteUrl,
  releaseRoom,
  attachRoomChannel,
  detachRoomChannel,
  PLAYER_ATTACH_TIMEOUT_MS,
  warmUpRoomChannel,
  canReachOtherDevices,
  deviceIdentity,
  roomChannelReady,
  roomFailureReason,
  subscribeToMessages,
} from "../services/broadcastBus";

interface GameContextType extends GameState {
  /** True while a broadcast window is answering heartbeats. */
  broadcastConnected: boolean;
  /** The host's remotes that have checked in recently — tablets, phones. */
  remotes: RemoteBinding[];
  /**
   * Bumped each time a remote asks for the wheel to be spun. The host's own
   * wheel watches it and spins exactly as if the host had pressed SPIN, so
   * the desk, the projector and the phones all see one spin, not two.
   */
  remoteSpinRequest: number;
  /**
   * The same, for a category the host chose from a remote instead of
   * spinning for: `seq` goes up with each request, and the host's wheel turns
   * itself to `categoryId` and lands there.
   */
  remotePickRequest: { seq: number; categoryId: string };
  /**
   * The link a tablet opens to become this game's remote without typing the
   * host password: the remote's address with the password's proof after the
   * `#`. Null until there is a game to pair with.
   */
  remotePairingUrl: () => string | null;
  initHost: () => void;
  initJoin: () => void;
  /** `formats` limits which question types Claude writes; omitted, it uses them all. */
  generateGame: (rounds: number, questions: number, formats?: QuestionType[]) => Promise<void>;
  confirmGame: () => void;
  setGameName: (name: string) => void;
  /** Choose the password that gets this game back. Set before the lobby opens. */
  setHostPassword: (password: string) => void;
  /** Open the door back into a game this host was already running. */
  initHostResume: () => void;
  /**
   * Take a game back with its PIN and its host password.
   *
   * Works from the window that lost it and from a device that never had it:
   * the password is the proof, and the game comes back from whichever copy is
   * newer — this machine's, or the room's.
   */
  resumeHosting: (pin: string, password: string) => Promise<void>;
  clearResumeError: () => void;
  toggleHostAnswering: () => void;
  /**
   * Change the big screen's headline and the line under it. Either can be
   * left out to keep what it is; an empty string puts the default back.
   */
  setBroadcastText: (text: { title?: string; subtitle?: string }) => void;
  /**
   * Run the game double elimination — a first loss drops a player into the
   * loser's bracket rather than out. Only takes before the first round is
   * drawn: changing the format of a bracket already in play would rewrite who
   * is still alive in it.
   */
  setLosersBracket: (enabled: boolean) => void;
  /**
   * How many qualifying rounds come before the bracket. Same window as the
   * loser's bracket: up until the first round is drawn.
   */
  setQualifyingRounds: (rounds: number) => void;
  /**
   * Play a round robin instead of a bracket: everybody meets everybody,
   * nobody goes out, and the highest total wins. Same window as the loser's
   * bracket: up until the first round is drawn.
   */
  setRoundRobin: (enabled: boolean) => void;
  /**
   * Play a free-for-all instead: no opponents, every round ranked across the
   * whole room, the top three paid a placement bonus, and the highest total
   * after the last round wins. Takes precedence over the round robin. Same
   * window: up until the first round is drawn.
   */
  setFreeForAll: (enabled: boolean) => void;
  /**
   * Match play, the option that pairs with a free-for-all: the rounds are
   * played in matches of three categories, the best score across a match
   * wins it, the field is held for the length of a match, and the night goes
   * to whoever won the most matches. Does nothing without a free-for-all.
   * Same window: up until the first round is drawn.
   */
  setMatchPlay: (enabled: boolean) => void;
  /**
   * Mark a player away, so nothing in the room waits on them, or bring them
   * back. The game does this by itself when somebody lets two questions in a
   * row run out; this is the host's override in either direction. Returns
   * why not, if not.
   */
  markPlayerInactive: (playerId: string, inactive: boolean) => string | null;
  /**
   * End the night now and put the final places up — from the wheel, in the
   * middle of a round (which is settled on the scores as they stand first), or
   * between rounds. Whatever has been played decides 1st, 2nd and 3rd.
   */
  endGameNow: () => void;
  /**
   * Allow bots in this game, or take them out. Open while setting up, in the
   * lobby, and on round one's wheel before START ROUND — where turning them off
   * also redraws the first round without them.
   */
  setBotsEnabled: (enabled: boolean) => void;
  /**
   * Dress every screen in the room — this one, the projector, the remote and
   * every phone — in neon or Code Red. Cosmetic, so it is open at any point
   * in the game. Remembered on this device.
   */
  setTheme: (theme: Theme) => void;
  /**
   * Whether typed-answer questions may be in this game. Off, Claude is not
   * asked to write them and an import's typed rows are left out. Remembered
   * on this device.
   */
  setTypedAnswersEnabled: (enabled: boolean) => void;
  /** How hard Claude pitches generated questions. Remembered on this device. */
  setQuestionDifficulty: (level: QuestionDifficulty) => void;
  /** Whether bots can still be switched on or off. */
  botsSettingOpen: boolean;
  clearJoinError: () => void;
  updateConfig: (rounds: number, questions: number) => void;
  /**
   * Open the importer, carrying the shape the host has just dialled in. The
   * rounds and questions-per-round sliders mean the same thing whether the
   * questions come from Claude or from a spreadsheet, and an import that
   * ignored them was the reason a 40-question file became a 40-question round.
   */
  initImport: (rounds: number, questions: number) => void;
  /**
   * Fetch the premade question bank and go straight to choosing what to play.
   *
   * Same destination as `initImport`, minus the file picker: a host who has
   * not written a question and has no API key gets a night out of one tap.
   * Resolves either way — a bank that cannot be reached leaves the host on the
   * importer with the reason, not on a dead screen.
   */
  loadQuestionBank: (rounds: number, questions: number) => Promise<void>;
  importGame: (csvData: string) => void;
  /**
   * Turn the parsed import into a game: which categories to keep, how many of
   * them to play, and how many questions each round carries.
   */
  applyImportSelection: (selection: {
    categoryIds: string[];
    rounds: number;
    questionsPerRound: number;
  }) => void;
  /** Back from the trimming screen to the file picker, keeping nothing. */
  cancelImport: () => void;
  /**
   * Back from the review screen to the import's WHAT TO PLAY, with the whole
   * file still in hand. Null-safe to call: it does nothing when this game did
   * not come from an import.
   */
  reopenImportSelection: () => void;
  goBackToConfig: () => void;
  joinGame: (
    name: string,
    avatar: string,
    avatarColor?: string,
    avatarAccessory?: string,
    pin?: string,
    /**
     * The player's own code, chosen on their first join and typed again to get
     * back into the same seat from a device that remembers nothing.
     */
    rejoinCode?: string,
  ) => void;
  hostJoinAsPlayer: (name: string, avatar: string) => void;
  addBot: () => void;
  startGame: () => void;
  /**
   * Deal the round on whatever the wheel landed on. No argument: the category
   * was settled by `revealCategory` when the wheel stopped, and passing it
   * again would just be a second chance to disagree with the pointer.
   */
  startRound: () => void;
  beginWheelSpin: () => void;
  /**
   * The wheel has stopped on `landedIndex` — a position among the categories
   * still to be played, which is what the wheel draws. This is where the
   * round's category is actually decided: the landed category is moved into
   * this round's slot and everything downstream reads it from there.
   *
   * `categoryId` is what the pointer is actually over. The host may respin as
   * often as they like, and after the first landing the remainder is no longer
   * in the order the wheel is still drawing, so a second landing is found by
   * its id; the index is the fallback for a slice with no id to go on.
   */
  revealCategory: (landedIndex: number, categoryId?: string) => void;
  submitAnswer: (answer: Answer) => void;
  /**
   * Take the next question now instead of waiting out the rest of the reveal.
   * Speed is worth points, so nobody is made to sit and watch a countdown.
   */
  advanceMyQuestion: () => void;
  /**
   * Like, or take back a like on, one of the categories this game has played.
   * The caller says which way rather than this toggling: a guest reads their
   * own like off the host's snapshot, not off state they do not have.
   */
  setCategoryLike: (categoryId: string, liked: boolean) => void;
  /** Vote in the end-of-round ballot on what to play in future. */
  voteForCategory: (pollId: string, categoryId: string) => void;
  /** Draw a fresh set of options for the open ballot. Host only. */
  redrawCategoryPoll: () => void;
  /**
   * Deal a latecomer into the game, or send a knocked-out player back into
   * the bracket. Between rounds they land in the draw on the screen; during
   * a round they enter when the next one is drawn. Returns why not, or null.
   */
  admitPlayer: (playerId: string) => string | null;
  /** Deal in everybody on the bench. */
  admitLatecomers: () => void;
  /** Send a latecomer away before they were dealt in. Returns why not, or null. */
  turnAwayPlayer: (playerId: string) => string | null;
  nextRound: () => void;
  restartGame: () => void;
  playAgain: () => void;
  /**
   * Rewrite one question in place, as a question that is really different from
   * it and from everything else in the round. With no options it keeps the
   * slot's format and the question's own level. Resolves to why not when
   * nothing was replaced, so the review screen can say so rather than
   * spinning and quietly changing nothing.
   */
  regenerateQuestion: (
    roundNumber: number,
    questionIndex: number,
    opts?: RegenerateOptions,
  ) => Promise<ReviewResult>;
  /** Drop one question from a round. */
  removeQuestion: (roundNumber: number, questionIndex: number) => void;
  /** Drop a whole round — the category and every question under it. */
  removeRound: (roundNumber: number) => void;

  /* --- the review screen's editing tools --- *
   * Every one names its round by number — the number on the panel the host
   * clicked — and none of them touches another round. The ones that wait on
   * Claude find their round again by its `reviewId` when the answer comes
   * back, so two rounds can be regenerating at once, and a round dropped in
   * the meantime simply takes its answer with it. */
  /** Rewrite every question in a round that is not pinned. */
  regenerateRound: (roundNumber: number, opts?: RoundGenerationOptions) => Promise<ReviewResult>;
  /** Write `count` new questions onto the end of a round. */
  addGeneratedQuestions: (
    roundNumber: number,
    count: number,
    opts?: Omit<RoundGenerationOptions, "count">,
  ) => Promise<ReviewResult>;
  /** Add a hand-written question, read exactly as an imported row is. */
  addManualQuestion: (roundNumber: number, row: EditorRow) => ReviewResult;
  /** Replace a question with the host's edit of it, keeping its id and place. */
  updateQuestion: (roundNumber: number, questionIndex: number, row: EditorRow) => ReviewResult;
  /** Move a question within its round. The new order is the play order. */
  moveQuestion: (roundNumber: number, from: number, to: number) => void;
  /** Move a question to the end of another round. */
  moveQuestionToRound: (fromRound: number, questionIndex: number, toRound: number) => void;
  /** Pin or unpin a question, so a category regenerate leaves it alone. */
  toggleQuestionLock: (questionId: string) => void;
  /** The category's standing prompt, used by every regeneration in it. */
  setRoundInstructions: (roundNumber: number, text: string) => void;
  /** Generate a whole new category and add it as a round. */
  addRound: (categoryName: string, opts?: RoundGenerationOptions) => Promise<ReviewResult>;
  /** Save what is on the review screen, over the draft it came from if any. */
  saveReviewDraft: (name?: string) => SaveDraftResult;
  /** Open a saved draft (or the autosave) on the review screen. */
  loadReviewDraft: (id: string) => ReviewResult;
  deleteReviewDraft: (id: string) => void;

  /* --- host controls for running a live round --- *
   * Every question-level control now names the matchup it applies to: there is
   * no single question on screen to act on any more. The `all` variants are
   * for the moments a host really does mean the whole room. */
  revealLaneNow: (laneId: string) => void;
  toggleLanePaused: (laneId: string) => void;
  addLaneTime: (laneId: string, seconds: number) => void;
  revealAllLanesNow: () => void;
  setAllLanesPaused: (paused: boolean) => void;
  addTimeToAllLanes: (seconds: number) => void;
  /** Move the room's screen off the answer it is holding. */
  advanceBroadcastNow: () => void;
  /** Put the room's answer on the big screen, or take it down. */
  setRoomAnswerShown: (shown: boolean) => void;
  /** Cut to the round's results without waiting for the projector to catch up. */
  endRoundNow: () => void;
  toggleAutoAdvance: () => void;
  openBroadcast: () => void;
}

/** What a review-screen edit came to: done, or why not, in a host's words. */
export type ReviewResult = { ok: true; note?: string } | { ok: false; reason: string };

/** How one question is rewritten. Every field is optional. */
export interface RegenerateOptions {
  /** Omitted: the question's own level, or the night's. */
  difficulty?: QuestionDifficulty;
  /** Omitted: the slot's current format. "any": every format the host allows. */
  format?: QuestionType | "any";
  /**
   * "fresh" (the default) is a new question on anything in the category;
   * "same-idea" rewrites this one's subject at the requested level.
   */
  mode?: "fresh" | "same-idea";
  /** A prompt for this question. Omitted: the category's prompt, if any. */
  instructions?: string;
}

/** How a batch of questions for one round is written. */
export interface RoundGenerationOptions {
  /** How many questions the round should end up with (regenerate) or gets (add). */
  count?: number;
  difficulty?: QuestionDifficulty;
  /** Omitted or empty: the game's mix (the format picker's choice). */
  formats?: QuestionType[];
  instructions?: string;
}

const GameContext = createContext<GameContextType | undefined>(undefined);

/** A broadcast window that has not checked in for this long is treated as gone. */
const BROADCAST_TIMEOUT_MS = 6000;
/**
 * How long a join waits for the host of that PIN to answer before giving up.
 * A host in the same browser answers in microseconds; one across the room
 * answers over someone's phone network, so the wait is not the same wait.
 */
const JOIN_TIMEOUT_MS = 1500;
const REMOTE_JOIN_TIMEOUT_MS = 10000;
/**
 * Once a host has answered, how long the seat itself may take to come back.
 *
 * Separate from the wait above, because by then the room is known to exist:
 * running out of time here is a slow link, and must not be reported as "no
 * game is running with that PIN" to a player looking at that very game.
 */
const REMOTE_SEAT_TIMEOUT_MS = 20000;
/** Used when the host never names the game. */
const DEFAULT_GAME_NAME = "OmniTrivia Night";

/* How often the running game is written down, so a host who loses their window
 * loses at most a moment of it rather than the night. Neither copy is written
 * per state change: during a round that is once a second, and the game carries
 * every question in it. */
const LOCAL_SAVE_INTERVAL_MS = 2000;
const REMOTE_SAVE_INTERVAL_MS = 6000;

/**
 * The largest game the room will hold, matching the payload limit in
 * `firebase/database.rules.json`. A game past it still saves to the host's own
 * machine, which is the copy that covers the case this is all for.
 */
const MAX_HOST_STATE_LENGTH = 786432;

/** Shown when this window's room has been reclaimed somewhere else. */
/**
 * Shown when the live database will not take this game's password check. The
 * game, the phones and the remote all still work; what does not is picking
 * the game back up on another device, which is the one thing this is for.
 */
const RULES_OUTDATED_WARNING =
  "The game database's security rules are out of date, so this game cannot be taken back on another device if this window is lost — and the remote will not show answers or rejoin codes. Publish them with `npm run rules:deploy`, or paste firebase/database.rules.json into Firebase console → Realtime Database → Rules (see MULTIPLAYER.md).";

const DISPLACED_WARNING =
  "Another device has taken over hosting this game with the host password. This window is no longer running it — close it, or start a new game.";

/* ------------------------------------------------------------------ *
 * Pure transitions
 *
 * A live round is driven entirely by `src/services/lanes.ts`: every player
 * owns their question, their clock and their reveal, and moves themselves
 * along. What is left here are the transitions that are genuinely about the
 * whole game — settling a round, drawing the ballot, ending the night.
 * ------------------------------------------------------------------ */

/**
 * Settle the round's matchups and draw the next one. Called when the last
 * question of a round has been revealed — or, with `drawNext` off, when the
 * host is ending the game and there is no next round to draw.
 */
const finishRound = (
  unsettled: GameState,
  { drawNext = true }: { drawNext?: boolean } = {},
): GameState => {
  // A round can be complete with seats still open: the ones whose players are
  // away, which the room stopped waiting on. They stop where they stand.
  const prev = retireOpenSeats(unsettled);
  const roundIndex = prev.currentRound - 1;
  const current = prev.bracket[roundIndex];

  if (!current) {
    return {
      ...prev,
      categoryPoll: buildCategoryPoll(prev, prev.currentRound),
      phase: GamePhase.ROUND_END,
    };
  }

  const poll = buildCategoryPoll(prev, prev.currentRound);

  // Who advances, who drops into the loser's bracket, who is out, and who the
  // next round pairs — one decision, made in `services/bracket` where it can
  // be tested without a room.
  const outcome = settleRound(current, prev.players, {
    losersBracket: prev.losersBracket,
    playedRounds: prev.bracket.slice(0, roundIndex),
    hasMoreRounds: drawNext && prev.currentRound < prev.totalRounds,
    // A bye is a dead seat in a room of people who came to play; the best
    // round on the Redemption Table takes it instead.
    wildcards: true,
    // A host running the room rather than playing it is not dealt back in.
    canWildcard: (player) => !player.isHost || prev.hostAnsweringEnabled,
    // Nobody goes out of a qualifying round; the bracket after them is drawn,
    // and re-drawn every round, on the totals.
    qualifyingRounds: prev.qualifyingRounds,
    seeded: true,
    finalBestOf: FINAL_BEST_OF,
  });

  const bracket = [...prev.bracket];
  bracket[roundIndex] = outcome.round;
  if (outcome.nextRound) bracket[roundIndex + 1] = outcome.nextRound;

  const out = new Set(outcome.eliminatedIds);
  const dropped = new Set(outcome.losersIds);
  const wildcards = new Set(outcome.wildcardIds);
  // Beating your opponent multiplies the round's points on your total.
  const withBonuses = prev.players.map((player) =>
    outcome.bonuses[player.id]
      ? { ...player, score: player.score + outcome.bonuses[player.id] }
      : player,
  );
  const players = withBonuses.map((player) =>
    // Checked first: a wildcard may have been knocked out by this very round.
    // Back in a loser's bracket game means back in the loser's bracket.
    wildcards.has(player.id)
      ? {
          ...player,
          eliminated: false,
          losersBracket: prev.losersBracket,
          wildcardUsed: true,
        }
      : out.has(player.id)
        ? { ...player, eliminated: true, losersBracket: false }
        : dropped.has(player.id)
          ? { ...player, losersBracket: true }
          : player,
  );

  // Anybody the host dealt in during the round enters the draw just made —
  // a latecomer into qualifying or onto the Redemption Table, a player sent
  // back in onto the bracket's entry side. With no next round there is
  // nothing to enter, and the flag is simply cleared.
  //
  // Match play holds the field for a whole match, so there the draw just made
  // only takes them if it opens one; otherwise they keep waiting for the
  // round that does.
  let next = bracket[roundIndex + 1] ?? null;
  const fieldHeld = fieldIsHeldFor(prev, prev.currentRound + 1);
  const entered = players.map((player) => {
    if (!player.entering) return player;
    if (!next) return { ...player, entering: false };
    if (fieldHeld) return player;
    const result = enterRound(next, player, prev.losersBracket);
    if (!result) return { ...player, entering: false };
    next = result.round;
    return result.player;
  });
  if (next) bracket[roundIndex + 1] = next;

  // A latecomer who has just taken their seat is credited the field's lowest
  // score now — after this round's bonuses, so the round they sat out counts
  // in what they are owed. A player sent back in from the Redemption Table was
  // never on the bench and keeps what they have.
  const seated = entered
    .filter((player, index) => players[index].benched && players[index].entering && !player.benched)
    .reduce(
      (state, player) => creditLatecomer(state, player.id, prev.currentRound + 1),
      { ...prev, bracket, players: entered },
    );

  // One survivor means the bracket is decided and the game is over, even if
  // there are rounds left on the card. A bracket only exists when there were
  // two or more players to draw, so there is no degenerate case here where a
  // lone player is walked through byes for the rest of the night.
  return {
    ...prev,
    bracket: seated.bracket,
    players: seated.players,
    championId: outcome.championId,
    categoryPoll: poll,
    phase: GamePhase.ROUND_END,
  };
};

/**
 * End the night: settle who won, and go to the final results.
 *
 * Reached two ways — the rounds ran out or the bracket was decided, or the
 * host ended the game early. Either way the places are decided on what was
 * actually played: a draw for a round nobody has played yet (on the wheel, or
 * up on the screen between rounds) is taken off the bracket, because it
 * decides nothing and would otherwise sit on the final screen as "live".
 */
const concludeGame = (prev: GameState): GameState => {
  const bracket = prev.bracket.filter((round) => round.resolved);
  return {
    ...prev,
    bracket,
    // The format comes from the setting: a round robin ended on round one's
    // wheel has no rounds left to say it was one.
    championId:
      prev.championId ??
      championAtEnd(prev.players, bracket, gameFormat(prev), {
        matchPlay: prev.matchPlay,
      }),
    wheelSpinning: false,
    phase: GamePhase.GAME_OVER,
  };
};

/**
 * The game PIN carried on this page's own URL, if there is one.
 *
 * The lobby's QR code encodes the app's URL with `?pin=` already filled in
 * (see `joinUrl`), so a link that carries one is somebody who has already
 * chosen their game by pointing a camera at it. Anything that is not four
 * digits was not written by us and is ignored rather than prefilled into the
 * form.
 */
const readInitialPin = (): string | null => {
  try {
    const pin = new URLSearchParams(window.location.search).get("pin");
    return pin && /^\d{4}$/.test(pin) ? pin : null;
  } catch {
    return null;
  }
};

export const GameProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  // Read once, before the first state, because it decides which screen this
  // page opens on as well as what is in the form when it gets there. A lazy
  // initialiser rather than a plain call: this provider re-renders on every
  // tick of the round clock, and the URL it would be re-reading cannot change
  // without the page being loaded again anyway.
  const [initialPin] = useState(readInitialPin);

  const [state, setState] = useState<GameState>({
    // A scan has already said "this game, please". Landing such a page on the
    // start screen asks the question a second time, and every player in the
    // room has to answer it by finding JOIN GAME — so go straight to the seat
    // they came for, with the PIN already in it.
    phase: initialPin ? GamePhase.JOIN : GamePhase.START,
    mode: GameMode.STANDARD,
    players: [],
    currentPlayerId: null,
    isHost: false,
    gamePin: null,
    gameName: "",
    // Whatever this host put on the big screen last time, or the defaults.
    broadcastTitle: readBroadcastTextPreference().title,
    broadcastSubtitle: readBroadcastTextPreference().subtitle,
    // Offered rather than demanded: a host who never thinks about this still
    // ends up with a game they can get back, and can overwrite it with
    // something they will remember if they would rather.
    hostPassword: suggestHostPassword(),
    clientPin: null,
    clientPlayerId: null,
    joining: false,
    joinError: null,
    resuming: false,
    resumeError: null,
    totalRounds: 3,
    questionsPerRound: 5,
    roundsConfig: [],
    importPreview: null,
    currentRound: 0,
    questionsQueue: [],
    usedCategories: [],
    selectedCategory: null,
    bracket: [],
    championId: null,
    lanes: [],
    broadcastQuestionIndex: 0,
    broadcastRevealing: false,
    broadcastRevealSecondsLeft: REVEAL_DURATION,
    broadcastAnswerShown: false,
    autoAdvance: true,
    losersBracket: false,
    roundRobin: false,
    freeForAll: false,
    matchPlay: false,
    qualifyingRounds: DEFAULT_QUALIFYING_ROUNDS,
    // A host who turned bots off last time meant it for next time too.
    botsEnabled: readBotsPreference(),
    // Every new game opens in neon; Code Red is switched on for the night.
    theme: readThemePreference(),
    // Off unless this host switched them on: typing is the format a room
    // likes least.
    typedAnswersEnabled: readTypedAnswersPreference(),
    questionDifficulty: readDifficultyPreference(),
    hostAnsweringEnabled: true,
    wheelSpinning: false,
    categoryRevealed: false,
    categoryLikes: [],
    categoryPoll: null,
    loading: false,
    error: null,
    contentWarning: null,
    initialPin,
    roomWarning: null,
  });

  const [broadcastConnected, setBroadcastConnected] = useState(false);
  const [remotes, setRemotes] = useState<RemoteBinding[]>([]);
  const [remoteSpinRequest, setRemoteSpinRequest] = useState(0);
  const [remotePickRequest, setRemotePickRequest] = useState({ seq: 0, categoryId: "" });
  const broadcastSeenAt = useRef(0);
  // Identifies this host window on the shared channel. Two host tabs in one
  // browser would otherwise both publish into the same projector.
  const hostId = useRef<string>(
    globalThis.crypto?.randomUUID?.() ?? `host-${Math.random().toString(36).slice(2)}`,
  );
  const stateRef = useRef(state);
  stateRef.current = state;

  /**
   * Questions a review action has accepted for a round but that may not be in
   * `stateRef` yet, by the round's `reviewId`.
   *
   * Two regenerations in one round can be in flight at once — the host clicks
   * ↻ on question 2 and then on question 4 — and each was checked against the
   * round as it stood when it *started*. If both come back with the same new
   * question, neither request saw the other's, and both would go in. Checking
   * against `stateRef` when each answer lands is not enough on its own either:
   * `stateRef` only catches up when React renders, and two answers can arrive
   * between renders. So every accepted question is noted here the moment it
   * is accepted, the next answer is checked against the round *and* this
   * list, and the entries are pruned once a render shows them in the round.
   */
  const acceptedInFlight = useRef(new Map<string, Question[]>());
  useEffect(() => {
    for (const [reviewId, accepted] of acceptedInFlight.current) {
      const round = state.roundsConfig.find((rc) => rc.reviewId === reviewId);
      const waiting = round ? accepted.filter((q) => !round.questions.includes(q)) : [];
      if (waiting.length > 0) acceptedInFlight.current.set(reviewId, waiting);
      else acceptedInFlight.current.delete(reviewId);
    }
  }, [state.roundsConfig]);

  /** A round's questions as they will be once every accepted answer is in. */
  const roundAsAccepted = (reviewId: string): Question[] => [
    ...(stateRef.current.roundsConfig.find((rc) => rc.reviewId === reviewId)?.questions ?? []),
    ...(acceptedInFlight.current.get(reviewId) ?? []),
  ];

  const noteAccepted = (reviewId: string, questions: readonly Question[]): void => {
    acceptedInFlight.current.set(reviewId, [
      ...(acceptedInFlight.current.get(reviewId) ?? []),
      ...questions,
    ]);
  };

  /**
   * What this room's host password hashes to, once there is a room.
   *
   * Held rather than recomputed because the password itself is deliberately
   * forgotten: a window that resumed a game knows the proof it got in with and
   * never learns what was typed to produce it.
   */
  const hostProofRef = useRef<string | null>(null);

  /**
   * Which signed-in device holds each seat, for players who joined from one.
   *
   * A message carries the player id it claims to speak for, and player ids are
   * on every snapshot the room can read. The database's own idea of who sent a
   * message is the part that cannot be forged, so seats are bound to it on the
   * way in and every later message is checked against that binding — otherwise
   * anyone who knows the PIN could answer, or quit, as somebody else.
   */
  const seatUids = useRef<SeatBindings>(new Map());

  /* ---------------------------------------------------------------- *
   * Round clock
   *
   * One interval for the whole round: it hands a second to every seat, each
   * of which spends it on its own question or its own reveal. Players need no
   * timer of their own to run independently — only their own numbers.
   * ---------------------------------------------------------------- */
  useEffect(() => {
    if (state.phase !== GamePhase.PLAYING) return;

    const timer = setInterval(() => {
      setState((prev) => {
        const next = tickRound(prev);
        return roundIsComplete(next) ? finishRound(next) : next;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [state.phase]);

  // This window's own theme — the host's choice, or this device's last one
  // before it hosts anything. A window that has joined someone else's room
  // wears that host's theme instead, and the player screen paints it.
  useEffect(() => {
    if (!state.clientPin) applyTheme(state.theme);
  }, [state.clientPin, state.theme]);

  // Auto-add bots in the lobby so a host testing alone still gets a bracket.
  useEffect(() => {
    if (
      !state.isHost ||
      !state.botsEnabled ||
      state.phase !== GamePhase.LOBBY ||
      state.players.length >= 3
    ) {
      return;
    }

    const botInterval = setInterval(() => addBot(), 3000);
    return () => clearInterval(botInterval);
  }, [state.isHost, state.botsEnabled, state.phase, state.players.length]);

  /** Take one answer into whichever seat the player is playing from. */
  const recordAnswer = useCallback((playerId: string, answer: Answer) => {
    setState((prev) => {
      const next = recordLaneAnswer(prev, playerId, answer);
      // The last player to finish can end the round with their answer, so
      // this has to be checked here and not only on the clock.
      return roundIsComplete(next) ? finishRound(next) : next;
    });
  }, []);

  /* ---------------------------------------------------------------- *
   * Bots answer on a spread of timers, one per seat, so the field actually
   * spreads out the way a room of real players does.
   * ---------------------------------------------------------------- */
  // Keyed by seat and question, so one bot moving on never reshuffles the
  // think time of the bot sitting across the table from it.
  const botTimers = useRef(new Map<string, number[]>());

  useEffect(() => {
    const clearKey = (key: string) => {
      botTimers.current.get(key)?.forEach(clearTimeout);
      botTimers.current.delete(key);
    };

    if (state.phase !== GamePhase.PLAYING) {
      [...botTimers.current.keys()].forEach(clearKey);
      return;
    }

    const bots = new Set(state.players.filter((p) => p.isBot).map((p) => p.id));
    const live = new Set<string>();

    state.lanes.forEach((lane) => {
      lane.seats.forEach((seat) => {
        if (seat.status !== LaneStatus.ANSWERING) return;
        if (!bots.has(seat.playerId)) return;

        const key = `${lane.id}:${seat.playerId}:${seat.questionIndex}`;
        live.add(key);
        if (botTimers.current.has(key)) return; // already thinking

        const question = state.questionsQueue[seat.questionIndex];
        if (!question) return;

        const alreadyIn = laneAnswers(lane, seat.questionIndex).some(
          (a) => a.playerId === seat.playerId,
        );
        if (alreadyIn) return;

        // Leave a second on the clock so a bot never lands after time is up.
        // A thirty-second puzzle earns a longer think than a true/false, in
        // the same proportion a person would take.
        const latest = Math.min(
          seat.timeLeft - 1,
          Math.round((BOT_MAX_THINK_SECONDS * seat.questionDuration) / TIMER_DURATION),
        );
        const spread = Math.max(0, latest - BOT_MIN_THINK_SECONDS);

        const answerUp = () => {
          const current = stateRef.current.lanes
            .find((candidate) => candidate.id === lane.id)
            ?.seats.find((candidate) => candidate.playerId === seat.playerId);

          // The seat has moved on without this bot; its answer was built for a
          // question that is no longer the one in front of it.
          if (!current || current.questionIndex !== seat.questionIndex) return;

          // A paused seat is a host holding that table, so its bot waits too.
          if (current.timerPaused) {
            botTimers.current.set(key, [
              ...(botTimers.current.get(key) ?? []),
              window.setTimeout(answerUp, 1000),
            ]);
            return;
          }

          recordAnswer(
            seat.playerId,
            botAnswerFor(question, Math.random() < BOT_ACCURACY),
          );
        };

        const delay = (BOT_MIN_THINK_SECONDS + Math.random() * spread) * 1000;
        botTimers.current.set(key, [
          window.setTimeout(answerUp, Math.max(500, delay)),
        ]);
      });
    });

    // Drop the timers for questions the field has already moved past.
    [...botTimers.current.keys()]
      .filter((key) => !live.has(key))
      .forEach(clearKey);
    // Deliberately not keyed on the answers: rescheduling on every answer
    // would keep resetting the bots' think time.
  }, [state.phase, state.lanes, state.players, state.questionsQueue, recordAnswer]);

  useEffect(
    () => () => {
      botTimers.current.forEach((timers) => timers.forEach(clearTimeout));
      botTimers.current.clear();
    },
    [],
  );

  /* ---------------------------------------------------------------- *
   * The durable record of what the room likes
   *
   * Written by diffing committed state rather than from inside the handlers,
   * so a re-sent message, a re-render or a double-invoked updater cannot turn
   * one tap into two rows in the host's data. The baselines below are what has
   * already been banked; only the difference is ever written.
   * ---------------------------------------------------------------- */
  const likeBaseline = useRef(new Map<string, Set<string>>());
  const ballotId = useRef<string | null>(null);
  const voteBaseline = useRef(new Map<string, string>());
  const roundsRecorded = useRef(new Set<string>());

  const resetInsightBaselines = () => {
    likeBaseline.current = new Map();
    ballotId.current = null;
    voteBaseline.current = new Map();
    roundsRecorded.current = new Set();
  };

  useEffect(() => {
    if (!state.isHost) return;

    state.categoryLikes.forEach((tally) => {
      const before = likeBaseline.current.get(tally.category.id) ?? new Set<string>();
      const now = new Set(tally.playerIds);

      now.forEach((playerId) => {
        if (!before.has(playerId)) recordCategoryLike(tally.category, true);
      });
      before.forEach((playerId) => {
        if (!now.has(playerId)) recordCategoryLike(tally.category, false);
      });

      likeBaseline.current.set(tally.category.id, now);
    });
  }, [state.isHost, state.categoryLikes]);

  useEffect(() => {
    if (!state.isHost) return;

    const poll = state.categoryPoll;
    if (!poll) {
      // A closed ballot is not a retraction: the votes it collected were real
      // and stay banked. Only the baseline is forgotten.
      ballotId.current = null;
      voteBaseline.current = new Map();
      return;
    }

    if (ballotId.current !== poll.id) {
      ballotId.current = poll.id;
      voteBaseline.current = new Map();
      recordBallot(poll.options);
    }

    const optionsById = new Map(poll.options.map((option) => [option.id, option]));
    const before = voteBaseline.current;
    const now = new Map(Object.entries(poll.votes));

    now.forEach((categoryId, playerId) => {
      const previous = before.get(playerId);
      if (previous === categoryId) return;

      // A changed vote takes itself off the option it left, so the totals stay
      // equal to what the room actually wanted.
      const left = previous ? optionsById.get(previous) : undefined;
      if (left) recordCategoryVote(left, -1);

      const picked = optionsById.get(categoryId);
      if (picked) recordCategoryVote(picked, 1);
    });

    voteBaseline.current = now;
  }, [state.isHost, state.categoryPoll]);

  useEffect(() => {
    if (!state.isHost || state.phase !== GamePhase.ROUND_END) return;

    const category = state.roundsConfig[state.currentRound - 1]?.category;
    if (!category) return;

    const key = `${state.gamePin}:${state.currentRound}:${category.id}`;
    if (roundsRecorded.current.has(key)) return;
    roundsRecorded.current.add(key);
    recordRoundPlayed(category);
  }, [
    state.isHost,
    state.phase,
    state.currentRound,
    state.roundsConfig,
    state.gamePin,
  ]);

  /* ---------------------------------------------------------------- *
   * Publish to the broadcast window
   * ---------------------------------------------------------------- */
  useEffect(() => {
    if (!state.isHost) return;
    publishSnapshot(buildSnapshot(state, hostId.current));
  }, [state]);

  /* ---------------------------------------------------------------- *
   * Keeping the game where the host can get it back
   *
   * The host window *is* the game — the questions, the scores, the bracket and
   * every clock in the round live in this state and nowhere else. So it is
   * written down as it goes: on this machine, and in the room itself where a
   * device that can prove the host password may read it. Neither copy is
   * written on every change, because during a round there is one a second and
   * each carries the whole round's questions with it.
   * ---------------------------------------------------------------- */
  const savedLocallyAt = useRef(0);
  const savedRemotelyAt = useRef(0);
  const savedPhase = useRef<GamePhase | null>(null);

  const persistHostSession = useCallback(
    (snapshot: GameState, force = false): void => {
      const pin = snapshot.gamePin;
      const proof = hostProofRef.current;
      if (!snapshot.isHost || !pin || !proof) return;

      // A phase change is the interesting kind of change — a round starting, a
      // round settling, the game ending — and worth both copies immediately.
      const turned = savedPhase.current !== snapshot.phase;
      savedPhase.current = snapshot.phase;

      const now = Date.now();
      const state = captureHostState(snapshot);

      if (force || turned || now - savedLocallyAt.current >= LOCAL_SAVE_INTERVAL_MS) {
        savedLocallyAt.current = now;
        saveHostSession({
          pin,
          hostId: hostId.current,
          proof,
          seats: [...seatUids.current.entries()],
          state,
        });
      }

      if (
        canReachOtherDevices() &&
        (force || turned || now - savedRemotelyAt.current >= REMOTE_SAVE_INTERVAL_MS)
      ) {
        savedRemotelyAt.current = now;
        const payload = JSON.stringify({
          state,
          seats: [...seatUids.current.entries()],
        });
        if (payload.length <= MAX_HOST_STATE_LENGTH) {
          void publishHostState(pin, hostId.current, payload);
        }
      }
    },
    [],
  );

  useEffect(() => {
    persistHostSession(state);
  }, [state, persistHostSession]);

  // A page being closed is the whole reason any of this exists, and it is the
  // one moment there is no time to wait for an interval. localStorage is
  // synchronous, so this copy always lands; the room's may not, which is why
  // the two are kept in step during play rather than only here.
  useEffect(() => {
    if (!state.isHost || !state.gamePin) return;

    const save = () => persistHostSession(stateRef.current, true);
    window.addEventListener("pagehide", save);
    return () => window.removeEventListener("pagehide", save);
  }, [state.isHost, state.gamePin, persistHostSession]);

  useEffect(() => {
    if (!state.isHost) return;
    const beat = setInterval(
      () =>
        postMessage({
          type: "host-heartbeat",
          at: Date.now(),
          hostId: hostId.current,
        }),
      2000,
    );
    return () => clearInterval(beat);
  }, [state.isHost]);

  useEffect(() => {
    const unsubscribe = subscribeToMessages((message) => {
      if (
        message.type !== "broadcast-hello" &&
        message.type !== "broadcast-heartbeat"
      ) {
        return;
      }

      // A display latched onto another host tab is not watching this one, so
      // its heartbeats must not light up this host's pill.
      const watching = message.hostId;
      if (watching && watching !== hostId.current) return;

      broadcastSeenAt.current = Date.now();
      setBroadcastConnected(true);

      // A window that just opened may have hydrated from a stale snapshot.
      if (message.type === "broadcast-hello" && stateRef.current.isHost) {
        publishSnapshot(buildSnapshot(stateRef.current, hostId.current));
      }
    });

    const check = setInterval(() => {
      setBroadcastConnected(
        Date.now() - broadcastSeenAt.current < BROADCAST_TIMEOUT_MS,
      );
    }, 2000);

    return () => {
      unsubscribe();
      clearInterval(check);
    };
  }, []);

  /* ---------------------------------------------------------------- *
   * Hosting a room: answering for the PIN, and admitting the players
   * who ask for it
   * ---------------------------------------------------------------- */
  useEffect(() => {
    const unsubscribe = subscribeToMessages((message, meta) => {
      const current = stateRef.current;
      if (!current.isHost || !current.gamePin) return;

      const speaksFor = (playerId: string): boolean =>
        maySpeakFor(seatUids.current, playerId, meta);

      if (message.type === "room-query") {
        if (message.pin !== current.gamePin) return;
        postMessage({
          type: "room-offer",
          pin: current.gamePin,
          nonce: message.nonce,
          hostId: hostId.current,
          gameName: current.gameName,
          // A latecomer is benched until the host deals them in, so the door
          // stays open for as long as the game is running.
          open: takesNewPlayers(current),
        });
        return;
      }

      if (message.type === "player-join") {
        if (message.pin !== current.gamePin) return;

        // Who this is — a new player, a phone that reloaded, or somebody
        // coming back with the code they chose — is one decision, and it is
        // made in `services/seats` where it can be tested without a room.
        const decision = resolveJoinRequest({
          players: current.players,
          seats: seatUids.current,
          lobbyOpen: current.phase === GamePhase.LOBBY,
          lateJoin: acceptsLatecomers(current),
          request: {
            playerId: message.playerId,
            name: message.name,
            rejoinProof: message.rejoinProof,
          },
          meta,
        });

        const { accepted, seatId } = decision;

        if (accepted && meta) seatUids.current.set(seatId, meta.uid);

        // The code itself is kept only when it is the code the proof was
        // made from — anything else is somebody's typo or somebody's mischief,
        // and reading the wrong one back to a player is worse than none.
        const rejoinCode = verifiedRejoinCode(
          current.gamePin,
          message.rejoinCode,
          message.rejoinProof,
        );

        if (accepted) {
          setState((prev) => {
            const existing = prev.players.find((p) => p.id === seatId);

            // A returning player keeps their score, their streak and their
            // place in the bracket, and gets whatever they look like now: a
            // new phone is a new avatar picker, and the room should see the
            // person rather than the device.
            if (existing) {
              return {
                ...prev,
                players: prev.players.map((p) =>
                  p.id === seatId
                    ? {
                        ...p,
                        name: message.name || p.name,
                        avatar: message.avatar || p.avatar,
                        avatarColor: message.avatarColor ?? p.avatarColor,
                        avatarAccessory:
                          message.avatarAccessory ?? p.avatarAccessory,
                        // Set on a first join and kept on every later one, so
                        // a reload cannot quietly drop a player's way back in.
                        rejoinProof: message.rejoinProof ?? p.rejoinProof,
                        // A code that came with a different proof from the
                        // one kept belongs to that proof, not this one.
                        rejoinCode:
                          rejoinCode ??
                          (message.rejoinProof && message.rejoinProof !== p.rejoinProof
                            ? undefined
                            : p.rejoinCode),
                      }
                    : p,
                ),
              };
            }

            const player: Player = {
              id: seatId,
              name: message.name,
              avatar: message.avatar,
              avatarColor: message.avatarColor,
              avatarAccessory: message.avatarAccessory,
              rejoinProof: message.rejoinProof,
              rejoinCode,
              score: 0,
              roundScore: 0,
              isBot: false,
              streak: 0,
              // Somebody who arrived after START GAME waits on the bench for
              // the host to deal them in; they are not drawn and not waited on.
              ...(decision.benched ? { benched: true, redemptionScore: 0 } : {}),
            };
            return { ...prev, players: [...prev.players, player] };
          });
        }

        postMessage({
          type: "player-join-result",
          clientId: message.clientId,
          accepted,
          playerId: accepted ? seatId : undefined,
          rejoined: accepted ? decision.rejoined : undefined,
          benched: accepted ? decision.benched : undefined,
          reason: decision.reason,
          hostId: hostId.current,
          gameName: current.gameName,
          pin: current.gamePin,
        });
        return;
      }

      if (message.type === "player-answer") {
        if (message.pin !== current.gamePin) return;
        if (!speaksFor(message.playerId)) return;
        recordAnswer(message.playerId, message.answer);
        return;
      }

      if (message.type === "player-advance") {
        if (message.pin !== current.gamePin) return;
        if (!speaksFor(message.playerId)) return;
        // Their own seat, and only theirs: reading the answer quickly buys
        // them the next question, not the table's.
        setState((prev) => {
          const next = advancePlayerNow(prev, message.playerId);
          return roundIsComplete(next) ? finishRound(next) : next;
        });
        return;
      }

      if (message.type === "category-like") {
        if (message.pin !== current.gamePin) return;
        if (!speaksFor(message.playerId)) return;
        setState((prev) =>
          applyCategoryLike(
            prev,
            message.playerId,
            message.categoryId,
            message.liked,
          ),
        );
        return;
      }

      if (message.type === "category-vote") {
        if (message.pin !== current.gamePin) return;
        if (!speaksFor(message.playerId)) return;
        setState((prev) =>
          applyCategoryVote(
            prev,
            message.playerId,
            message.pollId,
            message.categoryId,
          ),
        );
        return;
      }

      if (message.type === "player-leave") {
        if (message.pin !== current.gamePin) return;
        if (!speaksFor(message.playerId)) return;
        seatUids.current.delete(message.playerId);
        setState((prev) => {
          // Their seat goes with them: a seat with nobody behind it would hold
          // the big screen up for a full clock on every question left.
          const next = openBroadcastRevealIfDue(
            retirePlayerSeats(
              {
                ...prev,
                players: prev.players.filter((p) => p.id !== message.playerId),
              },
              message.playerId,
            ),
          );
          return roundIsComplete(next) ? finishRound(next) : next;
        });
      }
    });

    return unsubscribe;
  }, [recordAnswer]);

  /**
   * Keep this room's claim on its PIN fresh.
   *
   * It no longer hands the PIN back when the window goes away. That was the
   * whole bug: every way a host leaves a page — a reload, the back button, a
   * closed tab, a sleeping laptop — looks identical to being finished, and
   * treating them the same took the game down with the window. The room now
   * stays claimed and stops being refreshed, which reads as "no host is
   * answering" to a joining phone and as "still yours" to a host coming back
   * with the PIN and the password. `restartGame` is what actually ends it.
   */
  useEffect(() => {
    if (!state.isHost || !state.gamePin) return;

    const pin = state.gamePin;
    const name = state.gameName;
    const id = hostId.current;

    // `open` is read fresh on every beat rather than keyed into this effect,
    // so the room's advertised state follows the game without the heartbeat
    // being torn down and rebuilt at every phase change.
    const beat = async () => {
      const result = await registerRoom(
        pin,
        id,
        name,
        takesNewPlayers(stateRef.current),
      );

      // Refused means another device reclaimed this room with the host
      // password — which is a thing a host may legitimately do from a phone
      // when this window is the one that went wrong. This window is no longer
      // driving anything, and has to say so rather than carry on looking like
      // it is.
      if (result === "denied") {
        // And it stops writing the game down. Both copies are keyed to the
        // proof, so dropping it here is what keeps a window that is no longer
        // hosting from saving its own frozen version over the one the live
        // host is still advancing.
        hostProofRef.current = null;

        setState((prev) =>
          prev.roomWarning === DISPLACED_WARNING
            ? prev
            : { ...prev, roomWarning: DISPLACED_WARNING },
        );
      }
    };

    void beat();
    const keepAlive = setInterval(() => void beat(), 2000);

    return () => clearInterval(keepAlive);
  }, [state.isHost, state.gamePin, state.gameName]);



  const initHost = () => {
    setState((prev) => ({
      ...prev,
      isHost: true,
      phase: GamePhase.HOST_CONFIG,
    }));
  };

  const initJoin = () => {
    setState((prev) => ({ ...prev, isHost: false, phase: GamePhase.JOIN }));
  };

  /* ---------------------------------------------------------------- *
   * Taking a game back
   * ---------------------------------------------------------------- */

  const setHostPassword = (password: string) =>
    setState((prev) => ({ ...prev, hostPassword: password }));

  const initHostResume = () =>
    setState((prev) => ({
      ...prev,
      phase: GamePhase.HOST_RESUME,
      resuming: false,
      resumeError: null,
    }));

  const clearResumeError = () =>
    setState((prev) => ({ ...prev, resumeError: null }));

  /**
   * Seed the insight baselines from a game that was already under way.
   *
   * The durable record of likes, votes and rounds played is written by diffing
   * committed state against what has already been banked. A restored game
   * arrives with all of it in state and none of it in the baselines, so
   * without this a host walking back in would bank every like in the game a
   * second time and every round they had already played again.
   */
  const adoptInsightBaselines = (restored: PersistedHostState): void => {
    likeBaseline.current = new Map(
      restored.categoryLikes.map((tally) => [
        tally.category.id,
        new Set(tally.playerIds),
      ]),
    );

    ballotId.current = restored.categoryPoll?.id ?? null;
    voteBaseline.current = new Map(
      Object.entries(restored.categoryPoll?.votes ?? {}),
    );

    // A round is banked when it ends, so the round in progress is not one of
    // them — recording it here would be the one that never got counted.
    const banked =
      restored.phase === GamePhase.ROUND_END ||
      restored.phase === GamePhase.GAME_OVER
        ? restored.currentRound
        : restored.currentRound - 1;

    roundsRecorded.current = new Set(
      restored.roundsConfig
        .slice(0, Math.max(0, banked))
        .map(
          (round, index) =>
            `${restored.gamePin}:${index + 1}:${round.category.id}`,
        ),
    );
  };

  /**
   * Take a game back with its PIN and its host password.
   *
   * Two things have to come back, and they come from different places. The
   * *room* is reclaimed by proving the password to the database, which is what
   * makes this work from a device that has never seen this game. The *game* is
   * restored from whichever saved copy is newer: this machine's, or the one in
   * the room. Either alone is enough to host from.
   */
  const resumeHosting = async (pin: string, password: string): Promise<void> => {
    const code = pin.trim();
    const secret = password.trim();

    if (!/^\d{4}$/.test(code)) {
      setState((prev) => ({
        ...prev,
        resumeError: "Enter the game's four-digit PIN.",
      }));
      return;
    }

    if (!secret) {
      setState((prev) => ({
        ...prev,
        resumeError: "Enter the host password from when you opened the game.",
      }));
      return;
    }

    setState((prev) => ({ ...prev, resuming: true, resumeError: null }));

    const stop = (resumeError: string): void => {
      setState((prev) => ({ ...prev, resuming: false, resumeError }));
    };

    const proof = hostProof(code, secret);

    // This machine's own copy. Its proof is a full check of the password on
    // its own, which is what lets a host get their game back on screen even
    // with the database unreachable.
    const local = readHostSession(code);
    const localMatches = Boolean(local && local.proof === proof);

    const remoteConfigured = canReachOtherDevices();
    const connected = remoteConfigured ? await roomChannelReady() : false;
    const claim = connected ? await claimRoomAsHost(code, proof) : null;

    if (claim !== "ok" && !localMatches) {
      stop(
        claim === "denied"
          ? `That host password does not match the game on PIN ${code}. A game opened before the password existed cannot be taken back this way — the room has nothing to check against.`
          : claim === "missing"
            ? `No game is waiting on PIN ${code}. A game nobody comes back to is cleared after half an hour, and a game the host ended is gone for good.`
            : remoteConfigured
              ? "Could not reach the game server, and this browser is not holding that game either. Check this device's internet connection, or come back on the machine that was hosting."
              : local
                ? `That host password does not match the game this browser was hosting on PIN ${local.pin}.`
                : `This browser is not holding a game on PIN ${code}, and without multiplayer configured there is nowhere else to look. A game can only be taken back on the machine that was hosting it.`,
      );
      return;
    }

    let restored = localMatches ? (local?.state ?? null) : null;
    let resumedHostId = localMatches ? (local?.hostId ?? null) : null;
    let seats: [string, string][] = localMatches ? (local?.seats ?? []) : [];

    if (claim === "ok") {
      const held = await fetchHostState(code);
      const fromRoom = parseHostEnvelope(held?.payload);

      // The room's copy wins when it is the newer of the two: the host may
      // have carried on from another device after this machine last saved.
      if (fromRoom && held && (!restored || held.at > (local?.at ?? 0))) {
        restored = fromRoom.state;
        resumedHostId = held.hostId || resumedHostId;
        seats = fromRoom.seats;
      }
    }

    const game = restored;
    if (!game) {
      stop(
        `PIN ${code} is yours, but no saved copy of that game could be found — not on this machine and not in the room. There is nothing to carry on from.`,
      );
      return;
    }

    const attached = await attachRoomChannel(code, true);

    // Publish under the id this game was already published with, so a
    // projector window that is still open keeps following it instead of
    // waiting to be re-opened and re-latched.
    if (resumedHostId) hostId.current = resumedHostId;
    hostProofRef.current = proof;
    seatUids.current = new Map(seats);
    adoptInsightBaselines(game);

    // Nothing has been saved by *this* window yet, so the first state change
    // after the resume should write both copies rather than wait out an
    // interval it never started.
    savedLocallyAt.current = 0;
    savedRemotelyAt.current = 0;
    savedPhase.current = null;

    const roomWarning =
      !remoteConfigured || (attached && claim === "ok")
        ? null
        : "This game is back on this screen, but the room could not be reached — players' phones cannot reconnect until it is. Check this device's internet connection.";

    if (claim === "ok" && attached) {
      await registerRoom(
        code,
        hostId.current,
        game.gameName,
        game.phase === GamePhase.LOBBY,
      );
    }

    setState((prev) => ({
      ...applyHostState(prev, game, code),
      roomWarning,
    }));

    // Whichever bindings came back, they are a snapshot of a moment that has
    // passed: a player who joined after the last save is not in them, and a
    // phone that came back on a new identity is in them under the old one.
    // Asking the room to re-introduce itself settles all of it in one round
    // trip, and costs one message.
    postMessage({
      type: "host-reclaimed",
      pin: code,
      hostId: hostId.current,
    });
  };

  const generateGame = async (
    rounds: number,
    questions: number,
    formats?: QuestionType[],
  ) => {
    setState((prev) => ({
      ...prev,
      loading: true,
      error: null,
      contentWarning: null,
      totalRounds: rounds,
      questionsPerRound: questions,
    }));

    try {
      // A properly shuffled draw of distinct categories, topped up with repeats
      // only if the host asked for more rounds than there are categories.
      const selectedCats = shuffle(CATEGORIES).slice(0, rounds);
      while (selectedCats.length < rounds) {
        selectedCats.push(
          CATEGORIES[Math.floor(Math.random() * CATEGORIES.length)],
        );
      }

      // A Christmas night has a Christmas round. The seasonal category is not
      // in CATEGORIES — an ordinary night should never draw it — so under the
      // Christmas theme it takes the last slot of the draw, unless it is
      // somehow there already. The last slot rather than the first because the
      // draw is shuffled anyway (and so are the rounds, below): which slot it
      // takes says nothing about when it is played.
      if (
        stateRef.current.theme === "christmas" &&
        rounds >= 1 &&
        !selectedCats.some((category) => category.id === CHRISTMAS_CATEGORY.id)
      ) {
        selectedCats[selectedCats.length - 1] = CHRISTMAS_CATEGORY;
      }

      // Typed answers stay out unless the host switched them on, whatever the
      // picker remembers from a night that had them.
      const allowed = formatsToGenerate(
        formats && formats.length > 0 ? formats : GENERATABLE_TYPES,
        stateRef.current.typedAnswersEnabled,
      );

      // Generate every round concurrently. Sequential calls made a 5-round game
      // wait for 5 round-trips before the host saw anything.
      const difficulty = stateRef.current.questionDifficulty;
      const results = await Promise.all(
        selectedCats.map((category) =>
          generateQuestions(category.name, questions, allowed, difficulty),
        ),
      );

      // Shuffled on the way in: the model writes a set in the order it thought
      // of it, and a room that plays two games off the same generator should
      // not meet the same question in the same seat twice.
      //
      // Placeholders never make it this far into a game. A round whose
      // generation failed is nothing *but* placeholders, so it is dropped
      // whole rather than played as "Option A, Option B" in front of a room.
      const generated = results.map((result, i) => ({
        roundNumber: i + 1,
        category: selectedCats[i],
        questions: result.usedFallback ? [] : result.questions,
      }));
      const newRoundsConfig: RoundConfig[] = randomizeRounds(
        playableRounds(generated),
      );

      const failed = results.filter((r) => r.usedFallback);
      if (newRoundsConfig.length === 0) {
        throw new Error(
          failed[0]?.error ??
            "Every generated question was unplayable, so there is no game to start.",
        );
      }

      const dropped = generated.reduce(
        (total, round, i) =>
          total +
          (results[i].usedFallback
            ? 0
            : round.questions.length - playableQuestions(round.questions).length),
        0,
      );
      const contentWarning =
        [
          failed.length > 0
            ? `${failed.length} of ${results.length} round(s) could not be generated and were left out. ${failed[0].error}`
            : null,
          dropped > 0
            ? `${dropped} generated question(s) had placeholder answers or no options and were left out.`
            : null,
        ]
          .filter(Boolean)
          .join(" ") || null;

      setState((prev) => ({
        ...prev,
        loading: false,
        roundsConfig: newRoundsConfig,
        // A round that failed is gone, so the game is the rounds that are left.
        totalRounds: newRoundsConfig.length,
        contentWarning,
        // A new set is a new review: nothing pinned, no draft it belongs to.
        lockedQuestionIds: [],
        reviewDraftId: null,
        reviewDraftImported: false,
        phase: GamePhase.REVIEW,
      }));
    } catch (error: any) {
      console.error("Error generating game:", error);
      setState((prev) => ({
        ...prev,
        loading: false,
        error: `Failed to generate game content: ${error?.message || "unknown error"}`,
      }));
    }
  };

  const initImport = (rounds: number, questions: number) => {
    setState((prev) => ({
      ...prev,
      isHost: true,
      error: null,
      // The sliders the host has just set are the shape of the game whichever
      // way the questions arrive, so they travel into the importer rather than
      // being discarded at its door.
      totalRounds: rounds,
      questionsPerRound: questions,
      importPreview: null,
      phase: GamePhase.IMPORT,
    }));
  };

  const goBackToConfig = () => {
    setState((prev) => ({
      ...prev,
      error: null,
      importPreview: null,
      phase: GamePhase.HOST_CONFIG,
    }));
  };

  const cancelImport = () => {
    setState((prev) => ({
      ...prev,
      error: null,
      importPreview: null,
      phase: GamePhase.IMPORT,
    }));
  };

  /**
   * The premade bank, loaded.
   *
   * The sliders travel with it for the same reason they travel into the file
   * importer: a bank of several hundred questions across thirty categories is
   * a library, and a host who asked for three rounds of five meant three
   * rounds of five.
   *
   * A failure lands on the importer rather than nowhere. The bank lives on
   * somebody else's Google Sheet, so a venue's Wi-Fi is enough to take it
   * away, and the answer to that is the file picker, not a dead end.
   */
  const loadQuestionBank = async (rounds: number, questions: number) => {
    setState((prev) => ({
      ...prev,
      isHost: true,
      error: null,
      totalRounds: rounds,
      questionsPerRound: questions,
      importPreview: null,
    }));

    try {
      const csvData = await fetchDefaultQuestionBank();
      importGame(csvData);
    } catch (error: any) {
      setState((prev) => ({
        ...prev,
        loading: false,
        error: error?.message || "Could not load the question bank.",
        phase: GamePhase.IMPORT,
      }));
    }
  };

  /**
   * Read a file and show the host what is in it.
   *
   * This deliberately stops short of building a game. A question file is
   * usually a library — twenty categories, fifty questions each — and turning
   * all of it into rounds is how a three-round night became however many
   * categories the spreadsheet happened to contain. What it produces is the
   * menu; `applyImportSelection` orders from it.
   */
  const importGame = (csvData: string) => {
    try {
      const { contents: parsed, skipped } = parseImportDataWithReport(csvData);
      const everything: CategoryContent[] = Object.values(parsed).filter(
        (content) => content.questions.length > 0,
      );

      if (everything.length === 0) {
        throw new Error("No valid questions could be parsed from the data.");
      }

      // Typed rows are left out while typed answers are off — the bank has
      // some, and so does any file written before the switch existed.
      const typedOff = !stateRef.current.typedAnswersEnabled;
      const { contents: categoryContents, dropped: typedDropped } = typedOff
        ? withoutTypedAnswers(everything)
        : { contents: everything, dropped: 0 };

      if (categoryContents.length === 0) {
        throw new Error(
          `Every question in the data is a typed answer, and typed answers are switched off. Switch them on at game setup to play this file.`,
        );
      }

      const typedNote =
        typedDropped > 0
          ? `${typedDropped} typed-answer question(s) were left out because typed answers are switched off (the switch is at game setup).`
          : null;

      setState((prev) => ({
        ...prev,
        loading: false,
        error: null,
        // Carried through to the review screen, so the host knows how much of
        // the file was eliminated as unplayable.
        contentWarning:
          [describeSkipped(skipped), typedNote].filter(Boolean).join(" ") || null,
        importPreview: categoryContents,
        phase: GamePhase.IMPORT_SELECT,
      }));
    } catch (error: any) {
      setState((prev) => ({
        ...prev,
        loading: false,
        error: error?.message || "Failed to import questions.",
      }));
    }
  };

  /**
   * Go back and re-cut the file.
   *
   * The whole parsed import is still held, so a host who gets to the review
   * screen and decides they want different categories does not have to find
   * the file again — which, mid-setup with a room filling up, is the
   * difference between changing your mind and living with it.
   */
  const reopenImportSelection = () => {
    setState((prev) =>
      prev.importPreview && prev.importPreview.length > 0
        ? { ...prev, error: null, phase: GamePhase.IMPORT_SELECT }
        : prev,
    );
  };

  const applyImportSelection = ({
    categoryIds,
    rounds,
    questionsPerRound,
  }: {
    categoryIds: string[];
    rounds: number;
    questionsPerRound: number;
  }) => {
    setState((prev) => {
      const contents = prev.importPreview ?? [];
      const roundsConfig = buildRoundsFromContent(contents, {
        categoryIds,
        maxCategories: rounds,
        maxQuestions: questionsPerRound,
      });

      if (roundsConfig.length === 0) {
        return {
          ...prev,
          error: "Keep at least one category with at least one question.",
        };
      }

      // A category can be short of the ceiling the host set, so what the lobby
      // advertises is the longest round rather than the number they asked for.
      return {
        ...prev,
        error: null,
        roundsConfig,
        totalRounds: roundsConfig.length,
        questionsPerRound: longestRound(roundsConfig),
        importPreview: contents,
        lockedQuestionIds: [],
        reviewDraftId: null,
        reviewDraftImported: false,
        phase: GamePhase.REVIEW,
      };
    });
  };

  const confirmGame = async () => {
    // A PIN nobody else is hosting — in this browser or, once Firebase is
    // configured, in any room live anywhere. Two rooms answering to the same
    // code is what made joining land in a phantom lobby.
    const pin = await allocatePin();

    // Start carrying the room before the lobby renders its QR code, so a
    // phone that scans it immediately finds a host already listening.
    //
    // This never throws and never hangs for long: a build configured for
    // multiplayer that cannot reach Firebase — sign-in disabled in the
    // console, a venue's Wi-Fi captive portal — still opens the room locally,
    // because the alternative is a host stuck on the review screen with a
    // dead button and a room waiting on them.
    const attached = await attachRoomChannel(pin, true);
    const roomWarning = !canReachOtherDevices() || attached
      ? null
      : roomFailureReason() === "denied"
        ? "The room database is refusing every device, so phones cannot join this game. Its security rules have never been published — run `npm run rules:deploy` (see MULTIPLAYER.md). The host screen and the broadcast display still work."
        : "Could not reach the multiplayer server, so phones cannot join this game. The host screen and the broadcast display still work.";

    // Claim the PIN now rather than on the first heartbeat: until the room is
    // registered another host could allocate the same code, and a snapshot
    // published into an unclaimed room is a room with no owner.
    const gameName = stateRef.current.gameName.trim() || DEFAULT_GAME_NAME;
    await registerRoom(pin, hostId.current, gameName, true);

    // What it will take to get this game back. The room only accepts a secret
    // from the room's own host, which is why this waits on the claim above
    // rather than racing it.
    const password = stateRef.current.hostPassword.trim() || suggestHostPassword();
    hostProofRef.current = hostProof(pin, password);
    void publishHostSecret(pin, hostProofRef.current).then((result) => {
      // The host owns this room, so a refusal can only be rules that do not
      // know about host passwords yet. Nothing else here would ever say so.
      if (result !== "denied") return;
      setState((prev) =>
        prev.gamePin === pin && !prev.roomWarning
          ? { ...prev, roomWarning: RULES_OUTDATED_WARNING }
          : prev,
      );
    });

    setState((prev) => {
      // The host is always seated as a player so they can run the whole game
      // against themselves before a room is in front of them.
      const hostPlayer: Player = {
        id: `host-${Date.now()}`,
        name: "Host",
        avatar: AVATARS[0],
        avatarColor: AVATAR_COLORS[0],
        score: 0,
        roundScore: 0,
        isBot: false,
        isHost: true,
        streak: 0,
      };

      const alreadySeated = prev.players.some((p) => p.isHost);

      // The set is approved, so the safety copy of the review has done its
      // job. Left behind, it would offer to "resume" a game that is already
      // being played. (A saved draft stays: that one the host asked for.)
      clearAutosave();

      return {
        ...prev,
        gamePin: pin,
        gameName,
        hostPassword: password,
        roomWarning,
        players: alreadySeated ? prev.players : [...prev.players, hostPlayer],
        currentPlayerId: alreadySeated ? prev.currentPlayerId : hostPlayer.id,
        phase: GamePhase.LOBBY,
      };
    });
  };

  const setGameName = (name: string) => {
    setState((prev) => {
      if (prev.gamePin) {
        registerRoom(
          prev.gamePin,
          hostId.current,
          name,
          prev.phase === GamePhase.LOBBY,
        );
      }
      return { ...prev, gameName: name };
    });
  };

  /**
   * Take the host in or out of the answer count.
   *
   * Mid-round this has to reach the lanes as well: a matchup that was waiting
   * on the host has to stop waiting, and a lane with nobody left in it is
   * retired rather than holding the room's screen up for the rest of the
   * round. It takes effect from the next round if the host toggles back.
   */
  const toggleHostAnswering = () =>
    setState((prev) => {
      const next = syncLaneRosters({
        ...prev,
        hostAnsweringEnabled: !prev.hostAnsweringEnabled,
      });
      return roundIsComplete(next) ? finishRound(next) : next;
    });

  const setBroadcastText = (text: { title?: string; subtitle?: string }) =>
    setState((prev) => {
      const title =
        text.title === undefined
          ? prev.broadcastTitle
          : text.title.slice(0, MAX_BROADCAST_TITLE_LENGTH) || DEFAULT_BROADCAST_TITLE;
      const subtitle =
        text.subtitle === undefined
          ? prev.broadcastSubtitle
          : text.subtitle.slice(0, MAX_BROADCAST_SUBTITLE_LENGTH) ||
            DEFAULT_BROADCAST_SUBTITLE;
      saveBroadcastTextPreference({ title, subtitle });
      return { ...prev, broadcastTitle: title, broadcastSubtitle: subtitle };
    });

  const setBotsEnabled = (enabled: boolean) =>
    setState((prev) => {
      const next = applyBotsSetting(prev, enabled);
      if (next !== prev) saveBotsPreference(enabled);
      return next;
    });

  const setTheme = (theme: Theme) => {
    setState((prev) => (prev.theme === theme ? prev : { ...prev, theme }));
  };

  const setTypedAnswersEnabled = (enabled: boolean) => {
    saveTypedAnswersPreference(enabled);
    setState((prev) => ({ ...prev, typedAnswersEnabled: enabled }));
  };

  const setQuestionDifficulty = (level: QuestionDifficulty) => {
    saveDifficultyPreference(level);
    setState((prev) => ({ ...prev, questionDifficulty: level }));
  };

  const setLosersBracket = (enabled: boolean) =>
    setState((prev) =>
      prev.bracket.length > 0 && prev.phase !== GamePhase.LOBBY
        ? prev
        : { ...prev, losersBracket: enabled },
    );

  const setRoundRobin = (enabled: boolean) =>
    setState((prev) =>
      prev.bracket.length > 0 && prev.phase !== GamePhase.LOBBY
        ? prev
        : { ...prev, roundRobin: enabled },
    );

  const setFreeForAll = (enabled: boolean) =>
    setState((prev) =>
      prev.bracket.length > 0 && prev.phase !== GamePhase.LOBBY
        ? prev
        : { ...prev, freeForAll: enabled },
    );

  const setMatchPlay = (enabled: boolean) =>
    setState((prev) =>
      prev.bracket.length > 0 && prev.phase !== GamePhase.LOBBY
        ? prev
        : { ...prev, matchPlay: enabled },
    );

  const markPlayerInactive = (playerId: string, inactive: boolean): string | null => {
    const player = stateRef.current.players.find((p) => p.id === playerId);
    if (!player) return "That player has left the game.";
    if (player.isBot) return "Bots are never away — they always answer.";
    setState((prev) => {
      const next = setPlayerInactive(prev, playerId, inactive);
      // Marking the last holdout away can be what finishes the round.
      return roundIsComplete(next) ? finishRound(next) : next;
    });
    return null;
  };

  const setQualifyingRounds = (rounds: number) =>
    setState((prev) =>
      prev.bracket.length > 0 && prev.phase !== GamePhase.LOBBY
        ? prev
        : {
            ...prev,
            qualifyingRounds: Math.max(
              0,
              Math.min(MAX_QUALIFYING_ROUNDS, Math.round(rounds)),
            ),
          },
    );

  const updateConfig = (rounds: number, questions: number) => {
    setState((prev) => ({
      ...prev,
      totalRounds: rounds,
      questionsPerRound: questions,
    }));
  };

  /**
   * Ask whoever hosts `pin` for a seat.
   *
   * `playerId` is set when this device already held one, so a phone coming
   * back from a lock screen rejoins as itself rather than as a stranger with
   * no score. `silent` keeps such an attempt off the join screen: if the room
   * has moved on, the player should get the ordinary join form, not an error
   * about a game nobody told them they had left.
   */
  const attemptJoin = async (params: {
    name: string;
    avatar: string;
    avatarColor?: string;
    avatarAccessory?: string;
    pin: string;
    /** The rejoin code this player chose, four digits, typed on the join form. */
    rejoinCode?: string;
    playerId?: string;
    silent?: boolean;
  }): Promise<void> => {
    const code = params.pin.trim();
    if (!code) {
      setState((prev) => ({ ...prev, joinError: "Enter the game's PIN." }));
      return;
    }

    const rejoinCode = params.rejoinCode?.trim() ?? "";
    if (rejoinCode && rejoinCode.length !== PLAYER_CODE_LENGTH) {
      setState((prev) => ({
        ...prev,
        joinError: `A rejoin code is ${PLAYER_CODE_LENGTH} digits.`,
      }));
      return;
    }

    // Hashed on this device, so the code itself never goes anywhere. It is
    // both halves of the handshake at once: what the host files against a new
    // seat, and what unlocks that seat later.
    const rejoinProof = rejoinCode ? playerProof(code, rejoinCode) : undefined;

    const clientId = `client-${Math.random().toString(36).slice(2)}`;
    const playerId =
      params.playerId ??
      `player-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const nonce = `q-${Math.random().toString(36).slice(2)}`;

    setState((prev) => ({ ...prev, joining: !params.silent, joinError: null }));

    // The question has to go out on the same channel the host is listening
    // to, so this room is carried before anything is asked of it.
    // A player gets the long wait: see PLAYER_ATTACH_TIMEOUT_MS.
    const attached = await attachRoomChannel(
      code,
      false,
      PLAYER_ATTACH_TIMEOUT_MS,
    );

    const remote = canReachOtherDevices();

    // A silent rejoin can lose a race with the player simply joining by hand
    // while it was waiting. When that happens it must not tidy up after the
    // winner: the seat it would clear and the channel it would detach now
    // belong to a player who is already in the game.
    const overtaken = () => Boolean(params.silent && stateRef.current.clientPin);

    const giveUp = (joinError: string | null, keepConnecting = false) => {
      if (overtaken()) return;
      // A connection that is merely slow is left to finish, so tapping JOIN
      // again picks it up where it is instead of starting over from nothing.
      if (!keepConnecting) void detachRoomChannel();
      setState((prev) => ({ ...prev, joining: false, joinError }));
    };

    // A phone with no working connection and a PIN nobody is hosting fail the
    // same way from the inside, and they are not the same problem.
    if (remote && (!attached || !(await roomChannelReady()))) {
      const denied = roomFailureReason() === "denied";
      giveUp(
        params.silent
          ? null
          : denied
            ? "The game server is refusing every device, because this game's database rules have not been published yet. Nothing is wrong with this phone or the PIN — the host has to publish them."
            : "Could not reach the game server yet — the connection here is slow or down. Tap JOIN again: it carries on from where it got to.",
        !denied && !params.silent,
      );
      return;
    }

    let settled = false;
    let seatTimerArmed = false;
    const finish = (update: Partial<GameState>) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      unsubscribe();
      setState((prev) => ({ ...prev, joining: false, ...update }));
    };

    const unsubscribe = subscribeToMessages((message) => {
      // The host that owns this PIN answers the query; anyone else stays quiet.
      if (message.type === "room-offer" && message.nonce === nonce) {
        // A returning player is admitted whatever the phase, so a closed lobby
        // is only a dead end for someone who never had a seat — and someone
        // holding a rejoin code may well have one, which only the host can
        // say. Their request goes through rather than being turned back here.
        if (!message.open && !params.playerId && !rejoinProof) {
          finish({
            joinError: `"${message.gameName}" is over, so it is not taking new players. Ask the host to open a new game.`,
          });
          return;
        }
        // The room exists and its host is listening. From here a slow answer
        // is a slow link, and gets the longer wait with a message that says so.
        if (remote && !seatTimerArmed) {
          seatTimerArmed = true;
          window.clearTimeout(timeout);
          timeout = window.setTimeout(() => {
            if (overtaken()) return;
            finish({
              joinError: params.silent
                ? null
                : `Found "${message.gameName}", but the host's answer is taking too long over this connection. Tap JOIN again.`,
            });
          }, REMOTE_SEAT_TIMEOUT_MS);
        }
        postMessage({
          type: "player-join",
          pin: code,
          clientId,
          playerId,
          name: params.name,
          avatar: params.avatar,
          avatarColor: params.avatarColor,
          avatarAccessory: params.avatarAccessory,
          rejoinProof,
          rejoinCode: rejoinCode || undefined,
        });
        return;
      }

      if (message.type === "player-join-result" && message.clientId === clientId) {
        if (!message.accepted) {
          if (overtaken()) return;
          // Whatever seat this device thought it held is not a seat any more.
          clearSeat();
          finish({
            joinError: params.silent
              ? null
              : (message.reason ?? "The host turned the join down."),
          });
          return;
        }

        // The host decides which seat this is. A player who came back with
        // their code is put into the one they already had — with their score
        // and their place in the bracket — so the id to play under is the
        // host's answer, not the one this device generated on the way in.
        const seatId = message.playerId ?? playerId;

        // Remembered so a reload lands back in this seat rather than opening
        // a second one beside it.
        void deviceIdentity().then((uid) =>
          saveSeat({
            pin: message.pin,
            playerId: seatId,
            name: params.name,
            avatar: params.avatar,
            avatarColor: params.avatarColor,
            avatarAccessory: params.avatarAccessory,
            uid: uid ?? undefined,
            proof: rejoinProof,
            code: rejoinCode || undefined,
          }),
        );
        // And named in the address, so that reload comes back through the
        // seat rather than the start screen.
        pinSeatToUrl(message.pin);

        finish({
          clientPin: message.pin,
          clientPlayerId: seatId,
          currentPlayerId: seatId,
          gamePin: message.pin,
          gameName: message.gameName,
          isHost: false,
          phase: GamePhase.LOBBY,
        });
      }
    });

    // Nobody hosting this PIN means there is no room to join. Saying so beats
    // opening an empty one that looks like the host's game but is not.
    let timeout = window.setTimeout(
      () => {
        if (overtaken()) return;
        // Over the network, silence is as likely a slow link as a closed room,
        // and throwing the seat away would leave the join form empty for a
        // player whose seat is still there. Kept, it comes back filled in.
        if (params.silent && !remote) clearSeat();
        finish({
          joinError: params.silent
            ? null
            : remote
              ? `No game is running with PIN ${code}. Check the code on the big screen.`
              : `No game is running with PIN ${code}. Check the code on the big screen — and note that joining only works in the same browser on the host's machine until this build has a server.`,
        });
        if (params.silent) void detachRoomChannel();
      },
      remote ? REMOTE_JOIN_TIMEOUT_MS : JOIN_TIMEOUT_MS,
    );

    postMessage({ type: "room-query", pin: code, nonce });
  };

  const joinGame = (
    name: string,
    avatar: string,
    avatarColor?: string,
    avatarAccessory?: string,
    pin?: string,
    rejoinCode?: string,
  ) => {
    void attemptJoin({
      name,
      avatar,
      avatarColor,
      avatarAccessory,
      pin: pin ?? "",
      rejoinCode,
    });
  };

  /**
   * Get the connection going while the player is still filling in the join
   * form, so the JOIN tap finds it already open rather than paying for the SDK
   * download, the sign-in and the connection all at once.
   */
  useEffect(() => {
    if (state.phase === GamePhase.JOIN && !state.isHost) warmUpRoomChannel();
  }, [state.phase, state.isHost]);

  /**
   * A device that already holds a seat in the room its link names takes that
   * seat back on load. This is what a phone does after its screen locks and
   * the browser reloads the page underneath it.
   */
  useEffect(() => {
    const pin = stateRef.current.initialPin;
    if (!pin) return;

    void (async () => {
      // The seat has to match the identity this browser signs in as now: the
      // host binds seats to devices, so one claimed under an identity that has
      // since been cleared would be refused rather than restored.
      const seat = readSeat(pin, await deviceIdentity());
      if (!seat) return;

      await attemptJoin({
        name: seat.name,
        avatar: seat.avatar,
        avatarColor: seat.avatarColor,
        avatarAccessory: seat.avatarAccessory,
        pin,
        // Sent even here: a browser that has been cleared signs in as somebody
        // new, and the code is then the only thing that still says this seat
        // is theirs.
        rejoinCode: seat.code,
        playerId: seat.playerId,
        silent: true,
      });
    })();
    // Mount only: rejoining is something that happens as the page comes up.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * Answer a host that has just taken this room back.
   *
   * A player tab keeps playing straight through a host swap — it renders
   * whatever snapshot arrives under its PIN — but the *host* has to be told
   * again which device holds this seat, or every answer this phone sends will
   * be dropped as coming from somebody who cannot prove the seat is theirs.
   * The ordinary join request is what says so, and the host treats it as the
   * returning player it is.
   */
  useEffect(() => {
    const pin = state.clientPin;
    const playerId = state.clientPlayerId;
    if (!pin || !playerId) return;

    return subscribeToMessages((message) => {
      if (message.type !== "host-reclaimed" || message.pin !== pin) return;

      const seat = readSeat(pin);
      postMessage({
        type: "player-join",
        pin,
        // Nobody is waiting on the result: this is a re-introduction, not a
        // join, and the tab is already in the game.
        clientId: `rebind-${Math.random().toString(36).slice(2)}`,
        playerId,
        // Empty is safe — the host keeps what it already has for a player it
        // recognises — and is what a phone with no storage has to offer.
        name: seat?.name ?? "",
        avatar: seat?.avatar ?? "",
        avatarColor: seat?.avatarColor,
        avatarAccessory: seat?.avatarAccessory,
        rejoinProof: seat?.proof,
        rejoinCode: seat?.code,
      });
    });
  }, [state.clientPin, state.clientPlayerId]);

  const clearJoinError = () =>
    setState((prev) => ({ ...prev, joinError: null }));

  /**
   * The host already has a seat from the moment the lobby opens, so this
   * renames it rather than handing them a second one.
   */
  const hostJoinAsPlayer = (name: string, avatar: string) => {
    setState((prev) => {
      const existing = prev.players.find((p) => p.isHost);
      if (existing) {
        return {
          ...prev,
          players: prev.players.map((p) =>
            p.isHost
              ? { ...p, name: name || p.name, avatar: avatar || p.avatar }
              : p,
          ),
          currentPlayerId: prev.currentPlayerId ?? existing.id,
        };
      }

      const hostPlayer: Player = {
        id: `host-${Date.now()}`,
        name: name || "Host",
        avatar: avatar || AVATARS[0],
        avatarColor: AVATAR_COLORS[0],
        score: 0,
        roundScore: 0,
        isBot: false,
        isHost: true,
        streak: 0,
      };

      return {
        ...prev,
        players: [...prev.players, hostPlayer],
        currentPlayerId: hostPlayer.id,
      };
    });
  };

  const addBot = () => {
    setState((prev) => {
      // Checked here as well as on the button: the lobby's own timer may
      // already be counting down when the host switches bots off.
      if (!prev.botsEnabled || prev.phase !== GamePhase.LOBBY) return prev;
      const currentBotCount = prev.players.filter((p) => p.isBot).length;
      if (currentBotCount >= BOT_NAMES.length) return prev;

      const botIndex = currentBotCount % BOT_NAMES.length;
      const newBot: Player = {
        id: `bot-${Date.now()}-${Math.random()}`,
        name: BOT_NAMES[botIndex],
        avatar: AVATARS[Math.floor(Math.random() * AVATARS.length)],
        score: 0,
        roundScore: 0,
        isBot: true,
        streak: 0,
      };

      return {
        ...prev,
        players: [...prev.players, newBot],
      };
    });
  };

  const startGame = () => {
    setState((prev) => {
      if (!prev.roundsConfig[0]) return prev;

      const players = prev.players.map((p) => ({
        ...p,
        roundScore: 0,
        redemptionScore: 0,
        eliminated: false,
        losersBracket: false,
        wildcardUsed: false,
        benched: false,
        entering: false,
        // Everybody starts the night present, whatever the last one decided.
        inactive: false,
        missedInRow: 0,
        lastAnswerCorrect: undefined,
      }));

      return {
        ...prev,
        players,
        currentRound: 1,
        // The draw for round one is made before a single question is asked, so
        // the broadcast can show the room who they are up against. One player
        // on their own is not a tournament: they play the rounds as configured
        // and nobody is eliminated.
        bracket:
          players.length >= 2
            ? [buildFirstRound(players, openingOptions(prev))]
            : [],
        championId: null,
        categoryPoll: null,
        lanes: [],
        broadcastQuestionIndex: 0,
        broadcastRevealing: false,
        broadcastRevealSecondsLeft: REVEAL_DURATION,
        broadcastAnswerShown: false,
        wheelSpinning: false,
        categoryRevealed: false,
        phase: GamePhase.CATEGORY_SELECT,
      };
    });
  };

  /** The host started the wheel; the broadcast switches to a suspense screen. */
  const beginWheelSpin = () => {
    setState((prev) => ({
      ...prev,
      wheelSpinning: true,
      categoryRevealed: false,
    }));
  };

  /**
   * The wheel has landed, and *this* is where the round's category is decided.
   *
   * The wheel draws the categories still to be played — `roundsConfig` from
   * this round's slot onwards — so `landedIndex` is a position in that
   * remainder. Committing it is a swap: the landed category is moved into this
   * round's slot, and the one that was sitting there goes back into the
   * remainder to be spun for again later.
   *
   * Everything downstream already reads the round's category and questions out
   * of `roundsConfig[currentRound - 1]`, so moving it here is what makes the
   * pointer the thing that chooses. It used to be the other way round: the
   * category was fixed when the game was generated and the spin was animated
   * to agree with it.
   */
  const revealCategory = (landedIndex: number, categoryId?: string) => {
    setState((prev) => {
      const from = Math.max(0, prev.currentRound - 1);
      const remaining = prev.roundsConfig.length - from;
      if (remaining <= 0) {
        return { ...prev, wheelSpinning: false, categoryRevealed: true };
      }

      // A respin lands on a wheel drawn in the order the remainder had before
      // the first landing swapped it, so the index can point at the wrong
      // round by now. The id cannot.
      const byId = categoryId
        ? prev.roundsConfig.findIndex(
            (round, index) => index >= from && round.category.id === categoryId,
          )
        : -1;
      const picked =
        byId >= 0 ? byId : from + Math.min(Math.max(landedIndex, 0), remaining - 1);
      const roundsConfig = [...prev.roundsConfig];
      [roundsConfig[from], roundsConfig[picked]] = [
        roundsConfig[picked],
        roundsConfig[from],
      ];

      return {
        ...prev,
        // Renumbered so a round's label keeps matching the round it is, which
        // is also what every edit on the review screen names it by.
        roundsConfig: renumberRounds(roundsConfig),
        selectedCategory: roundsConfig[from].category.id,
        wheelSpinning: false,
        categoryRevealed: true,
      };
    });
  };

  /**
   * Start the round on the category the wheel landed on.
   *
   * This is the last moment the field is together: it deals a lane to every
   * matchup and then stops coordinating them. From here each pairing is on its
   * own clock, and the only thing they share is the list of questions.
   */
  const startRound = () => {
    setState((prev) => {
      const roundConfig = prev.roundsConfig[prev.currentRound - 1];
      if (!roundConfig) {
        console.error("No config for round", prev.currentRound);
        return prev;
      }

      const started: GameState = {
        ...prev,
        loading: false,
        // The last line of defence: a game resumed from a save written before
        // placeholders were filtered out still never deals one.
        questionsQueue: playableQuestions(roundConfig.questions),
        selectedCategory: roundConfig.category.id,
        wheelSpinning: false,
        categoryRevealed: true,
        phase: GamePhase.PLAYING,
        broadcastQuestionIndex: 0,
        broadcastRevealing: false,
        broadcastRevealSecondsLeft: REVEAL_DURATION,
        broadcastAnswerShown: false,
      };

      return { ...started, lanes: buildRoundLanes(started) };
    });
  };

  const submitAnswer = (answer: Answer) => {
    const current = stateRef.current;
    const playerId = current.currentPlayerId;
    if (!playerId) return;

    // A guest tab holds no game state — the host owns the scoring, so the
    // answer goes to them and comes back in the next snapshot.
    if (current.clientPin) {
      postMessage({
        type: "player-answer",
        pin: current.clientPin,
        playerId,
        answer,
      });
      return;
    }

    recordAnswer(playerId, answer);
  };

  /**
   * Take the next question now.
   *
   * The reveal countdown is a ceiling, not a wait: a player who has read the
   * answer gets on with it, and every second they save is a second of time
   * bonus on the question after this one.
   */
  const advanceMyQuestion = () => {
    const current = stateRef.current;
    const playerId = current.currentPlayerId;
    if (!playerId) return;

    if (current.clientPin) {
      postMessage({ type: "player-advance", pin: current.clientPin, playerId });
      return;
    }

    setState((prev) => {
      const next = advancePlayerNow(prev, playerId);
      return roundIsComplete(next) ? finishRound(next) : next;
    });
  };

  const setCategoryLike = (categoryId: string, liked: boolean) => {
    const current = stateRef.current;
    const playerId = current.currentPlayerId;
    if (!playerId) return;

    if (current.clientPin) {
      postMessage({
        type: "category-like",
        pin: current.clientPin,
        playerId,
        categoryId,
        liked,
      });
      return;
    }

    setState((prev) => applyCategoryLike(prev, playerId, categoryId, liked));
  };

  const voteForCategory = (pollId: string, categoryId: string) => {
    const current = stateRef.current;
    const playerId = current.currentPlayerId;
    if (!playerId) return;

    if (current.clientPin) {
      postMessage({
        type: "category-vote",
        pin: current.clientPin,
        playerId,
        pollId,
        categoryId,
      });
      return;
    }

    setState((prev) => applyCategoryVote(prev, playerId, pollId, categoryId));
  };

  /**
   * Put a different set of options up.
   *
   * The votes already cast are cleared from the ballot, because they were cast
   * on options that are no longer there. They stay in the host's data — they
   * were real answers to a real question.
   */
  const redrawCategoryPoll = () =>
    setState((prev) =>
      prev.categoryPoll
        ? {
            ...prev,
            categoryPoll:
              buildCategoryPoll(prev, prev.categoryPoll.roundNumber) ??
              prev.categoryPoll,
          }
        : prev,
    );

  /* ---------------------------------------------------------------- *
   * Host controls
   *
   * Each one names the table it acts on, and reaches every seat at it. A host
   * stepping in for one table must not stop the three beside it, which is
   * exactly what a single global clock control used to do.
   * ---------------------------------------------------------------- */

  /** Stop a table's clocks and put each player's answer in front of them. */
  const revealLaneNow = (laneId: string) =>
    setState((prev) => {
      const next = closeLaneQuestion(prev, laneId, "host");
      return roundIsComplete(next) ? finishRound(next) : next;
    });

  const revealAllLanesNow = () =>
    setState((prev) => {
      const next = prev.lanes.reduce(
        (state, lane) => closeLaneQuestion(state, lane.id, "host"),
        prev,
      );
      return roundIsComplete(next) ? finishRound(next) : next;
    });

  const toggleLanePaused = (laneId: string) =>
    setState((prev) => {
      const lane = prev.lanes.find((candidate) => candidate.id === laneId);
      if (!lane) return prev;
      // One button for the table, so it follows whether anything at it is
      // still running rather than each seat's own flag.
      const running = lane.seats.some(
        (seat) => seat.status === LaneStatus.ANSWERING && !seat.timerPaused,
      );
      return setLanePaused(prev, laneId, running);
    });

  const setAllLanesPaused = (paused: boolean) =>
    setState((prev) =>
      prev.lanes.reduce(
        (state, lane) => setLanePaused(state, lane.id, paused),
        prev,
      ),
    );

  const addLaneTime = (laneId: string, seconds: number) =>
    setState((prev) =>
      prev.phase === GamePhase.PLAYING
        ? addLaneSeconds(prev, laneId, seconds)
        : prev,
    );

  const addTimeToAllLanes = (seconds: number) =>
    setState((prev) =>
      prev.phase === GamePhase.PLAYING
        ? prev.lanes.reduce(
            (state, lane) => addLaneSeconds(state, lane.id, seconds),
            prev,
          )
        : prev,
    );

  /** Move the room's screen off the answer it is holding. */
  const advanceBroadcastNow = () =>
    setState((prev) => {
      if (prev.phase !== GamePhase.PLAYING || !prev.broadcastRevealing) {
        return prev;
      }
      const next = advanceBroadcast({ ...prev, broadcastRevealSecondsLeft: 0 });
      return roundIsComplete(next) ? finishRound(next) : next;
    });

  /** Put the room's answer up on the big screen, or take it down. */
  const setRoomAnswerShown = (shown: boolean) =>
    setState((prev) => setBroadcastAnswerShown(prev, shown));

  /**
   * End the round now, on the scores as they stand.
   *
   * Two things bring a host here. The field is through and only the projector
   * is still catching up, and cutting to the results costs nothing. Or a match
   * is still running and the night has to move anyway — a table that has gone
   * quiet, a player who has walked off, a room that is being asked to leave.
   *
   * Both are the same transition, because a round is *already* scored
   * continuously: every answer banks its points the moment it is given. So
   * whatever is on the scoreboard right now is what the matchups are settled
   * on, and stopping early takes nothing away from anyone except the questions
   * they had not reached.
   */
  const endRoundNow = () =>
    setState((prev) =>
      prev.phase === GamePhase.PLAYING
        ? finishRound(stopRoundInPlace(prev))
        : prev,
    );

  /**
   * End the game here and go to the final results.
   *
   * Mid-round, the round is settled first exactly as END ROUND NOW settles it
   * — every answer already banked counts, the win bonuses are paid — and no
   * next round is drawn. On the wheel or between rounds, the unplayed draw is
   * simply dropped. Then the places are called on what was played.
   */
  const endGameNow = () =>
    setState((prev) => {
      if (prev.phase === GamePhase.PLAYING) {
        return concludeGame(finishRound(stopRoundInPlace(prev), { drawNext: false }));
      }
      if (
        prev.phase === GamePhase.CATEGORY_SELECT ||
        prev.phase === GamePhase.ROUND_END
      ) {
        return concludeGame(prev);
      }
      return prev;
    });

  const toggleAutoAdvance = () =>
    setState((prev) => ({ ...prev, autoAdvance: !prev.autoAdvance }));

  const openBroadcast = () => {
    openBroadcastWindow();
  };

  const nextRound = () => {
    setState((prev) => {
      const gameIsOver =
        prev.championId !== null || prev.currentRound >= prev.totalRounds;

      // Rounds can run out before the bracket resolves; `concludeGame` picks
      // the champion from the standings then.
      if (gameIsOver) return concludeGame(prev);

      return {
        ...prev,
        currentRound: prev.currentRound + 1,
        phase: GamePhase.CATEGORY_SELECT,
        // The ballot belongs to the round that ran it. Its votes are already
        // banked in the host's data; the next round draws its own options.
        categoryPoll: null,
        questionsQueue: [],
        // Lanes belong to the round that dealt them; the next one draws its own.
        lanes: [],
        broadcastQuestionIndex: 0,
        broadcastRevealing: false,
        broadcastRevealSecondsLeft: REVEAL_DURATION,
        broadcastAnswerShown: false,
        selectedCategory: null,
        wheelSpinning: false,
        categoryRevealed: false,
        // Each round is scored on its own, so every matchup starts level.
        players: prev.players.map((p) => ({
          ...p,
          roundScore: 0,
          lastAnswerCorrect: undefined,
        })),
      };
    });
  };

  const restartGame = () => {
    const wasHosting = stateRef.current.isHost;

    clearSeat();
    // A player who left is done with that room; a reload should not walk
    // them back to its join form.
    if (!wasHosting) pinSeatToUrl(null);

    // Only the host tears the game down, and the check matters more than it
    // looks: a guest tab and the host window share this browser's storage, so
    // a player leaving used to reach for the host's own room, published
    // snapshot and — now that there is one — their saved game.
    if (wasHosting) {
      clearStoredSnapshot();
      // Ending a game is the one thing that closes the door behind it: the
      // room goes and so does the saved copy of it. A game nobody is playing
      // should not still be reclaimable, and tonight's answers should not
      // still be sitting on this machine or in the database.
      clearHostSession();
      hostProofRef.current = null;
      releaseRoom(hostId.current, stateRef.current.gamePin);
      // RESTART is deliberate, so the review's autosave goes with it — that
      // is what keeps the autosave a net for the reload nobody meant rather
      // than a copy of every set ever thrown away. Saved drafts stay.
      clearAutosave();
    }

    seatUids.current.clear();
    remoteBindings.current = new Map();
    setRemotes([]);
    resetInsightBaselines();
    void detachRoomChannel();
    setState((prev) => ({
      ...prev,
      phase: GamePhase.START,
      currentRound: 0,
      questionsQueue: [],
      usedCategories: [],
      selectedCategory: null,
      players: [],
      isHost: false,
      gamePin: null,
      gameName: "",
      clientPin: null,
      clientPlayerId: null,
      joining: false,
      joinError: null,
      resuming: false,
      resumeError: null,
      // A fresh suggestion for the next game rather than the last game's.
      hostPassword: suggestHostPassword(),
      // Code Red was for the game that just ended: the next one opens in
      // neon, the same as one started in a fresh window.
      theme: readThemePreference(),
      currentPlayerId: null,
      roomWarning: null,
      roundsConfig: [],
      importPreview: null,
      lockedQuestionIds: [],
      reviewDraftId: null,
      reviewDraftImported: false,
      bracket: [],
      championId: null,
      lanes: [],
      broadcastQuestionIndex: 0,
      broadcastRevealing: false,
      broadcastRevealSecondsLeft: REVEAL_DURATION,
      broadcastAnswerShown: false,
      wheelSpinning: false,
      categoryRevealed: false,
      categoryLikes: [],
      categoryPoll: null,
      loading: false,
      error: null,
      contentWarning: null,
    }));
  };

  // Replay the same questions with fresh scores, so "play again" does not force
  // the host to burn another round of generation in front of a waiting room.
  const playAgain = () => {
    resetInsightBaselines();
    setState((prev) => ({
      ...prev,
      phase: GamePhase.LOBBY,
      currentRound: 0,
      questionsQueue: [],
      usedCategories: [],
      selectedCategory: null,
      bracket: [],
      championId: null,
      lanes: [],
      broadcastQuestionIndex: 0,
      broadcastRevealing: false,
      broadcastRevealSecondsLeft: REVEAL_DURATION,
      broadcastAnswerShown: false,
      wheelSpinning: false,
      categoryRevealed: false,
      // A replay collects its own likes rather than inheriting the last
      // game's, which are already banked.
      categoryLikes: [],
      categoryPoll: null,
      players: prev.players.map((p) => ({
        ...p,
        score: 0,
        roundScore: 0,
        redemptionScore: 0,
        streak: 0,
        eliminated: false,
        losersBracket: false,
        wildcardUsed: false,
        // Everybody who was in the room by the end is in from the start.
        benched: false,
        entering: false,
        inactive: false,
        missedInRow: 0,
        lastAnswerCorrect: undefined,
      })),
    }));
  };

  /**
   * Deal somebody in from the desk. The decision is `admit`'s; this is the
   * seam the host's buttons, the remote and the tests all come through.
   */
  const admitPlayer = (playerId: string): string | null => {
    const { reason } = admit(stateRef.current, playerId);
    if (!reason) setState((prev) => admit(prev, playerId).state);
    return reason;
  };

  const admitLatecomers = () => {
    setState(admitAll);
  };

  /**
   * Turn a latecomer away before they were ever in the game. Their seat goes,
   * and so does the device binding for it, so a stale message from that phone
   * cannot speak for a seat that is no longer there.
   */
  const turnAwayPlayer = (playerId: string): string | null => {
    const { reason } = turnAway(stateRef.current, playerId);
    if (!reason) {
      seatUids.current.delete(playerId);
      setState((prev) => turnAway(prev, playerId).state);
    }
    return reason;
  };

  /* ---------------------------------------------------------------- *
   * The review screen's editing tools
   *
   * Everything a host can do to a set between GENERATE & REVIEW (or an
   * import) and APPROVE & OPEN LOBBY. Rounds are named by their number rather
   * than by their category, here and everywhere below: a game with more
   * rounds than categories plays one twice, and an id lookup would edit
   * whichever copy came first however many times the host clicked — on a
   * round they were not looking at.
   *
   * The edits that wait on Claude take seconds, and the screen stays live
   * while they do: the host can reorder another round, drop one, or start a
   * second regeneration. So such an edit does not hold on to a round number
   * across the wait. It notes the round's `reviewId` when it starts, and
   * applies to whichever round still carries that id when the answer comes
   * back — or to nothing, if that round has been dropped meanwhile. A
   * question is found again the same way, by its id rather than its slot.
   * ---------------------------------------------------------------- */

  /**
   * The stable handle of the round with this number, stamping one on it first
   * if it has none (a set restored from a save made before handles existed).
   */
  const reviewIdFor = (roundNumber: number): string | null => {
    const round = stateRef.current.roundsConfig.find((rc) => rc.roundNumber === roundNumber);
    if (!round) return null;
    if (round.reviewId) return round.reviewId;
    const reviewId = uniqueId("round");
    setState((prev) => ({
      ...prev,
      roundsConfig: prev.roundsConfig.map((rc) =>
        rc.roundNumber === roundNumber && !rc.reviewId ? { ...rc, reviewId } : rc,
      ),
    }));
    return reviewId;
  };

  // Every round on the review screen carries its handle from the moment the
  // screen opens, so the panels can be keyed by it and nothing an async edit
  // does has to stamp one mid-flight.
  useEffect(() => {
    if (state.phase !== GamePhase.REVIEW) return;
    if (state.roundsConfig.every((round) => round.reviewId)) return;
    setState((prev) => ({ ...prev, roundsConfig: withReviewIds(prev.roundsConfig) }));
  }, [state.phase, state.roundsConfig]);

  /**
   * A round's questions replaced, with the totals kept honest: the lobby
   * advertises the longest round, and the game is however many rounds are
   * left. Every review edit that changes a round's questions goes through
   * this, and it is a no-op once the screen has moved on — an answer that
   * comes back after APPROVE & OPEN LOBBY must not rewrite a game in play.
   */
  const withRoundQuestions = (
    prev: GameState,
    match: (round: RoundConfig) => boolean,
    update: (round: RoundConfig) => Question[] | null,
  ): GameState => {
    if (prev.phase !== GamePhase.REVIEW) return prev;
    const target = prev.roundsConfig.findIndex(match);
    if (target === -1) return prev;
    const questions = update(prev.roundsConfig[target]);
    if (!questions || questions.length === 0) return prev;
    const roundsConfig = [...prev.roundsConfig];
    roundsConfig[target] = { ...roundsConfig[target], questions };
    return {
      ...prev,
      roundsConfig,
      totalRounds: roundsConfig.length,
      questionsPerRound: longestRound(roundsConfig),
    };
  };

  /** The formats "any format" means for this host: their picker, less typed answers when those are off. */
  const allowedFormats = (): QuestionType[] =>
    formatsToGenerate(readFormatPreference(), stateRef.current.typedAnswersEnabled);

  /** The host's prompt as it is sent: trimmed and capped. */
  const cleanInstructions = (text: string | undefined): string =>
    (text ?? "").trim().slice(0, MAX_INSTRUCTIONS_LENGTH);

  /**
   * Ask Claude for `needed` questions that are really new, and check that
   * they are.
   *
   * More candidates are asked for than are needed, with every question
   * already in the game listed as off limits; the candidates are then
   * checked here against `compareWith` (and each other), because a model
   * told not to repeat something still sometimes does. Too few survive, and
   * it asks once more with the rejects added to the list. None survive
   * that, and it says so rather than accept a duplicate: the duplicate was
   * the bug this exists to fix.
   *
   * Placeholders are never an answer here. Generation that falls back
   * returns its reason, and the caller changes nothing — unless the first
   * attempt already found some good questions: a second attempt that times
   * out or is rate-limited then ends the loop and those are returned, the
   * same partial result a second attempt that simply came back short gives,
   * rather than throwing away questions the host waited two requests for.
   *
   * The answers under each question are shuffled on the way out, as
   * `generateGame` shuffles a generated set (`randomizeRounds`): the model
   * tends to write the right answer in the same place, and a room learns
   * that within a round. The questions keep the order they came in; on this
   * screen the host decides the order.
   */
  const generateDistinct = async (args: {
    category: string;
    needed: number;
    formats: QuestionType[];
    difficulty: QuestionDifficulty;
    instructions?: string;
    basis?: Question;
    compareWith: Question[];
    exactOnly?: Question[];
    avoid: string[];
  }): Promise<{ ok: true; questions: Question[] } | { ok: false; reason: string }> => {
    const picked: Question[] = [];
    let avoid = [...args.avoid];

    for (let attempt = 0; attempt < 2 && picked.length < args.needed; attempt++) {
      const want = args.needed - picked.length;
      const result = await generateQuestions(
        args.category,
        candidateCount(want),
        args.formats,
        args.difficulty,
        { avoid, instructions: args.instructions, basis: args.basis },
      );
      if (result.usedFallback) {
        if (picked.length > 0) break;
        return { ok: false, reason: result.error ?? "Question generation failed." };
      }
      const { picked: fresh, rejected } = partitionDistinct(
        playableQuestions(result.questions),
        [...args.compareWith, ...picked],
        want,
        args.exactOnly,
      );
      picked.push(...fresh);
      avoid = [...avoid, ...rejected.map(avoidLine), ...fresh.map(avoidLine)];
    }

    if (picked.length === 0) {
      return {
        ok: false,
        reason:
          "Couldn't find a question different enough from the others — try a prompt or a different format.",
      };
    }
    return { ok: true, questions: withFreshIds(picked).map(shuffleOptions) };
  };

  /**
   * Rewrite one question in place.
   *
   * By default the replacement is a fresh question in the same format at the
   * question's own level, and it has to be different — from the question it
   * replaces and from everything else in the round. The options change any of
   * that: another level, another format (or any the host allows), a prompt of
   * its own, or "same idea", which keeps the subject and rewrites it at the
   * new level instead of starting over.
   */
  const regenerateQuestion = async (
    roundNumber: number,
    questionIndex: number,
    opts: RegenerateOptions = {},
  ): Promise<ReviewResult> => {
    const round = stateRef.current.roundsConfig.find((rc) => rc.roundNumber === roundNumber);
    const original = round?.questions[questionIndex];
    if (!round || !original) return { ok: false, reason: "That question is no longer in the game." };
    const reviewId = reviewIdFor(roundNumber);
    if (!reviewId) return { ok: false, reason: "That round is no longer in the game." };

    const sameIdea = opts.mode === "same-idea";
    const others = round.questions.filter((q) => q.id !== original.id);
    const format = opts.format;
    // The slot's own format unless the host chose another: somebody swapping
    // out a pin question wants a different pin question, not a surprise
    // true/false.
    const formats =
      format === "any"
        ? allowedFormats()
        : [format ?? original.type ?? QuestionType.MULTIPLE_CHOICE];
    // This round's questions last, so a big game's cut never drops them.
    const everything = avoidListFor(stateRef.current.roundsConfig, (rc) => rc.reviewId === reviewId);

    const result = await generateDistinct({
      category: round.category.name,
      needed: 1,
      formats,
      difficulty: opts.difficulty ?? original.difficulty ?? stateRef.current.questionDifficulty,
      instructions: cleanInstructions(opts.instructions) || cleanInstructions(round.instructions),
      basis: sameIdea ? original : undefined,
      // Fresh: different from everything in the round, the original included.
      // Same idea: sharing the original's subject is the point, so it is only
      // refused word for word — but it still may not copy another question.
      compareWith: sameIdea ? others : round.questions,
      exactOnly: sameIdea ? [original] : [],
      // The original stays off the avoid list in "same idea" mode: the request
      // already names it, and also listing it as forbidden would tell the
      // model to avoid the very subject it was asked to rewrite.
      avoid: sameIdea ? everything.filter((line) => line !== avoidLine(original)) : everything,
    });
    if (!result.ok) return result;
    const replacement = result.questions[0];

    // Checked here as well as in the update below, because the update runs
    // later and cannot report back: the question may have been dropped, or
    // edited by hand, while this one was being written. By identity, not id:
    // a hand edit keeps the id (`updateQuestion`), so an id match would let
    // the replacement overwrite a typo the host fixed during the wait. Every
    // change to a question makes a new object, so the very object this
    // started from still being there means nobody has touched it.
    const stillThere = stateRef.current.roundsConfig
      .find((rc) => rc.reviewId === reviewId)
      ?.questions.some((q) => q === original);
    if (!stillThere || stateRef.current.phase !== GamePhase.REVIEW) {
      return {
        ok: false,
        reason: "The question changed while its replacement was being written, so nothing was replaced.",
      };
    }

    // The candidate was distinct from the round as it stood when this started.
    // Another regeneration in the same round may have landed since, with the
    // very same question, so check again against the round as it now is plus
    // anything accepted that has not rendered yet. The original is left out:
    // it is the slot being replaced.
    const neighbours = roundAsAccepted(reviewId).filter((q) => q !== original);
    if (isNearDuplicate(replacement, neighbours)) {
      return {
        ok: false,
        reason:
          "Another question in this round was just regenerated into the same question, so this one was left alone. Try again.",
      };
    }
    noteAccepted(reviewId, [replacement]);

    setState((prev) => {
      const next = withRoundQuestions(
        prev,
        (rc) => rc.reviewId === reviewId,
        (rc) => {
          // The same identity test as above, for an edit that lands between
          // that check and this update.
          const at = rc.questions.findIndex((q) => q === original);
          if (at === -1) return null;
          const questions = [...rc.questions];
          questions[at] = replacement;
          return questions;
        },
      );
      // A pinned question rewritten on purpose stays pinned.
      const locked = next.lockedQuestionIds ?? [];
      return next !== prev && locked.includes(original.id)
        ? { ...next, lockedQuestionIds: locked.map((id) => (id === original.id ? replacement.id : id)) }
        : next;
    });
    return { ok: true };
  };

  /** The formats a batch is written in: the host's pick for it, or the game's mix. */
  const batchFormats = (formats: QuestionType[] | undefined): QuestionType[] =>
    formats && formats.length > 0
      ? formatsToGenerate(formats, stateRef.current.typedAnswersEnabled)
      : allowedFormats();

  /**
   * Rewrite a whole category, around the questions the host pinned.
   *
   * Pinned questions stay in their places and every other slot gets a new
   * question, distinct from the pinned ones, from the questions it replaces
   * and from every other round. `count` makes the round longer or shorter.
   *
   * The slots to rewrite are the unpinned questions as they are when the
   * request goes out, and only those are replaced when the answer arrives
   * (`replaceTargets`): the screen stays live while Claude writes, so a
   * question moved in, unpinned or edited by hand in the meantime is kept,
   * not overwritten or silently deleted. And when fewer come back than were
   * asked for, the old questions fill the gap up to the length the host
   * asked for: a round left at its own length is never cut down to the few
   * that came back.
   */
  const regenerateRound = async (
    roundNumber: number,
    opts: RoundGenerationOptions = {},
  ): Promise<ReviewResult> => {
    const round = stateRef.current.roundsConfig.find((rc) => rc.roundNumber === roundNumber);
    if (!round) return { ok: false, reason: "That round is no longer in the game." };
    const reviewId = reviewIdFor(roundNumber);
    if (!reviewId) return { ok: false, reason: "That round is no longer in the game." };

    const lockedIds = new Set(stateRef.current.lockedQuestionIds ?? []);
    const pinned = round.questions.filter((q) => lockedIds.has(q.id));
    const targets = round.questions.filter((q) => !lockedIds.has(q.id));
    if (targets.length === 0 && (opts.count ?? round.questions.length) <= pinned.length) {
      return {
        ok: false,
        reason: "Every question in this round is pinned — unpin the ones you want rewritten.",
      };
    }
    const length = Math.max(1, Math.min(30, opts.count ?? round.questions.length));
    const needed = length - pinned.length;
    if (needed <= 0) {
      // Questions are unpinned, but the count asked for leaves no room for
      // them: the box's own minimum does not stop a typed number. Saying
      // "every question is pinned" here sent the host looking for pins to
      // take off when the fix is the count.
      return {
        ok: false,
        reason: `This round keeps its ${pinned.length} pinned question${pinned.length === 1 ? "" : "s"}, so it can't be shorter than ${pinned.length} — raise the count, or unpin some.`,
      };
    }
    const otherRounds = stateRef.current.roundsConfig.filter((rc) => rc.reviewId !== reviewId);

    const result = await generateDistinct({
      category: round.category.name,
      needed,
      formats: batchFormats(opts.formats),
      difficulty: opts.difficulty ?? stateRef.current.questionDifficulty,
      instructions: cleanInstructions(opts.instructions) || cleanInstructions(round.instructions),
      compareWith: [...round.questions, ...otherRounds.flatMap((rc) => rc.questions)],
      avoid: avoidListFor(stateRef.current.roundsConfig, (rc) => rc.reviewId === reviewId),
    });
    if (!result.ok) return result;

    if (!stateRef.current.roundsConfig.some((rc) => rc.reviewId === reviewId)) {
      return { ok: false, reason: "That round was dropped while it was being rewritten." };
    }
    // Re-checked against the round as it now is, for the same reason as a
    // single regeneration: a ↻ in this round may have landed, or been
    // accepted without rendering yet, while the batch was being written. The
    // questions this rewrite replaces are left out of the comparison — they
    // are going — and so is anything else that is not staying.
    const staying = roundAsAccepted(reviewId).filter((q) => !targets.includes(q));
    const accepted = result.questions.reduce<Question[]>(
      (kept, q) => (isNearDuplicate(q, [...staying, ...kept]) ? kept : [...kept, q]),
      [],
    );
    if (accepted.length === 0) {
      return {
        ok: false,
        reason: "Everything that came back is already in this round, so nothing was rewritten. Try again.",
      };
    }
    const fresh = accepted.length;
    // Old questions kept when the fresh ones run out: enough to reach the
    // length asked for, never more than there were. Left at its own length,
    // a short result keeps every old question it did not replace; asked for
    // a shorter round, the round still ends at the length chosen.
    const keepLeftovers = Math.max(0, Math.min(targets.length - fresh, needed - fresh));
    // Noted so a ↻ elsewhere in this round that lands before the next render
    // is checked against these too (see `acceptedInFlight`).
    noteAccepted(reviewId, accepted);
    setState((prev) =>
      withRoundQuestions(
        prev,
        (rc) => rc.reviewId === reviewId,
        // The pins as they stand now, not as they stood when this started.
        (rc) => replaceTargets(rc.questions, prev.lockedQuestionIds ?? [], targets, accepted, keepLeftovers),
      ),
    );
    if (fresh >= needed) return { ok: true };
    return {
      ok: true,
      note:
        `Only ${fresh} of ${needed} came back different enough from the rest` +
        (keepLeftovers > 0
          ? ` — ${keepLeftovers} of the old question${keepLeftovers === 1 ? "" : "s"} stayed in ${keepLeftovers === 1 ? "its slot" : "their slots"}.`
          : "."),
    };
  };

  /** More questions on the end of a round, each one new to the whole game. */
  const addGeneratedQuestions = async (
    roundNumber: number,
    count: number,
    opts: Omit<RoundGenerationOptions, "count"> = {},
  ): Promise<ReviewResult> => {
    const round = stateRef.current.roundsConfig.find((rc) => rc.roundNumber === roundNumber);
    if (!round) return { ok: false, reason: "That round is no longer in the game." };
    const reviewId = reviewIdFor(roundNumber);
    if (!reviewId) return { ok: false, reason: "That round is no longer in the game." };
    const needed = Math.max(1, Math.min(20, Math.round(count)));

    const result = await generateDistinct({
      category: round.category.name,
      needed,
      formats: batchFormats(opts.formats),
      difficulty: opts.difficulty ?? stateRef.current.questionDifficulty,
      instructions: cleanInstructions(opts.instructions) || cleanInstructions(round.instructions),
      compareWith: stateRef.current.roundsConfig.flatMap((rc) => rc.questions),
      avoid: avoidListFor(stateRef.current.roundsConfig, (rc) => rc.reviewId === reviewId),
    });
    if (!result.ok) return result;

    if (!stateRef.current.roundsConfig.some((rc) => rc.reviewId === reviewId)) {
      return { ok: false, reason: "That round was dropped while its questions were being written." };
    }
    // Re-checked against the round as it now is, for the same reason as a
    // single regeneration: a ↻ elsewhere in this round may have landed one of
    // these very questions while this batch was being written.
    const fresh = result.questions.reduce<Question[]>(
      (kept, q) => (isNearDuplicate(q, [...roundAsAccepted(reviewId), ...kept]) ? kept : [...kept, q]),
      [],
    );
    if (fresh.length === 0) {
      return {
        ok: false,
        reason: "Everything that came back is already in this round, so nothing was added. Try again.",
      };
    }
    noteAccepted(reviewId, fresh);
    setState((prev) =>
      withRoundQuestions(prev, (rc) => rc.reviewId === reviewId, (rc) => [...rc.questions, ...fresh]),
    );
    return fresh.length < needed
      ? { ok: true, note: `Only ${fresh.length} of ${needed} came back different enough from the rest.` }
      : { ok: true };
  };

  /**
   * Read the host's own question exactly as an imported row would be read —
   * the same converter, the same reasons when it refuses — and add it.
   */
  const addManualQuestion = (roundNumber: number, row: EditorRow): ReviewResult => {
    const round = stateRef.current.roundsConfig.find((rc) => rc.roundNumber === roundNumber);
    if (!round) return { ok: false, reason: "That round is no longer in the game." };
    const converted = editorRowToQuestion(row, round.category.name, uniqueId("manual"));
    if ("skip" in converted) return { ok: false, reason: converted.skip };
    const question = converted.question;
    setState((prev) =>
      withRoundQuestions(prev, (rc) => rc.roundNumber === roundNumber, (rc) => [...rc.questions, question]),
    );
    return { ok: true };
  };

  /**
   * The host's edit of a question, through the same converter. The id stays,
   * so a pin and the question's place in the round both survive the edit.
   */
  const updateQuestion = (roundNumber: number, questionIndex: number, row: EditorRow): ReviewResult => {
    const round = stateRef.current.roundsConfig.find((rc) => rc.roundNumber === roundNumber);
    const original = round?.questions[questionIndex];
    if (!round || !original) return { ok: false, reason: "That question is no longer in the game." };
    const converted = editorRowToQuestion(row, round.category.name, original.id);
    if ("skip" in converted) return { ok: false, reason: converted.skip };
    // A typo fixed is still the question Claude wrote at that level; a new
    // format is a new question, and nobody has said how hard it is.
    const edited: Question =
      original.difficulty && converted.question.type === original.type
        ? { ...converted.question, difficulty: original.difficulty }
        : converted.question;
    setState((prev) =>
      withRoundQuestions(
        prev,
        (rc) => rc.roundNumber === roundNumber,
        (rc) => rc.questions.map((q) => (q.id === original.id ? edited : q)),
      ),
    );
    return { ok: true };
  };

  /**
   * Reorder a round. The order on the review screen is the order the round
   * is dealt in — `startRound` copies the list as it stands — so this is how
   * a host decides which question opens and which one closes.
   */
  const moveQuestion = (roundNumber: number, from: number, to: number) => {
    setState((prev) =>
      withRoundQuestions(prev, (rc) => rc.roundNumber === roundNumber, (rc) => moveItem(rc.questions, from, to)),
    );
  };

  /** Take a question out of one round and put it on the end of another. */
  const moveQuestionToRound = (fromRound: number, questionIndex: number, toRound: number) => {
    setState((prev) => {
      if (prev.phase !== GamePhase.REVIEW || fromRound === toRound) return prev;
      const source = prev.roundsConfig.find((rc) => rc.roundNumber === fromRound);
      const question = source?.questions[questionIndex];
      // A round keeps its last question, as `removeQuestion` does.
      if (!source || !question || source.questions.length <= 1) return prev;
      if (!prev.roundsConfig.some((rc) => rc.roundNumber === toRound)) return prev;
      const taken = withRoundQuestions(prev, (rc) => rc.roundNumber === fromRound, (rc) =>
        rc.questions.filter((q) => q.id !== question.id),
      );
      return withRoundQuestions(taken, (rc) => rc.roundNumber === toRound, (rc) => [
        ...rc.questions,
        // It belongs to the new category now, which is what the room is told.
        { ...question, category: rc.category.name },
      ]);
    });
  };

  const toggleQuestionLock = (questionId: string) => {
    setState((prev) => {
      const locked = prev.lockedQuestionIds ?? [];
      return {
        ...prev,
        lockedQuestionIds: locked.includes(questionId)
          ? locked.filter((id) => id !== questionId)
          : [...locked, questionId],
      };
    });
  };

  /**
   * The category's standing prompt. Stored as typed — trimming every
   * keystroke would eat the space between two words — and cleaned up when a
   * regeneration sends it.
   */
  const setRoundInstructions = (roundNumber: number, text: string) => {
    setState((prev) => ({
      ...prev,
      roundsConfig: prev.roundsConfig.map((rc) =>
        rc.roundNumber === roundNumber
          ? { ...rc, instructions: text.slice(0, MAX_INSTRUCTIONS_LENGTH) }
          : rc,
      ),
    }));
  };

  /**
   * The category a typed name means: one from the host's pool or the
   * built-in list (with its own icon and colour), the seasonal one, or a
   * new one styled the way an imported category is.
   */
  const categoryNamed = (name: string): Category => {
    const key = name.trim().toLowerCase();
    const known = [...readCategoryPool(), ...CATEGORIES, CHRISTMAS_CATEGORY].find(
      (category) => category.name.toLowerCase() === key,
    );
    return known ?? categoryFor(name.trim());
  };

  /** Generate a whole new category and add it to the game as a round. */
  const addRound = async (categoryName: string, opts: RoundGenerationOptions = {}): Promise<ReviewResult> => {
    const name = categoryName.trim();
    if (!name) return { ok: false, reason: "Give the category a name first." };
    const category = categoryNamed(name);
    const count = Math.max(1, Math.min(20, opts.count ?? (stateRef.current.questionsPerRound || 5)));

    const result = await generateDistinct({
      category: category.name,
      needed: count,
      formats: batchFormats(opts.formats),
      difficulty: opts.difficulty ?? stateRef.current.questionDifficulty,
      instructions: cleanInstructions(opts.instructions),
      compareWith: stateRef.current.roundsConfig.flatMap((rc) => rc.questions),
      avoid: avoidListFor(stateRef.current.roundsConfig),
    });
    if (!result.ok) return result;
    if (stateRef.current.phase !== GamePhase.REVIEW) {
      return { ok: false, reason: "The review screen was closed before the category was written." };
    }

    const instructions = cleanInstructions(opts.instructions);
    setState((prev) => {
      if (prev.phase !== GamePhase.REVIEW) return prev;
      const roundsConfig = renumberRounds([
        ...prev.roundsConfig,
        {
          roundNumber: prev.roundsConfig.length + 1,
          category,
          questions: result.questions.map((q) => ({ ...q, category: category.name })),
          reviewId: uniqueId("round"),
          ...(instructions ? { instructions } : {}),
        },
      ]);
      return {
        ...prev,
        roundsConfig,
        totalRounds: roundsConfig.length,
        questionsPerRound: longestRound(roundsConfig),
      };
    });
    return result.questions.length < count
      ? { ok: true, note: `Only ${result.questions.length} of ${count} came back different enough from the rest.` }
      : { ok: true };
  };

  /* ---------------------------------------------------------------- *
   * Drafts
   *
   * The review is the expensive part of setting up a night, so it can be
   * kept: saved by name on purpose, and autosaved on every change as a net
   * for the reload nobody meant. See `services/drafts`.
   * ---------------------------------------------------------------- */

  const draftInput = (current: GameState): DraftInput => ({
    roundsConfig: current.roundsConfig,
    questionDifficulty: current.questionDifficulty,
    lockedQuestionIds: current.lockedQuestionIds ?? [],
    contentWarning: current.contentWarning,
    // An import still open says so itself; a set loaded from a draft has no
    // importer's file any more, so the draft it came from says it instead —
    // or every autosave and re-save of a loaded import was labelled
    // "generated".
    imported:
      Boolean(current.importPreview && current.importPreview.length > 0) || Boolean(current.reviewDraftImported),
    linkedDraftId: current.reviewDraftId ?? null,
  });

  // Written a beat after the last change rather than on every one: dragging
  // a question down a round is a change per slot it passes.
  useEffect(() => {
    if (state.phase !== GamePhase.REVIEW || !state.isHost || state.roundsConfig.length === 0) return;
    const timer = setTimeout(() => {
      // Checked again when it fires: the game may have been approved, which
      // clears the autosave, in the 800 ms since.
      if (stateRef.current.phase === GamePhase.REVIEW) writeAutosave(draftInput(stateRef.current));
    }, 800);
    return () => clearTimeout(timer);
  }, [
    state.phase,
    state.isHost,
    state.roundsConfig,
    state.lockedQuestionIds,
    state.questionDifficulty,
    state.contentWarning,
    // A save links the autosave to the draft it was saved as. Without this,
    // a save followed by a reload (and no other change) left the autosave
    // unlinked, so RESUME reopened it with no draft and the next SAVE DRAFT
    // made a second copy instead of saving over the first.
    state.reviewDraftId,
  ]);

  const saveReviewDraft = (name?: string): SaveDraftResult => {
    const current = stateRef.current;
    const result = saveDraft(draftInput(current), { id: current.reviewDraftId ?? null, name });
    if (result.ok) setState((prev) => ({ ...prev, reviewDraftId: result.draft.id }));
    return result;
  };

  /**
   * Open a draft on the review screen, from wherever the host is setting up.
   * It brings its own night's level and pins with it; the importer's file
   * does not come back, so RE-CUT THE IMPORT is not offered on a draft.
   */
  const loadReviewDraft = (id: string): ReviewResult => {
    const draft = getDraft(id);
    if (!draft) return { ok: false, reason: "That draft could not be read, so nothing was loaded." };

    // A draft saved on a night typed answers were on still holds them, and
    // nothing after review filters them out. Every other way into review
    // keeps them out while the switch is off (the import's
    // `withoutTypedAnswers`, generation's `formatsToGenerate`), so a draft is
    // held to the same switch, and the host told what was left out.
    const typedOff = !stateRef.current.typedAnswersEnabled;
    const { rounds, dropped } = typedOff
      ? roundsWithoutTypedAnswers(draft.roundsConfig)
      : { rounds: [...draft.roundsConfig], dropped: 0 };
    if (rounds.length === 0) {
      return {
        ok: false,
        reason:
          "Every question in this draft is a typed answer, and typed answers are switched off. Switch them on at game setup to open it.",
      };
    }
    const roundsConfig = withReviewIds(renumberRounds(rounds));
    const typedNote =
      dropped > 0
        ? `${dropped} typed-answer question(s) were left out because typed answers are switched off (the switch is at game setup).`
        : null;
    const contentWarning =
      [draft.contentWarning, typedNote].filter((line): line is string => Boolean(line)).join(" ") || null;

    setState((prev) => ({
      ...prev,
      isHost: true,
      roundsConfig,
      totalRounds: dropped > 0 ? roundsConfig.length : draft.totalRounds,
      questionsPerRound: dropped > 0 ? longestRound(roundsConfig) : draft.questionsPerRound,
      questionDifficulty: draft.questionDifficulty,
      lockedQuestionIds: draft.lockedQuestionIds ?? [],
      contentWarning,
      reviewDraftId: id === AUTOSAVE_ID ? (draft.linkedDraftId ?? null) : draft.id,
      // The importer's file does not come back, but that the set came from
      // one does: see `draftInput`.
      reviewDraftImported: draft.source !== "generated",
      importPreview: null,
      loading: false,
      error: null,
      phase: GamePhase.REVIEW,
    }));
    return { ok: true };
  };

  const deleteReviewDraft = (id: string) => {
    deleteDraft(id);
    setState((prev) => (prev.reviewDraftId === id ? { ...prev, reviewDraftId: null } : prev));
  };

  /**
   * Drop one question from a round.
   *
   * Rounds are allowed to end up different lengths — the round a match plays
   * is whatever `questionsQueue` holds, not a fixed count — so this needs no
   * backfill. The last question in a round is kept: an empty round is a spin
   * of the wheel onto nothing, and the way to get rid of it is `removeRound`.
   */
  const removeQuestion = (roundNumber: number, questionIndex: number) => {
    setState((prev) => {
      const target = prev.roundsConfig.findIndex(
        (rc) => rc.roundNumber === roundNumber,
      );
      if (target === -1) return prev;

      const round = prev.roundsConfig[target];
      if (round.questions.length <= 1) return prev;
      if (!round.questions[questionIndex]) return prev;

      const roundsConfig = [...prev.roundsConfig];
      roundsConfig[target] = {
        ...round,
        questions: round.questions.filter((_, i) => i !== questionIndex),
      };

      return {
        ...prev,
        roundsConfig,
        questionsPerRound: longestRound(roundsConfig),
      };
    });
  };

  /** Drop a whole round: its category leaves the wheel with it. */
  const removeRound = (roundNumber: number) => {
    setState((prev) => {
      // The last round standing is kept for the same reason the last question
      // in a round is: a game with nothing in it cannot be opened, and the
      // host is one click from RESTART if that is what they meant.
      if (prev.roundsConfig.length <= 1) return prev;

      const roundsConfig = renumberRounds(
        prev.roundsConfig.filter((rc) => rc.roundNumber !== roundNumber),
      );
      if (roundsConfig.length === prev.roundsConfig.length) return prev;

      return {
        ...prev,
        roundsConfig,
        totalRounds: roundsConfig.length,
        questionsPerRound: longestRound(roundsConfig),
      };
    });
  };

  /* ---------------------------------------------------------------- *
   * The host's remote
   *
   * A tablet that has proved the host password sends the same commands the
   * buttons on this desk make, and they are carried out here through the very
   * functions those buttons call. Nothing a remote does can reach the game any
   * other way. See `services/remoteControl` for who may send one.
   * ---------------------------------------------------------------- */
  const remoteBindings = useRef<RemoteBindings>(new Map());
  const seenCommands = useRef<string[]>([]);

  /**
   * Carry out one command. Returns why not, or null when it was done.
   *
   * Every command is checked against the phase and round it was pressed in:
   * the remote renders a snapshot a beat behind this window, and a second tap
   * of START ROUND 3 must not become START ROUND 4.
   */
  const runRemoteCommand = (command: RemoteCommand): string | null => {
    const current = stateRef.current;
    const is = (phase: GamePhase) => current.phase === phase;
    const seconds = (value: number) => Math.min(60, Math.max(1, Math.round(value) || 10));
    const hasLane = (laneId: string) => current.lanes.some((lane) => lane.id === laneId);

    switch (command.kind) {
      case "start-game":
        if (!is(GamePhase.LOBBY)) return "The game has already started.";
        startGame();
        return null;
      case "add-bot":
        if (!is(GamePhase.LOBBY)) return "Bots can only join in the lobby.";
        if (!current.botsEnabled) return "Bots are switched off for this game.";
        addBot();
        return null;
      case "set-bots":
        if (!botsSettingOpen(current)) {
          return "The first round has started — bots are fixed for this game.";
        }
        setBotsEnabled(command.enabled);
        return null;
      case "set-theme":
        if (!isTheme(command.theme)) return "This host window does not know that theme.";
        setTheme(command.theme);
        return null;
      case "set-losers-bracket":
        if (!is(GamePhase.LOBBY)) return "The bracket is already drawn.";
        setLosersBracket(command.enabled);
        return null;
      case "set-qualifying-rounds":
        if (!is(GamePhase.LOBBY)) return "The bracket is already drawn.";
        setQualifyingRounds(command.rounds);
        return null;
      case "set-round-robin":
        if (!is(GamePhase.LOBBY)) return "The first round is already drawn.";
        setRoundRobin(command.enabled);
        return null;
      case "set-free-for-all":
        if (!is(GamePhase.LOBBY)) return "The first round is already drawn.";
        setFreeForAll(command.enabled);
        return null;
      case "set-match-play":
        if (!is(GamePhase.LOBBY)) return "The first round is already drawn.";
        if (!current.freeForAll) return "Match play pairs with a free-for-all — switch that on first.";
        setMatchPlay(command.enabled === true);
        return null;
      case "spin":
        if (!is(GamePhase.CATEGORY_SELECT) || current.currentRound !== command.round) {
          return "That wheel has already been played.";
        }
        if (current.wheelSpinning) return "The wheel is already spinning.";
        setRemoteSpinRequest((count) => count + 1);
        return null;
      case "pick-category": {
        if (!is(GamePhase.CATEGORY_SELECT) || current.currentRound !== command.round) {
          return "That wheel has already been played.";
        }
        if (current.wheelSpinning) return "The wheel is already spinning.";
        const categoryId = typeof command.categoryId === "string" ? command.categoryId : "";
        const onWheel = wheelCategories(current.roundsConfig, current.currentRound);
        if (!onWheel.some((category) => category.id === categoryId)) {
          return "That category is not on the wheel — it has been played, or it is not in this game.";
        }
        setRemotePickRequest((request) => ({ seq: request.seq + 1, categoryId }));
        return null;
      }
      case "set-player-inactive":
        if (typeof command.playerId !== "string") return "That player did not come through — try again.";
        return markPlayerInactive(command.playerId, command.inactive === true);
      case "start-round":
        if (!is(GamePhase.CATEGORY_SELECT) || current.currentRound !== command.round) {
          return "That round has already started.";
        }
        if (current.wheelSpinning || !current.categoryRevealed) {
          return "Spin the wheel first — the round is played on whatever it lands on.";
        }
        startRound();
        return null;
      case "pause-all":
        if (!is(GamePhase.PLAYING)) return "No round is being played.";
        setAllLanesPaused(command.paused);
        return null;
      case "add-time-all":
        if (!is(GamePhase.PLAYING)) return "No round is being played.";
        addTimeToAllLanes(seconds(command.seconds));
        return null;
      case "close-all":
        if (!is(GamePhase.PLAYING)) return "No round is being played.";
        revealAllLanesNow();
        return null;
      case "lane-pause":
        if (!is(GamePhase.PLAYING) || !hasLane(command.laneId)) return "That match is over.";
        setState((prev) => setLanePaused(prev, command.laneId, command.paused));
        return null;
      case "lane-add-time":
        if (!is(GamePhase.PLAYING) || !hasLane(command.laneId)) return "That match is over.";
        addLaneTime(command.laneId, seconds(command.seconds));
        return null;
      case "lane-close":
        if (!is(GamePhase.PLAYING) || !hasLane(command.laneId)) return "That match is over.";
        revealLaneNow(command.laneId);
        return null;
      case "advance-room":
        if (!is(GamePhase.PLAYING) || !current.broadcastRevealing) {
          return "The big screen is still waiting on the field.";
        }
        advanceBroadcastNow();
        return null;
      case "set-room-answer":
        if (!is(GamePhase.PLAYING)) return "No round is being played.";
        if (current.broadcastQuestionIndex + 1 !== command.questionNumber) {
          return "The big screen has already moved on.";
        }
        if (command.shown === true && !roomAnswerAvailable(current)) {
          return "The answer goes up once everyone is through the question.";
        }
        setRoomAnswerShown(command.shown === true);
        return null;
      case "end-round":
        if (!is(GamePhase.PLAYING) || current.currentRound !== command.round) {
          return "That round is already over.";
        }
        endRoundNow();
        return null;
      case "set-auto-advance":
        if (current.autoAdvance !== command.enabled) toggleAutoAdvance();
        return null;
      case "set-host-answering":
        if (current.hostAnsweringEnabled !== command.enabled) toggleHostAnswering();
        return null;
      case "next-round":
        if (!is(GamePhase.ROUND_END) || current.currentRound !== command.round) {
          return "That round has already moved on.";
        }
        nextRound();
        return null;
      case "redraw-ballot":
        if (!current.categoryPoll) return "There is no ballot up.";
        redrawCategoryPoll();
        return null;
      case "deal-in":
      case "reinstate":
        return admitPlayer(command.playerId);
      case "deal-in-all":
        if (!current.players.some((player) => player.benched && !player.entering)) {
          return "Nobody is waiting on the bench.";
        }
        admitLatecomers();
        return null;
      case "turn-away":
        return turnAwayPlayer(command.playerId);
      case "set-broadcast-text":
        if (typeof command.title !== "string" || typeof command.subtitle !== "string") {
          return "That text did not come through — try again.";
        }
        setBroadcastText({ title: command.title, subtitle: command.subtitle });
        return null;
      case "set-host-player": {
        if (!is(GamePhase.LOBBY)) return "Your player can only be changed in the lobby.";
        const name = typeof command.name === "string" ? command.name.trim().slice(0, 24) : "";
        if (!name) return "Give your player a name.";
        if (!AVATARS.includes(command.avatar)) return "This host window does not know that avatar.";
        hostJoinAsPlayer(name, command.avatar);
        return null;
      }
      case "host-vote": {
        const poll = current.categoryPoll;
        if (!poll || poll.id !== command.pollId) return "That ballot has closed.";
        if (!poll.options.some((option) => option.id === command.categoryId)) {
          return "That option is no longer on the ballot.";
        }
        if (!current.currentPlayerId) return "You have no seat in this game to vote from.";
        voteForCategory(command.pollId, command.categoryId);
        return null;
      }
      case "host-like":
        if (!current.currentPlayerId) return "You have no seat in this game to like from.";
        if (!current.roundsConfig.some((round) => round.category.id === command.categoryId)) {
          return "This game has not played that category.";
        }
        setCategoryLike(command.categoryId, command.liked);
        return null;
      case "end-game":
        if (
          !is(GamePhase.CATEGORY_SELECT) &&
          !is(GamePhase.PLAYING) &&
          !is(GamePhase.ROUND_END)
        ) {
          return is(GamePhase.GAME_OVER) ? "The game is already over." : "The game has not started yet.";
        }
        endGameNow();
        return null;
      case "play-again":
        if (!is(GamePhase.GAME_OVER)) return "The game is not over yet.";
        playAgain();
        return null;
      default:
        return "This host window does not know that command — reload it.";
    }
  };

  // Read through a ref so the subscription below is made once and still
  // reaches the functions of the latest render.
  const runRemoteCommandRef = useRef(runRemoteCommand);
  runRemoteCommandRef.current = runRemoteCommand;

  useEffect(() => {
    const publishRemotes = () =>
      setRemotes((previous) => {
        const next = liveRemotes(remoteBindings.current);
        const same =
          previous.length === next.length &&
          previous.every((remote, i) => remote.controllerId === next[i].controllerId);
        return same ? previous : next;
      });

    const unsubscribe = subscribeToMessages((message, meta) => {
      const current = stateRef.current;
      const pin = current.gamePin;
      if (!current.isHost || !pin) return;

      if (message.type === "remote-hello") {
        const verdict = judgeRemoteHello(hostProofRef.current, pin, message, meta);
        if (verdict === "ignore") return;
        if (verdict === "reject") {
          postMessage({
            type: "remote-rejected",
            pin,
            controllerId: message.controllerId,
            reason: "password",
          });
          return;
        }
        remoteBindings.current = bindRemote(remoteBindings.current, message, meta);
        publishRemotes();
        postMessage({
          type: "remote-welcome",
          pin,
          controllerId: message.controllerId,
          hostId: hostId.current,
        });
        // Straight to a current picture of the game, rather than whenever it
        // next happens to change.
        publishSnapshot(buildSnapshot(stateRef.current, hostId.current));
        return;
      }

      if (message.type !== "remote-heartbeat" && message.type !== "remote-command") {
        return;
      }
      if (message.pin !== pin || !hostProofRef.current) return;

      const verdict = judgeRemoteMessage(
        remoteBindings.current,
        message.controllerId,
        meta,
      );
      if (verdict === "ignore") return;
      if (verdict === "unbound") {
        postMessage({
          type: "remote-rejected",
          pin,
          controllerId: message.controllerId,
          reason: "unbound",
        });
        return;
      }

      const binding = remoteBindings.current.get(message.controllerId);
      if (binding) binding.lastSeen = Date.now();
      if (message.type === "remote-heartbeat") return;

      // The same command can arrive twice — once over this browser's own
      // channel and once through the room — and is carried out once.
      if (seenCommands.current.includes(message.commandId)) return;
      seenCommands.current = [...seenCommands.current.slice(-199), message.commandId];

      const reason = runRemoteCommandRef.current(message.command);
      postMessage({
        type: "remote-ack",
        pin,
        controllerId: message.controllerId,
        commandId: message.commandId,
        ok: reason === null,
        reason: reason ?? undefined,
      });
    });

    const sweep = setInterval(publishRemotes, 3000);
    return () => {
      unsubscribe();
      clearInterval(sweep);
    };
  }, []);

  return (
    <GameContext.Provider
      value={{
        ...state,
        broadcastConnected,
        remotes,
        remoteSpinRequest,
        remotePickRequest,
        remotePairingUrl: () =>
          state.isHost && state.gamePin && hostProofRef.current
            ? `${remoteUrl(state.gamePin)}#${PAIRING_KEY_PARAM}=${hostProofRef.current}`
            : null,
        initHost,
        initJoin,
        generateGame,
        confirmGame,
        setGameName,
        setHostPassword,
        initHostResume,
        resumeHosting,
        clearResumeError,
        toggleHostAnswering,
        setBroadcastText,
        setLosersBracket,
        setQualifyingRounds,
        setRoundRobin,
        setFreeForAll,
        setMatchPlay,
        markPlayerInactive,
        endGameNow,
        setBotsEnabled,
        setTheme,
        setTypedAnswersEnabled,
        setQuestionDifficulty,
        botsSettingOpen: botsSettingOpen(state),
        clearJoinError,
        updateConfig,
        initImport,
        loadQuestionBank,
        importGame,
        applyImportSelection,
        cancelImport,
        reopenImportSelection,
        goBackToConfig,
        joinGame,
        hostJoinAsPlayer,
        addBot,
        startGame,
        startRound,
        beginWheelSpin,
        revealCategory,
        submitAnswer,
        advanceMyQuestion,
        setCategoryLike,
        voteForCategory,
        redrawCategoryPoll,
        admitPlayer,
        admitLatecomers,
        turnAwayPlayer,
        nextRound,
        restartGame,
        playAgain,
        regenerateQuestion,
        removeQuestion,
        regenerateRound,
        addGeneratedQuestions,
        addManualQuestion,
        updateQuestion,
        moveQuestion,
        moveQuestionToRound,
        toggleQuestionLock,
        setRoundInstructions,
        addRound,
        saveReviewDraft,
        loadReviewDraft,
        deleteReviewDraft,
        removeRound,
        revealLaneNow,
        toggleLanePaused,
        addLaneTime,
        revealAllLanesNow,
        setAllLanesPaused,
        addTimeToAllLanes,
        advanceBroadcastNow,
        setRoomAnswerShown,
        endRoundNow,
        toggleAutoAdvance,
        openBroadcast,
      }}
    >
      {children}
    </GameContext.Provider>
  );
};

export const useGame = () => {
  const context = useContext(GameContext);
  if (!context) throw new Error("useGame must be used within a GameProvider");
  return context;
};
