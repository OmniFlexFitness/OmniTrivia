import type { QuestionDifficulty } from "./services/difficulty";
import type { Theme } from "./services/theme";

export enum GamePhase {
  START = "START",
  HOST_CONFIG = "HOST_CONFIG",
  IMPORT = "IMPORT", // Importing questions from CSV / Google Sheets
  // Choosing which of an imported file's categories to play, and how much
  // of each. A file is usually a library rather than a game.
  IMPORT_SELECT = "IMPORT_SELECT",
  REVIEW = "REVIEW", // New phase for reviewing questions
  JOIN = "JOIN",
  /** The host is coming back to a game they were already running. */
  HOST_RESUME = "HOST_RESUME",
  LOBBY = "LOBBY",
  CATEGORY_SELECT = "CATEGORY_SELECT",
  PLAYING = "PLAYING", // The round is live; every match runs at its own pace
  ROUND_END = "ROUND_END",
  GAME_OVER = "GAME_OVER",
}

export enum GameMode {
  STANDARD = "STANDARD",
  SURVIVAL = "SURVIVAL",
}

export enum QuestionType {
  /** One right answer out of the options. */
  MULTIPLE_CHOICE = "MULTIPLE_CHOICE",
  /** Every right answer out of the options — there may be more than one. */
  MULTI_SELECT = "MULTI_SELECT",
  /** A statement the player calls true or false. */
  TRUE_FALSE = "TRUE_FALSE",
  /** Typed free text, matched against accepted spellings. */
  TYPE_ANSWER = "TYPE_ANSWER",
  /** Drag to a number on a scale; close can still score (see `margin`). */
  SLIDER = "SLIDER",
  /** Drag two handles to catch the answer; the tighter the range, the more it pays. */
  RANGE = "RANGE",
  /** Type a number with no scale to hint at it; the closer, the more it pays. */
  NUMBER = "NUMBER",
  /** Drop a pin on a picture or one of the built-in maps. */
  PIN = "PIN",
  /** Puzzle: drag items into the right order. */
  PUZZLE = "PUZZLE",
  /** Puzzle: pair each item on the left with its partner on the right. */
  MATCH = "MATCH",
  /** Puzzle: sort every item into the group it belongs in. */
  CATEGORIZE = "CATEGORIZE",
  /** Puzzle: rebuild a word or phrase from its shuffled letters. */
  SCRAMBLE = "SCRAMBLE",
}

/**
 * How forgiving a "how close did you get" question is — the same five steps
 * Kahoot's sliders use. `none` scores only an answer inside the target;
 * every step up pays a share of the points for an answer that missed it by a
 * little, falling to nothing at the edge of the margin; `maximum` pays
 * something for anything on the scale, more the closer it is.
 */
export type AnswerMargin = "none" | "low" | "medium" | "high" | "maximum";

/**
 * Where a pin question's answer is: a spot on its picture and how near to it
 * counts, all as fractions of the picture — `x` across its width, `y` down
 * its height, `radius` of its width — so the same target means the same spot
 * at any size it is drawn.
 */
export interface PinTarget {
  x: number;
  y: number;
  radius: number;
}

/**
 * What a player submits depends on the question type: an option index for
 * multiple choice and true/false, typed text for a typed answer or a
 * scramble, a number for a slider or a closest-number guess, a reordered list
 * for an order puzzle, option indices for multi-select, `[low, high]` for a
 * range, `[x, y, aspect?]` for a pin, and an item-to-partner map for match and
 * categorize. It lives here rather than in the scoring service so the
 * broadcast snapshot types can reference it without importing game logic.
 */
export type Answer = number | string | string[] | number[] | Record<string, string>;

/**
 * Why a question stopped *for one player*. The room is told which it was, so
 * this is recorded when it happens rather than guessed afterwards from the
 * clock.
 *
 * "answered" is the ordinary case: a player locks an answer in and their
 * question closes there and then, whatever their opponent is doing.
 */
export type RevealReason = "answered" | "time" | "host";

export interface Player {
  id: string;
  name: string;
  avatar: string;
  avatarColor?: string;
  avatarAccessory?: string;
  score: number;
  // Points earned in the current round only. Head-to-head matchups are decided
  // on this, not on the running total, so every round starts even.
  roundScore: number;
  isBot: boolean;
  isHost?: boolean; // Added isHost
  /**
   * `playerProof` of the rejoin code this player chose when they joined.
   *
   * Host-side only, and deliberately absent from `PublicPlayer`: it is what
   * lets this seat be handed back to whoever can produce the code, so putting
   * it on the snapshot every device renders would hand it to everybody.
   */
  rejoinProof?: string;
  /**
   * The rejoin code itself, so the host can read it back to a player who has
   * forgotten it. Host-side only, like the proof: it is kept on the seat,
   * saved with the host's copy of the game, and never put on the snapshot.
   */
  rejoinCode?: string;
  lastAnswerCorrect?: boolean;
  streak: number;
  // Knocked out of the bracket. Eliminated players stay on the leaderboard and
  // keep their score, they just stop being matched up.
  eliminated?: boolean;
  /**
   * Lost once, and still alive in the loser's bracket. Only ever set in a game
   * the host opened with a loser's bracket; a second loss is `eliminated`.
   */
  losersBracket?: boolean;
  /**
   * Redemption points: every point this player has answered their way to in
   * every round of the game — qualifying, the bracket and the Redemption
   * Table alike. Kept apart from `score` because the score also carries the
   * win bonus, and this is a count of answers alone. It is what the
   * redemption prize (third place) is decided on, and the wildcard draw reads
   * it as a tiebreak.
   */
  redemptionScore?: number;
  /**
   * This player has already come back into the bracket as a wildcard. One
   * comeback a game, so the redemption table cannot hand the same person a
   * revolving door back in.
   */
  wildcardUsed?: boolean;
  /**
   * Joined after START GAME and not in the field yet. A latecomer has a seat
   * in the room — a name, a score of nothing, a phone that follows the game —
   * but is not drawn, not dealt a question and not waited on, until the host
   * deals them in from the desk.
   */
  benched?: boolean;
  /**
   * The host has put this player into the field while a round was being
   * played — a latecomer dealt in, or a knocked-out player sent back into the
   * bracket — and they enter when the next round is drawn. Set only during a
   * round; a deal-in between rounds lands straight in the draw.
   */
  entering?: boolean;
  /**
   * Away: this player has stopped answering — INACTIVE_AFTER_MISSES questions
   * in a row ran out on their clock, or the host marked them from the desk.
   * They keep their seat, their score and their place in the draw, and their
   * own clock keeps running, but nothing in the room waits on them: not the
   * big screen, not the "still answering" counts, not the end of the round.
   * Any answer or tap from their phone clears it (see `services/lanes.ts`).
   */
  inactive?: boolean;
  /** Questions in a row that ran out unanswered. Reset by any answer. */
  missedInRow?: number;
  /**
   * Joined late, and was credited this many points on being dealt in: the
   * lowest total anybody in the field had at that moment (the pub-trivia
   * rule for a team that arrives late). Set once, so a latecomer is never
   * credited twice. Absent for anybody who was there from the start.
   */
  lateCredit?: number;
}

/**
 * One question, answer key and all. Host-side only — what reaches a screen is
 * `PublicQuestion`, with the key taken out.
 *
 * `options` means something different per type (see `QUESTION_FORMAT.md`);
 * the optional fields below are only set on the types that use them.
 */
export interface Question {
  id: string;
  category: string;
  text: string;
  options: string[];
  correctIndex: number;
  explanation?: string;
  type?: QuestionType;
  /** MULTI_SELECT: every correct option. `correctIndex` is the first of them. */
  correctIndices?: number[];
  /**
   * MATCH: each option's partner, in the same order as `options`.
   * CATEGORIZE: the group each option belongs in, in the same order.
   */
  pairs?: string[];
  /** PIN: where on the picture the answer is. */
  pin?: PinTarget;
  /** SLIDER, NUMBER, PIN: how much a near miss still scores. */
  margin?: AnswerMargin;
  /** SLIDER, RANGE, NUMBER: what the number counts — "km", "°F", "years". */
  unit?: string;
  /**
   * A picture to show with the question: an https URL, or `map:world` /
   * `map:usa` for a built-in map. Required for PIN, where it is what gets
   * pinned; optional for everything else.
   */
  image?: string;
  /** Seconds on the clock for this question, when not the type's default. */
  timeLimit?: number;
  /**
   * The level the question was written at, when Claude wrote it. Only the
   * review screen reads it — a badge on the card, and the level a "same
   * idea, different difficulty" rewrite starts from. Imported and hand-written
   * questions have none: nobody said how hard they are.
   */
  difficulty?: QuestionDifficulty;
}

export interface RoundConfig {
  roundNumber: number;
  category: Category;
  /**
   * In play order. The review screen can reorder them, and the round is dealt
   * in exactly this order (`startRound` copies the list as it stands), so what
   * the host sees numbered 1, 2, 3 is what the room plays 1, 2, 3.
   */
  questions: Question[];
  /**
   * A handle for this round that survives renumbering, for the review screen.
   *
   * Edits to a round name it by `roundNumber`, which is right for a click: it
   * is the number on the panel the host clicked. But a regeneration takes
   * seconds, and if another round is dropped in the meantime every round after
   * it is renumbered — the answer would land on the wrong category. So an
   * edit that waits on Claude notes this id when it starts and applies to
   * whichever round still carries it when it finishes, or to nothing if that
   * round is gone. Absent on rounds from before the review screen had it.
   */
  reviewId?: string;
  /**
   * The host's standing instructions for this category's questions ("all about
   * 80s movies", "nothing about sports stats"), used by every regeneration in
   * the round unless one is given a prompt of its own. Review-time only;
   * nothing in a live game reads it.
   */
  instructions?: string;
}

/** One player's answer to the question their match is currently on. */
export interface AnswerRecord {
  playerId: string;
  answer: Answer;
  isCorrect: boolean;
  points: number;
  /** Seconds left on their own clock when they locked it in — the time bonus. */
  timeLeft: number;
}

/**
 * Which half of a double-elimination bracket a matchup belongs to.
 *
 * "winners" is everybody who has not lost yet — and the whole bracket when the
 * game has no loser's bracket. "losers" is everybody who has lost exactly once.
 * "final" is the one matchup between the last player standing on each side.
 * "qualifying" is a round before the bracket: everybody plays, nobody goes
 * out, and the totals it builds are what the bracket is seeded on.
 * "roundRobin" is a round of a round-robin game: no bracket at all, everybody
 * meets everybody, nobody goes out, and the highest total takes the night.
 * "freeForAll" is a round of a free-for-all game: no opponents at all. Every
 * player has a seat of their own, the round is ranked across the whole room,
 * and the top three that round earn a placement bonus on their total.
 */
export type BracketSide =
  | "qualifying"
  | "winners"
  | "losers"
  | "final"
  | "roundRobin"
  | "freeForAll";

/**
 * Where a best-of final stands. Carried on every game of the series, as it
 * stood *before* that game was played, so a settled game still shows the
 * series score it was played at.
 */
export interface FinalSeries {
  /** Games in the series — the first to more than half takes it. */
  bestOf: number;
  /** Which game of the series this matchup is, 1-based. */
  game: number;
  /** Games won by `playerAId` / `playerBId` before this one. */
  winsA: number;
  winsB: number;
}

/**
 * One head-to-head pairing for a single round. `playerBId` is null for the odd
 * player out, who advances on a bye.
 */
export interface Matchup {
  id: string;
  roundNumber: number;
  /**
   * Which bracket this matchup is played in. Absent on anything written before
   * the loser's bracket existed, which read as "winners" — every matchup was.
   */
  bracket?: BracketSide;
  playerAId: string;
  playerBId: string | null;
  winnerId: string | null;
  /**
   * The round points each side finished on, frozen when the round resolves.
   * Live round scores reset every round, so a settled matchup has to carry its
   * own numbers or the bracket rewrites its own history.
   */
  scoreA: number | null;
  scoreB: number | null;
  /** Set when the matchup did not come down to round points alone. */
  tiebreak: string | null;
  /**
   * The player pulled back into the bracket from the Redemption Table to fill
   * what would have been a bye. Always `playerBId` when set; absent on every
   * ordinary matchup and on anything written before wildcards existed.
   */
  wildcardId?: string | null;
  /**
   * Points added to the winner's total for beating their opponent: their
   * round score times (WIN_MULTIPLIER - 1). Set when the matchup resolves.
   */
  winBonus?: number;
  /**
   * Each player's standing when the matchup was drawn — 1 is the highest
   * total. Absent on a random draw, where nobody has a score to rank by.
   */
  seedA?: number;
  seedB?: number | null;
  /** Set on every game of a best-of final. */
  series?: FinalSeries;
  /**
   * A free-for-all seat's place in the round, across the whole room: 1, 2 or
   * 3, shared on a tie. Absent below third, on a round of zero, and on every
   * matchup that is not a free-for-all seat. `winBonus` carries what it paid.
   */
  place?: number;
}

/**
 * Match play: what a latecomer is credited for the categories of a match that
 * were played before they were dealt into it — the lowest score anybody in
 * the field made in each of them, added together. Kept on the round they
 * were seated in, so every screen works the match out from the bracket it
 * already has.
 */
export interface LateCredit {
  playerId: string;
  score: number;
}

export interface BracketRound {
  roundNumber: number;
  matchups: Matchup[];
  resolved: boolean;
  /** Latecomers seated in this round partway through a match. */
  lateCredits?: LateCredit[];
}

/**
 * Where one player has got to in the round.
 *
 * ANSWERING: their question is live and their own clock is running.
 * REVEAL:    they are looking at the answer to the question they just closed.
 * DONE:      they are through every question in the round.
 */
export enum LaneStatus {
  ANSWERING = "ANSWERING",
  REVEAL = "REVEAL",
  DONE = "DONE",
}

/**
 * One player's seat in a match: their question, their clock, their reveal.
 *
 * This is the unit the whole round now moves in. A player who answers in three
 * seconds sees the answer immediately and is on the next question while the
 * person they are playing is still reading the last one — nothing waits on
 * anyone else, because speed is worth points and a fast answer should buy a
 * head start rather than a pause.
 */
export interface LaneSeat {
  playerId: string;
  /** Index into the round's questions. Equals the round length once DONE. */
  questionIndex: number;
  status: LaneStatus;
  timeLeft: number;
  /**
   * How long this seat's current question was given in total. Tracked rather
   * than assumed from TIMER_DURATION because the host can add time, and the
   * bars and rings measure against what the player was actually given.
   */
  questionDuration: number;
  timerPaused: boolean;
  /**
   * Seconds the answer stays up before this seat moves on by itself. A player
   * who has read it can skip the rest of that wait and take the next question
   * straight away.
   */
  revealSecondsLeft: number;
  /** Why this seat's question ended. Null while one is running. */
  revealReason: RevealReason | null;
}

/**
 * One match: the two players of a matchup working through the round's
 * questions.
 *
 * A match is a container, not a clock. Everything that ticks lives on the
 * seats inside it, so the two players in a matchup are never waiting on each
 * other — they are compared on the points they finish the round with, not on
 * the pace they got there at. Nothing outside a seat may move that seat along.
 */
export interface MatchupLane {
  /** The matchup's id, or a synthetic one for a game with no bracket. */
  id: string;
  /** The bracket matchup this match plays out. Null when there is no bracket. */
  matchupId: string | null;
  /**
   * A seat on the Redemption Table: one player who is out of the bracket,
   * playing the same round's questions on their own for redemption points and
   * a shot at a wildcard. Not a matchup — nobody is drawn against them.
   */
  redemption?: boolean;
  /** Both sides of the pairing — who the match is *about*. */
  playerIds: string[];
  /**
   * Who the match actually waits on. The same as `playerIds` except for a host
   * who has switched answering off; a match with nobody left to answer is
   * retired rather than run through the round on an empty clock.
   */
  answeringIds: string[];
  /** One seat per answering player. This is where the round actually runs. */
  seats: LaneSeat[];
  /**
   * Answers indexed by question, so a finished question keeps its record for
   * the broadcast's aggregate tally. Both players' answers to one question sit
   * in the same bucket even though they arrived at it at different times.
   */
  answers: AnswerRecord[][];
}

/**
 * One category people can be asked to vote on, and the pool they are drawn
 * from. The pool is the host's own list — editable, and separate from the
 * categories a given game happens to have loaded.
 */
export interface CategoryPoll {
  /** New for every poll, so a stale vote from the last round cannot land. */
  id: string;
  roundNumber: number;
  /** Drawn once, by the host, and published — so the whole room sees the same
   * four options rather than four rooms' worth of different ones. */
  options: Category[];
  /** playerId -> category id. One vote each, changeable while the poll is up. */
  votes: Record<string, string>;
}

/** How many people have liked one category in this game. */
export interface CategoryLikeTally {
  category: Category;
  playerIds: string[];
}

export interface GameState {
  phase: GamePhase;
  mode: GameMode;
  players: Player[];
  currentPlayerId: string | null;
  isHost: boolean;
  /** The join code, and only that — the room is identified by `gameName`. */
  gamePin: string | null;
  /**
   * The headline on the big screen while the room is joining. Defaults to
   * "Trivia"; the host can change it. `{date}` is replaced with today's date.
   */
  broadcastTitle: string;
  /** The line under it. Defaults to "Elevate · {date}". */
  broadcastSubtitle: string;
  /** What this game is called. Set by the host, shown on every screen. */
  gameName: string;
  /**
   * The password that gets this game back.
   *
   * Set when the game is opened and held only for as long as this window is
   * showing it, so the host can write it down. Nothing persists it in the
   * clear: what is stored, here and in the room, is `hostProof` of it.
   * Empty in a window that resumed a game rather than opening it — a
   * returning host typed the password, they do not need telling what it was.
   */
  hostPassword: string;

  /* --- set only in a tab that joined someone else's room --- */
  // The PIN this tab is playing in. Null unless we are a guest player.
  clientPin: string | null;
  clientPlayerId: string | null;
  joining: boolean;
  joinError: string | null;

  /* --- set only while a host is taking a game back --- */
  /** A reclaim is in flight: the PIN and password have gone off to the room. */
  resuming: boolean;
  resumeError: string | null;

  // Game Configuration
  totalRounds: number;
  questionsPerRound: number;
  roundsConfig: RoundConfig[]; // Store pre-generated rounds
  /**
   * Everything an import parsed, before the host has said how much of it to
   * play. Kept separate from `roundsConfig` so the trimming screen can offer
   * the whole file back — including the categories and questions that were cut
   * — without the game itself ever carrying more than it will use.
   *
   * Null outside the import flow.
   */
  importPreview: CategoryContent[] | null;

  // Current Progress
  currentRound: number;
  /** The round's questions. Every match works through this same list. */
  questionsQueue: Question[];
  usedCategories: string[];
  selectedCategory: string | null;

  // Head-to-head bracket, one entry per round played so far.
  bracket: BracketRound[];
  championId: string | null;

  /**
   * One match per matchup, drawn when the round starts and emptied when it
   * ends. This — not a single question and a single clock — is where a live
   * round's progress lives.
   */
  lanes: MatchupLane[];

  /* --- what the room sees, which trails the field rather than driving it --- */
  /**
   * The question on the projector. It is the one the slowest player is still
   * working on, so the big screen can never show anyone a question they have
   * not reached, and the answer only goes up once every player is through it.
   */
  broadcastQuestionIndex: number;
  /** The answer to `broadcastQuestionIndex` is up on the projector. */
  broadcastRevealing: boolean;
  /** Seconds that answer stays up before the room's screen moves on. */
  broadcastRevealSecondsLeft: number;
  /**
   * The host has put the answer to the room's question up on the big screen.
   * Only ever once everybody the room is waiting on is through it, and it
   * holds the screen there — auto-advance included — until the host moves
   * the room on, which takes it down again.
   */
  broadcastAnswerShown?: boolean;

  // When false the room's screen holds on each answer until the host clicks
  // through. Players always advance themselves — that is the point of a seat.
  autoAdvance: boolean;
  /**
   * Double elimination: a first loss drops a player into the loser's bracket
   * instead of out of the game, and the last player on each side meets in a
   * grand final. Chosen at setup and fixed once the first round is drawn.
   */
  losersBracket: boolean;
  /**
   * Round robin instead of a bracket: every round pairs each player with
   * somebody they have not played yet, until everybody has met everybody.
   * Nobody goes out, and the highest total takes the night. Overrides the
   * loser's bracket and qualifying rounds. Fixed once the first round is drawn.
   */
  roundRobin: boolean;
  /**
   * Free-for-all instead of a bracket: no opponents, everybody plays every
   * round against the whole room, and after each round the top three earn a
   * placement bonus (see PLACE_MULTIPLIERS). The highest total after the last
   * round takes the night. Overrides the round robin, the loser's bracket and
   * qualifying rounds. Fixed once the first round is drawn.
   */
  freeForAll: boolean;
  /**
   * Match play, on top of a free-for-all: the rounds are played in matches of
   * MATCH_ROUNDS categories, everybody starts each match level, the best
   * score across a match's categories wins it, and the night goes to whoever
   * won the most matches. The field is held for the length of a match —
   * somebody dealt in part-way through one enters at the next. Means nothing
   * without `freeForAll`. Fixed once the first round is drawn.
   */
  matchPlay: boolean;
  /**
   * Rounds played before the bracket: nobody is knocked out, beating your
   * opponent is worth WIN_MULTIPLIER times the round's points, and the totals
   * they build seed the bracket. Zero is the old game — elimination from
   * round one. Fixed once the first round is drawn.
   */
  qualifyingRounds: number;
  /**
   * Bots may sit in this game. Off, the lobby stops seating them and any
   * already in are removed. Fixed once the first round is dealt.
   */
  botsEnabled: boolean;
  /**
   * How every screen in the room is dressed — neon, or Code Red for
   * Halloween. Cosmetic only, and the host can flip it at any point.
   */
  theme: Theme;
  /**
   * Typed-answer questions may be in this game. Off (the default), Claude is
   * not asked to write them and an import's typed rows are left out — most
   * of a room does not enjoy spelling an answer out on a phone.
   */
  typedAnswersEnabled: boolean;
  /**
   * How hard generated questions are pitched (see `services/difficulty`).
   * High school unless the host moves it. Only generation reads it; an
   * import plays whatever it holds.
   */
  questionDifficulty: QuestionDifficulty;
  // The host plays along from their own screen for testing. Turning this off
  // takes them out of the answer count so a round does not wait on them.
  hostAnsweringEnabled: boolean;
  // The host is mid-spin on the category wheel; the broadcast shows suspense.
  wheelSpinning: boolean;
  // The wheel has landed. Until it does, the round's category is kept out of
  // the broadcast snapshot entirely — publishing it and relying on the view to
  // hide it is how the room ends up reading the category off the projector
  // before the host has spun for it.
  categoryRevealed: boolean;

  /** Who has liked which category in this game. Totals are kept on disk too. */
  categoryLikes: CategoryLikeTally[];
  /** The end-of-round vote on what to play in future, while one is open. */
  categoryPoll: CategoryPoll | null;

  loading: boolean;
  error: string | null;
  // Set when a round fell back to placeholder questions so the host is warned
  // before starting a game in front of a room.
  contentWarning: string | null;
  // Pre-filled from a ?pin= query param so QR-code links skip manual entry.
  initialPin: string | null;
  // Set when the room was opened but could not be carried to other devices, so
  // the host learns that phones cannot join *before* the room tries to.
  roomWarning: string | null;
  /**
   * Questions the host has pinned on the review screen. A category-wide
   * regenerate rewrites everything else in the round and leaves these in
   * their places. Ids, so a pin follows its question when the round is
   * reordered. Optional because nothing outside review ever sets it.
   */
  lockedQuestionIds?: string[];
  /**
   * The saved draft the review screen was loaded from, or last saved as. A
   * second SAVE DRAFT overwrites that draft rather than piling up copies.
   */
  reviewDraftId?: string | null;
  /**
   * Whether the set on the review screen came from an import, when it was
   * loaded from a draft. An import in progress says so through
   * `importPreview`, but a loaded draft has no importer's file, and without
   * this every later save of an imported draft was labelled "generated".
   */
  reviewDraftImported?: boolean;
}

/**
 * A live room, as advertised to other tabs in this browser. The registry of
 * these is what keeps two games from picking the same PIN.
 */
export interface RoomRecord {
  pin: string;
  hostId: string;
  gameName: string;
  /** Refreshed on every host heartbeat; a stale entry is a closed room. */
  updatedAt: number;
}

export interface Category {
  id: string;
  name: string;
  icon: string;
  color: string;
}

export interface CategoryContent {
  category: Category;
  questions: Question[];
}

/* ------------------------------------------------------------------ *
 * Broadcast snapshot
 *
 * The projector window renders nothing but the snapshot the host window
 * publishes. Keeping it a separate, explicitly-built shape is what stops the
 * answer to the live question from ever reaching the big screen early.
 * ------------------------------------------------------------------ */

export interface PublicPlayer {
  id: string;
  name: string;
  avatar: string;
  avatarColor?: string;
  avatarAccessory?: string;
  score: number;
  roundScore: number;
  streak: number;
  isBot: boolean;
  isHost?: boolean;
  eliminated?: boolean;
  losersBracket?: boolean;
  redemptionScore?: number;
  wildcardUsed?: boolean;
  /** Joined late and waiting for the host to deal them in. */
  benched?: boolean;
  /** Dealt in by the host mid-round; in from the next draw. */
  entering?: boolean;
  /** Away: has stopped answering, and the room is not waiting on them. */
  inactive?: boolean;
}

/**
 * The question as the room may see it. `options` is stripped of anything that
 * gives the answer away: a typed answer shows none, a slider and a range show
 * only their scale, a closest-number question and a pin show nothing but the
 * question, and every puzzle arrives shuffled out of its correct order.
 */
export interface PublicQuestion {
  id: string;
  category: string;
  text: string;
  type: QuestionType;
  options: string[];
  /**
   * MATCH: the right-hand side, shuffled and never in the answer order.
   * CATEGORIZE: the groups to sort into.
   */
  choices?: string[];
  /** The picture, or the built-in map, shown with the question. */
  image?: string;
  /** What the number counts, for the types that ask for one. */
  unit?: string;
  /** How forgiving the scoring is, so the screen can say "close counts". */
  margin?: AnswerMargin;
}

/** One question of a finished round, with its answer, for the review. */
export interface RoundReviewItem {
  question: PublicQuestion;
  reveal: RevealDetail;
  /** How many of the players who answered it got it right. */
  correctCount: number;
  /** How many missed it but were close enough to score some points. */
  closeCount?: number;
  answeredCount: number;
  /** Picks per public option — multiple choice, multi-select and true/false. */
  optionTallies: number[] | null;
  /**
   * Every answer the room gave, with no names on them — for drawing where the
   * pins landed and how the guesses spread. Only for the types that have
   * something to draw (pins, sliders, ranges, closest number).
   */
  responses?: Answer[];
}

/** Everything a screen needs to show an answer, sent only once it is due. */
export interface RevealDetail {
  /** Human-readable answer, already formatted for the question type. */
  label: string;
  /** Index into the public options, for highlighting a choice. Null if N/A. */
  correctIndex: number | null;
  /** MULTI_SELECT: every correct option, as indices into the public options. */
  correctIndices?: number[];
  correctOrder?: string[];
  /** SLIDER, RANGE and NUMBER: the band that scores in full. */
  correctRange?: [number, number];
  /** MATCH: each item and its partner. CATEGORIZE: each item and its group. */
  pairs?: [string, string][];
  /** PIN: the target, drawn on `image`. */
  pin?: PinTarget;
  image?: string;
  unit?: string;
  explanation?: string;
}

/**
 * How one player did on one question, published only once their match is
 * over. Until then nobody — not the player, not the room — is told whether an
 * answer was right.
 */
export interface SeatResult {
  /** They locked something in before their clock ran out. */
  answered: boolean;
  correct: boolean;
  points: number;
  /** What they gave, so the end-of-round review can show it beside the key. */
  answer: Answer | null;
}

/**
 * One player's seat, as published. This is what a player's own phone renders:
 * their question and their clock — and, once the match is over, how they did.
 *
 * Nothing on a seat says whether an answer was right while the match is still
 * being played. A player finds out at the end, all at once.
 */
export interface PublicSeat {
  playerId: string;
  status: LaneStatus;
  /** 1-based position in the round, clamped to the round's length. */
  questionNumber: number;
  /** How many of the round's questions this player is through. */
  completed: number;
  question: PublicQuestion | null;
  /** They are in on the question they are currently on. */
  answered: boolean;
  /**
   * One entry per question in the round, published once *both* players in
   * the match are through it — the end of the match. Null before that.
   */
  results: SeatResult[] | null;
  /** Points this round, published with `results` and not before. */
  roundPoints: number | null;
  timeLeft: number;
  timerDuration: number;
  timerPaused: boolean;
  revealSecondsLeft: number;
  revealReason: RevealReason | null;
}

/**
 * One match, as published.
 *
 * Every match is in the snapshot because the host desk and the projector both
 * draw the whole field, and because a player's own tab has to find their seat
 * in here to know which question they are on.
 */
export interface PublicLane {
  id: string;
  matchupId: string | null;
  /** A Redemption Table seat rather than a matchup. */
  redemption?: boolean;
  playerIds: string[];
  answeringIds: string[];
  /** The match as a whole: ANSWERING until every seat in it is through. */
  status: LaneStatus;
  /** Where the slower of the two players is, 1-based. */
  questionNumber: number;
  /** Questions both players are through. */
  completed: number;
  seats: PublicSeat[];
}

/** One category's likes, as the room sees them. */
export interface PublicCategoryLike {
  categoryId: string;
  name: string;
  icon: string;
  color: string;
  count: number;
  /** So a phone can show whether this player is one of them. */
  playerIds: string[];
}

/** The end-of-round vote on what to play next, as the room sees it. */
export interface PublicCategoryPoll {
  id: string;
  roundNumber: number;
  options: Category[];
  /** category id -> votes. */
  tallies: Record<string, number>;
  /** playerId -> category id, so a phone can show its own pick. */
  votes: Record<string, string>;
  totalVotes: number;
}

export interface BroadcastSnapshot {
  /** Bumped when the snapshot shape changes so a stale window can bow out. */
  version: number;
  updatedAt: number;
  /**
   * Identifies the host window that published this. Two host tabs in one
   * browser share a channel, and without this the projector would flip between
   * their two games.
   */
  hostId: string;

  phase: GamePhase;
  gamePin: string | null;
  gameName: string;
  /** The big screen's headline and the line under it, as the host set them. */
  broadcastTitle: string;
  broadcastSubtitle: string;

  roundNumber: number;
  totalRounds: number;
  /** The game runs a loser's bracket, so a first loss is not the end. */
  losersBracket: boolean;
  /** Rounds before the bracket, where nobody goes out. */
  qualifyingRounds: number;
  /** Round robin: no bracket, everybody plays everybody, highest total wins. */
  roundRobin: boolean;
  /**
   * Free-for-all: no opponents, every round ranked across the room, top three
   * earn a placement bonus, highest total wins. Optional because a host on a
   * build from before it sends none, and that means off.
   */
  freeForAll?: boolean;
  /**
   * Match play: a free-for-all played in matches of MATCH_ROUNDS categories,
   * best score across a match wins it. Optional for the same reason — a host
   * on a build from before it sends none, and that means off.
   */
  matchPlay?: boolean;
  /** Bots may sit in this game — for the remote's switch. */
  botsEnabled: boolean;
  /**
   * The host's theme, for every screen to paint itself in. Optional because a
   * host on a build from before themes sends none, and that means neon.
   */
  theme?: Theme;
  /**
   * The host's own seat is in the answer count. A host running the room from
   * a remote usually switches it off, and the remote needs to show which way
   * it is set.
   */
  hostAnswering: boolean;
  category: Category | null;
  wheelSpinning: boolean;
  /**
   * The slices on the wheel: every category still to be played.
   *
   * Sent so the room's screen and the players' phones can turn the same wheel
   * the host is turning, rather than watching an emoji. Which slice the spin
   * lands on is *not* in here — that is `category`, and it is published only
   * once the wheel has stopped.
   */
  wheelSlices: Category[];

  /* --- the room's question: the one the slowest player is still on --- */
  questionNumber: number;
  questionsInRound: number;
  question: PublicQuestion | null;
  /**
   * Every player is through the room's question. The screen says so — and
   * nothing more: the answer waits for the end of the round.
   */
  roomLockedIn: boolean;
  /** Longest a player still on the room's question has left on their clock. */
  timeLeft: number;
  timerDuration: number;
  /** Seconds the room's screen holds on a finished question before moving on. */
  revealSecondsLeft: number;
  autoAdvance: boolean;

  /**
   * How many matches are through the room's question, out of how many. A
   * match whose every player is away is in neither number: the room is not
   * waiting on it.
   */
  lanesCompleted: number;
  lanesInPlay: number;
  /** Every match, so both the desk and the room can see the field. */
  lanes: PublicLane[];

  /** Who is competing this round, and who is locked in on the room's
   * question. Never who got it right — that is for the end of the round. */
  activePlayerIds: string[];
  answeredPlayerIds: string[];

  /**
   * The round's answer key, published once the round is over and not a
   * moment before: every question, its answer, and how the room did on it.
   */
  roundReview: RoundReviewItem[] | null;
  /**
   * The answer to the room's question, published only while the host has
   * put it on the big screen — which they can do once the whole field the
   * room is waiting on is through it. Null otherwise.
   */
  roomAnswer: RoundReviewItem | null;

  players: PublicPlayer[];
  bracket: BracketRound[];
  /** Pairings for the round after this one, shown at the end of a round. */
  nextRoundMatchups: Matchup[] | null;
  championId: string | null;

  /** Likes on the categories this game has played. */
  categoryLikes: PublicCategoryLike[];
  /** The vote on what to play in future, open at the end of a round. */
  categoryPoll: PublicCategoryPoll | null;
}

/**
 * One thing a host's remote can ask the host window to do.
 *
 * Every one of these is a button the host already has on their own desk; the
 * remote is a second set of hands on the same game, not a second game. They
 * carry the value to set rather than "toggle", and the round they were
 * pressed in, so a tap sent from a screen a beat behind cannot flip a setting
 * back or skip a round nobody meant to skip.
 */
export type RemoteCommand =
  | { kind: "start-game" }
  | { kind: "add-bot" }
  | { kind: "set-losers-bracket"; enabled: boolean }
  | { kind: "set-qualifying-rounds"; rounds: number }
  | { kind: "set-round-robin"; enabled: boolean }
  | { kind: "set-free-for-all"; enabled: boolean }
  | { kind: "set-match-play"; enabled: boolean }
  | { kind: "set-bots"; enabled: boolean }
  | { kind: "set-theme"; theme: Theme }
  | { kind: "spin"; round: number }
  /** Put the round on a category the host chose, instead of spinning for it. */
  | { kind: "pick-category"; round: number; categoryId: string }
  | { kind: "start-round"; round: number }
  | { kind: "pause-all"; paused: boolean }
  | { kind: "add-time-all"; seconds: number }
  | { kind: "close-all" }
  | { kind: "lane-pause"; laneId: string; paused: boolean }
  | { kind: "lane-add-time"; laneId: string; seconds: number }
  | { kind: "lane-close"; laneId: string }
  | { kind: "advance-room" }
  /** Put the room's answer on the big screen, or take it down. */
  | { kind: "set-room-answer"; shown: boolean; questionNumber: number }
  | { kind: "end-round"; round: number }
  | { kind: "set-auto-advance"; enabled: boolean }
  | { kind: "set-host-answering"; enabled: boolean }
  | { kind: "next-round"; round: number }
  | { kind: "redraw-ballot" }
  /** Deal one latecomer, or every latecomer, into the game. */
  | { kind: "deal-in"; playerId: string }
  | { kind: "deal-in-all" }
  /** Send a latecomer away before they were ever dealt in. */
  | { kind: "turn-away"; playerId: string }
  /** The headline and the line under it on the big screen. Empty is the default. */
  | { kind: "set-broadcast-text"; title: string; subtitle: string }
  /** The host's own name and avatar, while the lobby is open. */
  | { kind: "set-host-player"; name: string; avatar: string }
  /** The host's own vote in the ballot on what to play next. */
  | { kind: "host-vote"; pollId: string; categoryId: string }
  /** The host's own like, or unlike, of a category this game has played. */
  | { kind: "host-like"; categoryId: string; liked: boolean }
  /** Mark a player away so the room stops waiting on them, or bring them back. */
  | { kind: "set-player-inactive"; playerId: string; inactive: boolean }
  /** Send a knocked-out player back into the bracket. */
  | { kind: "reinstate"; playerId: string }
  /** Stop the night where it stands and put the final places up. */
  | { kind: "end-game" }
  | { kind: "play-again" };

/** Messages on the host <-> broadcast channel. */
export type BroadcastMessage =
  | { type: "snapshot"; snapshot: BroadcastSnapshot }
  | { type: "host-heartbeat"; at: number; hostId: string }
  /* --- joining a room by PIN --- */
  // "Is anyone hosting this PIN?" A host that owns it answers with room-offer;
  // silence means there is no such room, which is what stops a typo from
  // conjuring an empty room of its own.
  | { type: "room-query"; pin: string; nonce: string }
  | {
      type: "room-offer";
      pin: string;
      nonce: string;
      hostId: string;
      gameName: string;
      /**
       * Whether a *new* player can get a seat: the lobby is open, or the
       * game is running and takes latecomers. False once the game is over.
       */
      open: boolean;
    }
  | {
      type: "player-join";
      pin: string;
      clientId: string;
      playerId: string;
      name: string;
      avatar: string;
      avatarColor?: string;
      avatarAccessory?: string;
      /**
       * `playerProof` of this player's rejoin code. On a first join it is what
       * the host stores against the seat; on a later one it is what gets them
       * back into it from a device that has nothing else to show.
       */
      rejoinProof?: string;
      /**
       * The code itself, so the host can read it back to a player who forgot
       * it. It adds nothing a watcher could use that the proof beside it does
       * not already give them, and the host only keeps it when it matches.
       */
      rejoinCode?: string;
    }
  | {
      type: "player-join-result";
      clientId: string;
      accepted: boolean;
      reason?: string;
      hostId: string;
      gameName: string;
      pin: string;
      /**
       * The seat the host actually sat them in. A player coming back with
       * their code is put back into the seat they already had, which is not
       * the player id the returning device generated for itself.
       */
      playerId?: string;
      /** True when this was a seat handed back rather than a new one opened. */
      rejoined?: boolean;
      /** True when the game had started: they are in the room, waiting to be dealt in. */
      benched?: boolean;
    }
  | { type: "player-answer"; pin: string; playerId: string; answer: Answer }
  // "I have read the answer, give me the next question." A player never has to
  // sit through the rest of their own reveal.
  | { type: "player-advance"; pin: string; playerId: string }
  | {
      type: "category-like";
      pin: string;
      playerId: string;
      categoryId: string;
      liked: boolean;
    }
  | {
      type: "category-vote";
      pin: string;
      playerId: string;
      pollId: string;
      categoryId: string;
    }
  | { type: "player-leave"; pin: string; playerId: string }
  /**
   * A host has taken this room back — possibly on a device that has never seen
   * it, and so with no idea which phone holds which seat. Every player tab
   * answers by asking for its seat again, which is what re-binds them and gets
   * their answers accepted rather than quietly dropped.
   */
  | { type: "host-reclaimed"; pin: string; hostId: string }
  // `hostId` names the host this display is following, so a host that is not
  // being watched does not light up its BROADCAST LIVE pill. Null while the
  // display has not latched onto anyone yet.
  /* --- the host's remote: a tablet running the round from the floor --- */
  /**
   * "I am the host, on another device." `signature` is `remoteSignature` of
   * the host password's proof, bound to this device's signed-in identity —
   * never the proof itself, which anybody reading the bus could reuse.
   */
  | {
      type: "remote-hello";
      pin: string;
      controllerId: string;
      label: string;
      signature: string;
      /**
       * The same signature made from other spellings of a typed password —
       * upper and lower case — so a tablet keyboard that did not capitalise
       * "L9YB4S" is not told the password is wrong. At most two.
       */
      alternates?: string[];
    }
  | { type: "remote-welcome"; pin: string; controllerId: string; hostId: string }
  /**
   * "password": the signature does not match this game's host password.
   * "unbound": this host window does not know the remote — it reloaded, or
   * the game was taken back on another device — and it should say hello again.
   */
  | {
      type: "remote-rejected";
      pin: string;
      controllerId: string;
      reason: "password" | "unbound";
    }
  | { type: "remote-heartbeat"; pin: string; controllerId: string }
  | {
      type: "remote-command";
      pin: string;
      controllerId: string;
      commandId: string;
      command: RemoteCommand;
    }
  | {
      type: "remote-ack";
      pin: string;
      controllerId: string;
      commandId: string;
      ok: boolean;
      /** Why a command was not carried out, in words for the remote's screen. */
      reason?: string;
    }
  | { type: "broadcast-hello"; hostId?: string | null }
  | { type: "broadcast-heartbeat"; at: number; hostId?: string | null };
