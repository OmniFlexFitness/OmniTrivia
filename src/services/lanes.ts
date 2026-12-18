import {
  Answer,
  AnswerRecord,
  GamePhase,
  GameState,
  LaneSeat,
  LaneStatus,
  MatchupLane,
  Player,
  Question,
  RevealReason,
} from "../types";
import { INACTIVE_AFTER_MISSES, REVEAL_DURATION, TIMER_DURATION } from "../constants";
import { answeringRoster, redemptionRoster, rosterForRound } from "./bracket";
import { gradeAnswer } from "./scoring";
import { questionSeconds } from "./questionTypes";

/**
 * Asynchronous matches.
 *
 * A round used to be one question, one clock and one room: nobody moved on
 * until the last person in the building had answered. That is the wrong shape
 * for a bracket, so a round now deals every matchup a *match* — and a match
 * deals every player in it a *seat*.
 *
 * The seat is the unit that moves. It holds the whole per-question state that
 * used to be global — which question, how long is left, whether the answer is
 * up — and it moves itself along the moment its own player is done with a
 * question. Nothing here reads another seat to decide anything, which is what
 * guarantees one player can be on the last question of the round while the
 * person they are playing is still on the first.
 *
 * Why the two players in a matchup are not kept in step: points are 100 for a
 * correct answer plus up to 150 for answering fast — 10 a second on a
 * fifteen-second question, scaled so a full clock is worth the same on every
 * type — and doubled on the round's last question, so answering fast
 * is already worth something, and making the fast answerer sit and wait for
 * their opponent spends the very thing they just earned. They are compared on
 * the points they finish the round with, not on the pace they got there at.
 *
 * Every function here is a pure state -> state transition, so the clock, the
 * host's buttons and a player's own answer all drive a seat through exactly
 * the same code.
 */

const CORRECT_BASE_POINTS = 100;
const TIME_BONUS_PER_SECOND = 10;
/**
 * The most the clock can be worth on any question. Ten a second on a
 * fifteen-second question is 150; a thirty-second puzzle pays five a second
 * so that taking your time on it is not worth twice what a quick true/false
 * is.
 */
const TIME_BONUS_FULL_CLOCK = TIME_BONUS_PER_SECOND * TIMER_DURATION;

/**
 * Points for one answer. `credit` is the share of the question it earned —
 * 1 for a right answer, 0 for a wrong one, something between for a near miss
 * on the types that pay for those.
 */
export const answerPoints = (
  credit: number,
  timeLeft: number,
  questionSecondsTotal: number,
  multiplier: number,
): number => {
  if (credit <= 0) return 0;
  const perSecond = TIME_BONUS_FULL_CLOCK / Math.max(1, questionSecondsTotal);
  return Math.round(
    credit * (CORRECT_BASE_POINTS + Math.max(0, timeLeft) * perSecond) * multiplier,
  );
};
/** What the last question of a round is worth, against an ordinary one. */
export const FINAL_QUESTION_MULTIPLIER = 2;

/**
 * Points multiplier for one question of a round.
 *
 * The last question of every round counts double — the base and the time
 * bonus both. It is the round's comeback: a player who is three answers
 * behind is never more than one great answer from back in it, and because
 * scores are hidden until a match is over, nobody in a match can be sure they
 * are safe, or sure they are beaten, until it is. Both players get the same
 * question at the same value, so it is the deficit that shrinks, not the
 * fairness. A one-question round has nothing to come back from, so it is
 * worth what it is worth.
 */
export const questionMultiplier = (
  questionIndex: number,
  questionCount: number,
): number =>
  questionCount > 1 && questionIndex === questionCount - 1
    ? FINAL_QUESTION_MULTIPLIER
    : 1;

/* ------------------------------------------------------------------ *
 * Reading a match
 * ------------------------------------------------------------------ */

/** The answers a match has taken for one of its questions, from both players. */
export const laneAnswers = (
  lane: MatchupLane,
  questionIndex: number,
): AnswerRecord[] => lane.answers[questionIndex] ?? [];

/** One player's seat in a match. */
export const seatFor = (
  lane: MatchupLane,
  playerId: string | null,
): LaneSeat | undefined =>
  playerId ? lane.seats.find((seat) => seat.playerId === playerId) : undefined;

/** The match a player is playing in, whether or not they are answering in it. */
export const laneForPlayer = (
  lanes: MatchupLane[],
  playerId: string | null,
): MatchupLane | undefined =>
  playerId ? lanes.find((lane) => lane.playerIds.includes(playerId)) : undefined;

/** A player's own seat, wherever in the field it is. */
export const seatForPlayer = (
  lanes: MatchupLane[],
  playerId: string | null,
): LaneSeat | undefined => {
  const lane = laneForPlayer(lanes, playerId);
  return lane ? seatFor(lane, playerId) : undefined;
};

/** What one player answered to a given question, if they answered it. */
export const answerBy = (
  lane: MatchupLane,
  playerId: string,
  questionIndex: number,
): AnswerRecord | undefined =>
  laneAnswers(lane, questionIndex).find(
    (record) => record.playerId === playerId,
  );

/**
 * Has this player finished with a given question?
 *
 * A seat counts as through a question the moment it stops taking an answer for
 * it — while the answer is in front of them, they are already done answering.
 */
export const seatHasCompleted = (
  seat: LaneSeat,
  questionIndex: number,
): boolean =>
  seat.status === LaneStatus.DONE ||
  seat.questionIndex > questionIndex ||
  (seat.questionIndex === questionIndex && seat.status === LaneStatus.REVEAL);

/** How many of the round's questions one player is through. */
export const seatCompletedCount = (
  seat: LaneSeat,
  questionsInRound: number,
): number => {
  if (seat.status === LaneStatus.DONE) return questionsInRound;
  return seat.questionIndex + (seat.status === LaneStatus.REVEAL ? 1 : 0);
};

/* ------------------------------------------------------------------ *
 * Players who have gone away
 *
 * A seat always moves itself, so a player who has stopped answering costs
 * their opponent nothing. What they used to cost was the room: the big screen
 * trails the slowest seat, and a phone left face-down on a table is the
 * slowest seat on every question — fifteen seconds of a full clock, each
 * time, with the host watching "1 still answering" and knowing nobody is.
 *
 * So a player can be *away* (`Player.inactive`). Their seat is still dealt,
 * still on its own clock and still scoreable — an answer brings them straight
 * back — but nothing that waits for the field waits for them.
 * ------------------------------------------------------------------ */

const NOBODY: ReadonlySet<string> = new Set();

/**
 * The players the room is not waiting on: everybody marked away.
 *
 * Empty when *every* seat in the round belongs to somebody away. Skipping
 * the whole field would run the round out from under a room that has all
 * looked up at once — there is nobody to move on for, so it waits as it
 * always did.
 */
export const awayIds = (state: GameState): ReadonlySet<string> =>
  awayFrom(state.players, state.lanes.flatMap((lane) => lane.seats));

/**
 * The rule itself, for any list of players and seats: shared with the
 * snapshot's copy (`publicAwayIds`) so every screen counts the room alike.
 *
 * Somebody who has left the game altogether is always skipped: their seat
 * can outlive them (a seat is dealt for the whole round), and a seat with no
 * player behind it would otherwise hold the room up on every question — it
 * can never be marked away, because there is no player left to mark.
 */
export const awayFrom = (
  players: ReadonlyArray<{ id: string; inactive?: boolean }>,
  seats: ReadonlyArray<{ playerId: string }>,
): ReadonlySet<string> => {
  const present = new Set(players.map((player) => player.id));
  const gone = new Set(
    seats.map((seat) => seat.playerId).filter((id) => !present.has(id)),
  );
  const inactive = players.filter((player) => player.inactive).map((player) => player.id);
  if (gone.size === 0 && inactive.length === 0) return NOBODY;

  const away = new Set([...gone, ...inactive]);
  // Everybody still here is away: nobody to move on for, so the room waits
  // on them as it always did. Never on the departed.
  return seats.some((seat) => !away.has(seat.playerId)) ? away : gone;
};

/**
 * Has the whole match finished with a question?
 *
 * Both players have to be through it. A match with nobody left answering in it
 * (a host who switched answering off, a bye where the one player is out) is
 * through everything, so the room never ends up waiting on an empty table.
 * Somebody in `away` is not waited on, wherever their seat has got to.
 */
export const laneHasCompleted = (
  lane: MatchupLane,
  questionIndex: number,
  away: ReadonlySet<string> = NOBODY,
): boolean =>
  lane.seats.every(
    (seat) => away.has(seat.playerId) || seatHasCompleted(seat, questionIndex),
  );

/** Is anybody at this table still being waited on at all? */
export const laneIsWaitedOn = (
  lane: MatchupLane,
  away: ReadonlySet<string> = NOBODY,
): boolean => lane.seats.some((seat) => !away.has(seat.playerId));

/** How far a match as a whole has got: where its slower player is. */
export const laneCompletedCount = (
  lane: MatchupLane,
  questionsInRound: number,
): number => {
  if (lane.seats.length === 0) return questionsInRound;
  return Math.min(
    ...lane.seats.map((seat) => seatCompletedCount(seat, questionsInRound)),
  );
};

/**
 * The match's status, derived from its seats rather than stored: a match is
 * still answering while anybody in it is, and done only when everybody is.
 */
export const laneStatus = (lane: MatchupLane): LaneStatus => {
  if (lane.seats.length === 0) return LaneStatus.DONE;
  if (lane.seats.every((seat) => seat.status === LaneStatus.DONE)) {
    return LaneStatus.DONE;
  }
  return lane.seats.some((seat) => seat.status === LaneStatus.ANSWERING)
    ? LaneStatus.ANSWERING
    : LaneStatus.REVEAL;
};

/**
 * True once every player in the field has finished with a question — every
 * player the room is waiting on, that is: anybody in `away` is left out.
 */
export const everyLaneCompleted = (
  lanes: MatchupLane[],
  questionIndex: number,
  away: ReadonlySet<string> = NOBODY,
): boolean =>
  lanes.length > 0 &&
  lanes.every((lane) => laneHasCompleted(lane, questionIndex, away));

/**
 * Every answer anyone has given to one question, for the room's tally.
 *
 * Players who have not reached the question yet hold nothing for it, so this
 * is naturally limited to those who have been through it — plus whoever is
 * already in on the question the room is waiting on.
 */
export const answersForQuestion = (
  lanes: MatchupLane[],
  questionIndex: number,
): AnswerRecord[] =>
  lanes.flatMap((lane) => laneAnswers(lane, questionIndex));

/* ------------------------------------------------------------------ *
 * Writing to a match
 * ------------------------------------------------------------------ */

const patchLane = (
  state: GameState,
  laneId: string,
  patch: Partial<MatchupLane>,
): GameState => ({
  ...state,
  lanes: state.lanes.map((lane) =>
    lane.id === laneId ? { ...lane, ...patch } : lane,
  ),
});

const patchSeat = (
  state: GameState,
  laneId: string,
  playerId: string,
  patch: Partial<LaneSeat>,
): GameState => ({
  ...state,
  lanes: state.lanes.map((lane) =>
    lane.id === laneId
      ? {
          ...lane,
          seats: lane.seats.map((seat) =>
            seat.playerId === playerId ? { ...seat, ...patch } : seat,
          ),
        }
      : lane,
  ),
});

/* ------------------------------------------------------------------ *
 * Drawing the matches
 * ------------------------------------------------------------------ */

const freshSeat = (
  playerId: string,
  playable: boolean,
  questionCount: number,
  firstQuestion: Question | undefined,
): LaneSeat => ({
  playerId,
  // A seat with nothing to answer is retired where it stands rather than
  // walked through the round on an empty clock.
  questionIndex: playable ? 0 : questionCount,
  status: playable ? LaneStatus.ANSWERING : LaneStatus.DONE,
  // Every question brings its own clock: a puzzle gets longer than a
  // true/false (see `questionSeconds`).
  timeLeft: questionSeconds(firstQuestion),
  questionDuration: questionSeconds(firstQuestion),
  timerPaused: false,
  revealSecondsLeft: REVEAL_DURATION,
  revealReason: null,
});

/**
 * One match per matchup for the round about to start, each with a seat per
 * player who is actually answering — and a seat on the Redemption Table for
 * everybody already out of the bracket.
 *
 * A Redemption Table seat is a match of one: same questions, same clock,
 * nobody across the table. One each rather than one shared table, so a
 * player's results land the moment *they* finish rather than when the slowest
 * person who also lost does.
 *
 * A game too small to have a bracket has nobody to be matched against, so it
 * gets a single match holding everyone — still one seat each, so a solo room
 * races itself rather than moving in lockstep.
 */
export const buildRoundLanes = (state: GameState): MatchupLane[] => {
  const round = state.bracket[state.currentRound - 1];
  const answering = new Set(
    answeringRoster(round, state.players, state.hostAnsweringEnabled),
  );
  const questionCount = state.questionsQueue.length;

  const pairings: {
    id: string;
    matchupId: string | null;
    playerIds: string[];
    redemption?: boolean;
  }[] = round
    ? [
        ...round.matchups.map((matchup) => ({
          id: matchup.id,
          matchupId: matchup.id,
          playerIds: matchup.playerBId
            ? [matchup.playerAId, matchup.playerBId]
            : [matchup.playerAId],
        })),
        // Only for players actually answering: a host who is running the room
        // rather than playing it gets no table, rather than an empty one that
        // the desk and the projector would count as a table in play.
        ...redemptionRoster(round, state.players)
          .filter((playerId) => answering.has(playerId))
          .map((playerId, index) => ({
            id: `r${state.currentRound}-x${index + 1}`,
            matchupId: null,
            playerIds: [playerId],
            redemption: true,
          })),
      ]
    : [
        {
          id: `r${state.currentRound}-open`,
          matchupId: null,
          playerIds: rosterForRound(undefined, state.players),
        },
      ];

  return pairings.map(({ id, matchupId, playerIds, redemption }) => {
    const answeringIds = playerIds.filter((playerId) => answering.has(playerId));

    return {
      id,
      matchupId,
      ...(redemption ? { redemption: true } : {}),
      playerIds,
      answeringIds,
      seats: answeringIds.map((playerId) =>
        freshSeat(playerId, questionCount > 0, questionCount, state.questionsQueue[0]),
      ),
      answers: [],
    };
  });
};

/* ------------------------------------------------------------------ *
 * Moving one seat along
 * ------------------------------------------------------------------ */

/**
 * What one closed question says about whether its player is still there.
 *
 * - An answer is somebody at their phone: back, and the count starts again.
 * - A question that ran out on the clock with nothing given counts towards
 *   away; INACTIVE_AFTER_MISSES of them in a row and the room stops waiting.
 * - A question the host closed says nothing either way. It was the desk that
 *   ended it, not the player who let it go.
 *
 * Bots are never away: they are the app's own players, and they answer.
 */
const presenceAfter = (
  player: Player,
  reason: RevealReason,
): Pick<Player, "inactive" | "missedInRow"> | Record<string, never> => {
  if (reason === "answered") return { inactive: false, missedInRow: 0 };
  if (reason !== "time" || player.isBot) return {};
  const missedInRow = (player.missedInRow ?? 0) + 1;
  return {
    missedInRow,
    inactive: player.inactive || missedInRow >= INACTIVE_AFTER_MISSES,
  };
};

/**
 * Mark one player away, or bring them back — the host's own call from the
 * desk, for the player who has visibly left or the one the count got wrong.
 *
 * Marking somebody away can be what lets the room move on: they may have
 * been the last seat it was waiting for. Bringing somebody back starts their
 * count from nothing, so they get the full run of misses before the room
 * gives up on them again.
 */
export const setPlayerInactive = (
  state: GameState,
  playerId: string,
  inactive: boolean,
): GameState => {
  const player = state.players.find((candidate) => candidate.id === playerId);
  if (!player || player.isBot || Boolean(player.inactive) === inactive) return state;

  return openBroadcastRevealIfDue({
    ...state,
    players: state.players.map((candidate) =>
      candidate.id === playerId
        ? { ...candidate, inactive, missedInRow: 0 }
        : candidate,
    ),
  });
};

/** Somebody did something at their phone: they are here. */
const markPresent = (state: GameState, playerId: string): GameState =>
  state.players.some(
    (player) => player.id === playerId && (player.inactive || player.missedInRow),
  )
    ? {
        ...state,
        players: state.players.map((player) =>
          player.id === playerId
            ? { ...player, inactive: false, missedInRow: 0 }
            : player,
        ),
      }
    : state;

/**
 * Close one player's question: bank their points and give them a short
 * "locked in" beat before the next one.
 *
 * The points are real from this moment — the host's desk and the bracket read
 * them — but the player is not told how the answer went. The published
 * snapshot keeps every verdict, and every score that would betray one, back
 * until the match is over (see `snapshot.ts`).
 *
 * Their opponent is not touched. They may be four questions behind or already
 * finished; either way this player's round carries on from here.
 */
export const closeSeatQuestion = (
  state: GameState,
  laneId: string,
  playerId: string,
  reason: RevealReason,
): GameState => {
  const lane = state.lanes.find((candidate) => candidate.id === laneId);
  const seat = lane ? seatFor(lane, playerId) : undefined;
  if (!lane || !seat || seat.status !== LaneStatus.ANSWERING) return state;

  const record = answerBy(lane, playerId, seat.questionIndex);
  const isCorrect = record?.isCorrect ?? false;
  const points = record?.points ?? 0;

  // Points land here, when the question closes — whether by an answer, the
  // clock or the host — so every way out of a question scores the same way.
  // Every point counts twice over: towards the night's total, and towards the
  // redemption prize. Redemption builds from the first round, in qualifying
  // and the bracket as much as on the Redemption Table, so it is a straight
  // count of the points somebody answered their way to all game — the win
  // bonus goes on the total only.
  const players = state.players.map((player) =>
    player.id === playerId
      ? {
          ...player,
          score: player.score + points,
          roundScore: player.roundScore + points,
          redemptionScore: (player.redemptionScore ?? 0) + points,
          lastAnswerCorrect: isCorrect,
          streak: isCorrect ? player.streak + 1 : 0,
          ...presenceAfter(player, record ? "answered" : reason),
        }
      : player,
  );

  return openBroadcastRevealIfDue(
    patchSeat({ ...state, players }, laneId, playerId, {
      status: LaneStatus.REVEAL,
      timerPaused: false,
      revealSecondsLeft: REVEAL_DURATION,
      revealReason: reason,
    }),
  );
};

/**
 * Leave a player's "locked in" beat: their next question, or the end of their
 * round.
 *
 * Called by the beat running out and by the player themselves tapping
 * through. They are the same transition on purpose — a player who is ready
 * should never be made to sit out the rest of it.
 */
export const advanceSeat = (
  state: GameState,
  laneId: string,
  playerId: string,
): GameState => {
  const lane = state.lanes.find((candidate) => candidate.id === laneId);
  const seat = lane ? seatFor(lane, playerId) : undefined;
  if (!lane || !seat || seat.status !== LaneStatus.REVEAL) return state;

  const questionCount = state.questionsQueue.length;
  const nextIndex = seat.questionIndex + 1;
  const hasMore = nextIndex < questionCount;
  const seconds = questionSeconds(state.questionsQueue[nextIndex]);

  return patchSeat(state, laneId, playerId, {
    // A finished seat parks on the round's length, so it reads as through
    // every question rather than stuck on the last one.
    questionIndex: hasMore ? nextIndex : questionCount,
    status: hasMore ? LaneStatus.ANSWERING : LaneStatus.DONE,
    timeLeft: seconds,
    questionDuration: seconds,
    timerPaused: false,
    revealSecondsLeft: REVEAL_DURATION,
    revealReason: null,
  });
};

/**
 * A player has locked in and wants the next question now.
 *
 * This is the whole point of the format from a player's side, so it is a first
 * class transition rather than a shortcut: find their seat wherever it is and
 * move it on.
 */
export const advancePlayerNow = (
  state: GameState,
  playerId: string,
): GameState => {
  if (state.phase !== GamePhase.PLAYING) return state;
  const lane = state.lanes.find((candidate) =>
    candidate.seats.some((seat) => seat.playerId === playerId),
  );
  // A tap on NEXT is a player at their phone, whatever the clock said about
  // the question before it.
  return lane ? advanceSeat(markPresent(state, playerId), lane.id, playerId) : state;
};

/**
 * A player has left the game mid-round: retire their seat at every table, so
 * neither the room's screen nor the end of the round waits on it. Nothing is
 * scored for the question they were on, the same as an early finish.
 */
export const retirePlayerSeats = (state: GameState, playerId: string): GameState =>
  state.lanes.reduce(
    (next, lane) =>
      lane.seats.some(
        (seat) => seat.playerId === playerId && seat.status !== LaneStatus.DONE,
      )
        ? retireSeat(next, lane.id, playerId)
        : next,
    state,
  );

/** Take a seat out of the round — its player is no longer answering. */
const retireSeat = (
  state: GameState,
  laneId: string,
  playerId: string,
): GameState =>
  openBroadcastRevealIfDue(
    patchSeat(state, laneId, playerId, {
      status: LaneStatus.DONE,
      questionIndex: state.questionsQueue.length,
      timerPaused: false,
      revealReason: null,
    }),
  );

/**
 * Record one answer, and close the question it answers on the spot.
 *
 * There is nothing to wait for: the player has answered, so they have earned
 * their points — which they will hear about when the match is over — and
 * their opponent's pace is their own business. This is the line that makes a
 * round asynchronous all the way down to the individual.
 */
export const recordLaneAnswer = (
  state: GameState,
  playerId: string,
  answer: Answer,
): GameState => {
  if (state.phase !== GamePhase.PLAYING) return state;

  const lane = state.lanes.find((candidate) =>
    candidate.answeringIds.includes(playerId),
  );
  const seat = lane ? seatFor(lane, playerId) : undefined;
  // Eliminated players, spectators and a host who has switched answering off
  // can watch, but they cannot score.
  if (!lane || !seat || seat.status !== LaneStatus.ANSWERING) return state;

  const question: Question | undefined = state.questionsQueue[seat.questionIndex];
  if (!question) return state;

  const existing = laneAnswers(lane, seat.questionIndex);
  if (existing.some((record) => record.playerId === playerId)) return state;

  const grade = gradeAnswer(question, answer);
  const multiplier = questionMultiplier(
    seat.questionIndex,
    state.questionsQueue.length,
  );
  const record: AnswerRecord = {
    playerId,
    answer,
    isCorrect: grade.correct,
    // A near miss on a slider, a pin or a closest-number question still
    // earns its share; everything else is all or nothing.
    points: answerPoints(
      grade.credit,
      seat.timeLeft,
      questionSeconds(question),
      multiplier,
    ),
    timeLeft: seat.timeLeft,
  };

  const answers = [...lane.answers];
  answers[seat.questionIndex] = [...existing, record];

  return closeSeatQuestion(
    patchLane(state, lane.id, { answers }),
    lane.id,
    playerId,
    "answered",
  );
};

/**
 * Re-read who each match is waiting on, after the host takes themselves in or
 * out of the answer count mid-round.
 *
 * A seat whose player has stopped answering is retired: it stops holding the
 * room's screen up. It does not come back if the host toggles again — the next
 * round deals fresh seats.
 */
export const syncLaneRosters = (state: GameState): GameState => {
  if (state.phase !== GamePhase.PLAYING) return state;

  const roster = new Set(
    answeringRoster(
      state.bracket[state.currentRound - 1],
      state.players,
      state.hostAnsweringEnabled,
    ),
  );

  let next: GameState = {
    ...state,
    lanes: state.lanes.map((lane) => ({
      ...lane,
      answeringIds: lane.playerIds.filter((playerId) => roster.has(playerId)),
    })),
  };

  for (const lane of next.lanes) {
    for (const seat of lane.seats) {
      if (seat.status === LaneStatus.DONE) continue;
      if (roster.has(seat.playerId)) continue;
      next = retireSeat(next, lane.id, seat.playerId);
    }
  }

  return next;
};

/* ------------------------------------------------------------------ *
 * Host controls
 *
 * The host acts on a table — both seats at it — because that is the unit they
 * can see from the desk. Underneath, each seat is still moved on its own.
 * ------------------------------------------------------------------ */

/** Stop a whole table's clocks and close each player's question where it stands. */
export const closeLaneQuestion = (
  state: GameState,
  laneId: string,
  reason: RevealReason = "host",
): GameState => {
  const lane = state.lanes.find((candidate) => candidate.id === laneId);
  if (!lane) return state;

  return lane.seats.reduce(
    (next, seat) =>
      seat.status === LaneStatus.ANSWERING
        ? closeSeatQuestion(next, laneId, seat.playerId, reason)
        : next,
    state,
  );
};

/** Hold, or release, every clock at one table. */
export const setLanePaused = (
  state: GameState,
  laneId: string,
  paused: boolean,
): GameState => ({
  ...state,
  lanes: state.lanes.map((lane) =>
    lane.id === laneId
      ? {
          ...lane,
          seats: lane.seats.map((seat) =>
            seat.status === LaneStatus.ANSWERING
              ? { ...seat, timerPaused: paused }
              : seat,
          ),
        }
      : lane,
  ),
});

/** Give every live clock at one table more time. */
export const addLaneSeconds = (
  state: GameState,
  laneId: string,
  seconds: number,
): GameState => ({
  ...state,
  lanes: state.lanes.map((lane) => {
    if (lane.id !== laneId) return lane;

    return {
      ...lane,
      seats: lane.seats.map((seat) => {
        if (seat.status !== LaneStatus.ANSWERING) return seat;
        const timeLeft = Math.max(1, seat.timeLeft + seconds);
        return {
          ...seat,
          timeLeft,
          // Stretch the question's own clock with it, so the bars and the ring
          // measure against what the player was actually given rather than
          // sitting pinned at full while the number counts past it.
          questionDuration: Math.max(seat.questionDuration, timeLeft),
        };
      }),
    };
  }),
});

/** Is anybody at this table still on a running clock? */
export const laneIsRunning = (lane: MatchupLane): boolean =>
  lane.seats.some(
    (seat) => seat.status === LaneStatus.ANSWERING && !seat.timerPaused,
  );

/**
 * End the round where it stands, for every table at once.
 *
 * Points are banked when a player answers, not when the round ends, so the
 * scoreboard at this instant already *is* the result — this only has to stop
 * the clocks and retire the seats that are still on them.
 *
 * Which is why an unfinished question is not closed as a missed one. Closing a
 * seat scores it: a question nobody got the chance to answer would be recorded
 * as a wrong answer, break that player's streak and count against them in a
 * matchup they were never given the time to lose. It is not their miss. Their
 * round simply stopped, and it stopped on the points they had earned.
 *
 * The room's screen is settled at the same time; the round is over and the
 * results are what comes next.
 */
export const stopRoundInPlace = (state: GameState): GameState => {
  if (state.phase !== GamePhase.PLAYING) return state;

  return {
    ...retireOpenSeats(state),
    broadcastRevealing: false,
    broadcastRevealSecondsLeft: 0,
    broadcastAnswerShown: false,
  };
};

/**
 * Retire every seat still in the round, without scoring what it was on.
 *
 * The other way a round ends with a seat still open: everybody the room was
 * waiting on is through, and the only clocks left belong to players who are
 * away. Their round stops where it stands, on the same terms as an early
 * finish from the desk — nothing they did not get to is held against them.
 */
export const retireOpenSeats = (state: GameState): GameState => {
  if (
    state.lanes.every((lane) =>
      lane.seats.every((seat) => seat.status === LaneStatus.DONE),
    )
  ) {
    return state;
  }

  const questionCount = state.questionsQueue.length;

  return {
    ...state,
    lanes: state.lanes.map((lane) => ({
      ...lane,
      seats: lane.seats.map((seat) =>
        seat.status === LaneStatus.DONE
          ? seat
          : {
              ...seat,
              status: LaneStatus.DONE,
              // A finished seat parks on the round's length, the same as one
              // that played every question, so every count of the field reads
              // the round as through rather than stalled part-way.
              questionIndex: questionCount,
              timerPaused: false,
              revealReason: null,
            },
      ),
    })),
  };
};

/* ------------------------------------------------------------------ *
 * The room's screen
 *
 * The projector trails the field instead of driving it. It shows whichever
 * question the slowest player is still working on, which is what keeps it safe
 * to look at: nobody can see a question they have not reached on the big
 * screen, and the answer only goes up once everyone is through it.
 * ------------------------------------------------------------------ */

/** The question the room is on, clamped to the round. */
export const broadcastIndex = (state: GameState): number =>
  Math.max(
    0,
    Math.min(state.broadcastQuestionIndex, state.questionsQueue.length - 1),
  );

/**
 * Tell the room everyone is locked in, if the last player has just cleared the
 * question the projector is showing. (The answer itself waits for the end of
 * the round; this only marks that nobody is left on the question.)
 *
 * This runs off the back of a seat closing rather than off the clock, so the
 * big screen turns over the moment the field is through rather than up to a
 * second later with an empty countdown sitting at zero.
 */
export const openBroadcastRevealIfDue = (state: GameState): GameState => {
  if (state.phase !== GamePhase.PLAYING) return state;
  if (state.broadcastRevealing || state.questionsQueue.length === 0) return state;

  const index = broadcastIndex(state);
  if (!everyLaneCompleted(state.lanes, index, awayIds(state))) return state;

  return {
    ...state,
    broadcastQuestionIndex: index,
    broadcastRevealing: true,
    broadcastRevealSecondsLeft: REVEAL_DURATION,
  };
};

/** Move the room's screen to the next question. */
export const advanceBroadcast = (state: GameState): GameState => {
  const nextIndex = state.broadcastQuestionIndex + 1;
  if (nextIndex >= state.questionsQueue.length) {
    // Nothing left to move on to; the answer stays up until the round wraps.
    return { ...state, broadcastRevealSecondsLeft: 0 };
  }

  return {
    ...state,
    broadcastQuestionIndex: nextIndex,
    broadcastRevealing: false,
    broadcastRevealSecondsLeft: REVEAL_DURATION,
    broadcastAnswerShown: false,
  };
};

/**
 * Can the room's answer go up on the big screen right now? Only once every
 * player the room is waiting on is through the question it is showing —
 * the same moment it says "everyone is locked in" — so the answer never
 * reaches a player still working on it. Somebody away may still be on it;
 * the room has stopped waiting for them, and an answer brings them back.
 */
export const roomAnswerAvailable = (state: GameState): boolean =>
  state.phase === GamePhase.PLAYING &&
  state.broadcastRevealing &&
  state.questionsQueue.length > 0 &&
  everyLaneCompleted(state.lanes, broadcastIndex(state), awayIds(state));

/**
 * Put the answer to the room's question on the big screen, or take it down.
 * The host's call, from the desk or the remote. While it is up the screen
 * holds there, whatever auto-advance says: an answer the room has three
 * seconds to read is not worth putting up.
 */
export const setBroadcastAnswerShown = (
  state: GameState,
  shown: boolean,
): GameState => {
  if (!shown) {
    return state.broadcastAnswerShown ? { ...state, broadcastAnswerShown: false } : state;
  }
  if (!roomAnswerAvailable(state) || state.broadcastAnswerShown) return state;
  return { ...state, broadcastAnswerShown: true };
};

const tickBroadcast = (state: GameState): GameState => {
  if (state.questionsQueue.length === 0) return state;
  if (!state.broadcastRevealing) return openBroadcastRevealIfDue(state);

  // Auto-advance off means the room's screen holds until the host clicks on,
  // and so does an answer the host has put up for the room to read.
  if (!state.autoAdvance || state.broadcastAnswerShown) return state;

  const revealSecondsLeft = state.broadcastRevealSecondsLeft - 1;
  return revealSecondsLeft > 0
    ? { ...state, broadcastRevealSecondsLeft: revealSecondsLeft }
    : advanceBroadcast({ ...state, broadcastRevealSecondsLeft: 0 });
};

/* ------------------------------------------------------------------ *
 * The clock
 * ------------------------------------------------------------------ */

/**
 * One second, applied to every seat and then to the room's screen.
 *
 * A single interval drives all of them: each seat keeps its own numbers, so
 * they run independently without needing a timer each.
 */
export const tickRound = (state: GameState): GameState => {
  if (state.phase !== GamePhase.PLAYING) return state;

  let next = state;

  for (const lane of state.lanes) {
    for (const { playerId } of lane.seats) {
      const seat = next.lanes
        .find((candidate) => candidate.id === lane.id)
        ?.seats.find((candidate) => candidate.playerId === playerId);
      if (!seat) continue;

      if (seat.status === LaneStatus.ANSWERING) {
        if (seat.timerPaused) continue;
        const timeLeft = seat.timeLeft - 1;
        next = patchSeat(next, lane.id, playerId, {
          timeLeft: Math.max(0, timeLeft),
        });
        if (timeLeft <= 0) {
          next = closeSeatQuestion(next, lane.id, playerId, "time");
        }
        continue;
      }

      if (seat.status === LaneStatus.REVEAL) {
        const revealSecondsLeft = seat.revealSecondsLeft - 1;
        next = patchSeat(next, lane.id, playerId, {
          revealSecondsLeft: Math.max(0, revealSecondsLeft),
        });
        // A seat always advances itself. Waiting on the host here would put
        // the whole field back on one pace, which is the thing seats exist to
        // undo — and the player can skip ahead of this countdown anyway.
        if (revealSecondsLeft <= 0) next = advanceSeat(next, lane.id, playerId);
      }
    }
  }

  return tickBroadcast(next);
};

/**
 * The round is over once every player is through it *and* the room has seen
 * the last answer — the projector runs a question or so behind the field, and
 * cutting to the results while it is still catching up would rob the room of
 * the endings it has been waiting on.
 */
export const roundIsComplete = (state: GameState): boolean => {
  if (state.phase !== GamePhase.PLAYING) return false;
  // No matches at all means nobody is playing this round; there is nothing for
  // the room's screen to catch up on either.
  if (state.lanes.length === 0) return true;
  // Everybody the room is waiting on has to be done. A seat whose player is
  // away does not hold the round open; it is retired when the round is
  // settled (`retireOpenSeats`).
  const away = awayIds(state);
  const stillPlaying = state.lanes.some((lane) =>
    lane.seats.some(
      (seat) => seat.status !== LaneStatus.DONE && !away.has(seat.playerId),
    ),
  );
  if (stillPlaying) return false;
  if (state.questionsQueue.length === 0) return true;

  return (
    state.broadcastRevealing &&
    state.broadcastQuestionIndex >= state.questionsQueue.length - 1 &&
    state.broadcastRevealSecondsLeft <= 0
  );
};
