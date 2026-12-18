/**
 * The round engine, driven the way a room drives it.
 *
 * This imports the app's own services rather than a copy of them, so what it
 * proves is what ships: two players in one matchup answering at completely
 * different speeds, neither ever waiting on the other, and a projector that
 * still refuses to show an answer while anybody could still be looking at the
 * question.
 *
 * Run it with `node scripts/check-round-pacing.mjs`.
 */
import "./dom-stub";
import {
  GamePhase,
  GameMode,
  GameState,
  LaneStatus,
  Player,
  Question,
  QuestionType,
} from "../../src/types";
import {
  INACTIVE_AFTER_MISSES,
  REVEAL_DURATION,
  TIMER_DURATION,
} from "../../src/constants";
import {
  FINAL_QUESTION_MULTIPLIER,
  advanceBroadcast,
  advancePlayerNow,
  awayFrom,
  awayIds,
  buildRoundLanes,
  closeLaneQuestion,
  laneStatus,
  questionMultiplier,
  recordLaneAnswer,
  retireOpenSeats,
  retirePlayerSeats,
  roundIsComplete,
  seatForPlayer,
  setBroadcastAnswerShown,
  setPlayerInactive,
  stopRoundInPlace,
  tickRound,
} from "../../src/services/lanes";
import { buildSnapshot, publicAwayIds } from "../../src/services/snapshot";
import { parseImportDataWithReport } from "../../src/services/importService";
import {
  playableRounds,
  unplayableReason,
} from "../../src/services/questionQuality";
import { buildNextRound, byeCounts, resolveRound } from "../../src/services/bracket";
import {
  applyCategoryLike,
  applyCategoryVote,
  buildCategoryPoll,
} from "../../src/services/preferences";
import { readCategoryPool } from "../../src/services/categoryPool";
import {
  readCategoryInsights,
  recordBallot,
  recordCategoryLike,
  recordCategoryVote,
} from "../../src/services/insights";

let failures = 0;

const check = (label: string, passed: boolean, detail = ""): void => {
  console.log(`${passed ? "ok  " : "FAIL"} ${label}${detail ? ` — ${detail}` : ""}`);
  if (!passed) failures += 1;
};

const player = (id: string, name: string): Player => ({
  id,
  name,
  avatar: "🐼",
  score: 0,
  roundScore: 0,
  isBot: false,
  streak: 0,
});

const question = (n: number): Question => ({
  id: `q${n}`,
  category: "Science",
  text: `Question ${n}?`,
  options: ["right", "wrong", "also wrong", "no"],
  correctIndex: 0,
  type: QuestionType.MULTIPLE_CHOICE,
});

const players = [
  player("p1", "Ada"),
  player("p2", "Bo"),
  player("p3", "Cy"),
  player("p4", "Di"),
];

const questions = [question(1), question(2), question(3)];

const baseState = (): GameState => {
  const state: GameState = {
    phase: GamePhase.PLAYING,
    mode: GameMode.STANDARD,
    players,
    currentPlayerId: "p1",
    isHost: true,
    gamePin: "1234",
    gameName: "Probe Night",
    clientPin: null,
    clientPlayerId: null,
    joining: false,
    joinError: null,
    totalRounds: 3,
    questionsPerRound: questions.length,
    roundsConfig: [
      {
        roundNumber: 1,
        category: {
          id: "science",
          name: "Science",
          icon: "🧬",
          color: "bg-green-500",
        },
        questions,
      },
    ],
    currentRound: 1,
    questionsQueue: questions,
    usedCategories: [],
    selectedCategory: "science",
    // A fixed draw rather than the shuffled one, so the two players this probe
    // reasons about are actually in the same matchup every run.
    bracket: [
      {
        roundNumber: 1,
        matchups: [
          {
            id: "r1-m1",
            roundNumber: 1,
            playerAId: "p1",
            playerBId: "p2",
            winnerId: null,
            scoreA: null,
            scoreB: null,
            tiebreak: null,
          },
          {
            id: "r1-m2",
            roundNumber: 1,
            playerAId: "p3",
            playerBId: "p4",
            winnerId: null,
            scoreA: null,
            scoreB: null,
            tiebreak: null,
          },
        ],
        resolved: false,
      },
    ],
    championId: null,
    lanes: [],
    broadcastQuestionIndex: 0,
    broadcastRevealing: false,
    broadcastRevealSecondsLeft: REVEAL_DURATION,
    autoAdvance: true,
    hostAnsweringEnabled: true,
    wheelSpinning: false,
    categoryRevealed: true,
    categoryLikes: [],
    categoryPoll: null,
    loading: false,
    error: null,
    contentWarning: null,
    initialPin: null,
    roomWarning: null,
  };

  return { ...state, lanes: buildRoundLanes(state) };
};

const seat = (state: GameState, playerId: string) =>
  seatForPlayer(state.lanes, playerId);

/* ------------------------------------------------------------------ *
 * 1. One player answering does not move, or hold up, anybody else
 * ------------------------------------------------------------------ */

let state = baseState();

check(
  "a round deals one seat per player",
  state.lanes.length === 2 &&
    state.lanes.every((lane) => lane.seats.length === 2),
  `${state.lanes.length} matches, ${state.lanes.flatMap((l) => l.seats).length} seats`,
);

// Ada answers question one immediately; Bo, at the same table, does nothing.
state = recordLaneAnswer(state, "p1", 0);

check(
  "answering closes that player's own question at once",
  seat(state, "p1")?.status === LaneStatus.REVEAL,
  `Ada is ${seat(state, "p1")?.status}`,
);
check(
  "the opponent at the same table is untouched",
  seat(state, "p2")?.status === LaneStatus.ANSWERING &&
    seat(state, "p2")?.questionIndex === 0 &&
    seat(state, "p2")?.timeLeft === TIMER_DURATION,
  `Bo is ${seat(state, "p2")?.status} on Q${(seat(state, "p2")?.questionIndex ?? 0) + 1} with ${seat(state, "p2")?.timeLeft}s`,
);
check(
  "points land as soon as the question closes",
  state.players.find((p) => p.id === "p1")?.roundScore ===
    100 + TIMER_DURATION * 10,
  `Ada has ${state.players.find((p) => p.id === "p1")?.roundScore}`,
);

// ...and she takes the next question without waiting out the reveal.
state = advancePlayerNow(state, "p1");

check(
  "a player can take the next question immediately",
  seat(state, "p1")?.status === LaneStatus.ANSWERING &&
    seat(state, "p1")?.questionIndex === 1,
  `Ada is on Q${(seat(state, "p1")?.questionIndex ?? 0) + 1}`,
);
check(
  "her opponent is still on question one",
  seat(state, "p2")?.questionIndex === 0,
);

/* ------------------------------------------------------------------ *
 * 2. The fast player runs away with it, and the projector does not follow
 * ------------------------------------------------------------------ */

state = advancePlayerNow(recordLaneAnswer(state, "p1", 0), "p1");
state = recordLaneAnswer(state, "p1", 0);

check(
  "one player can finish the round while the other is on question one",
  seat(state, "p1")?.status === LaneStatus.REVEAL &&
    seat(state, "p1")?.questionIndex === 2 &&
    seat(state, "p2")?.questionIndex === 0,
);
check(
  "the big screen is still holding question one",
  state.broadcastQuestionIndex === 0 && !state.broadcastRevealing,
);

const midRound = buildSnapshot(state, "host-probe");
check(
  "no seat is told how any answer went while its match is still being played",
  midRound.lanes
    .flatMap((lane) => lane.seats)
    .every((published) => published.results === null && published.roundPoints === null),
);
check(
  "a live score is not published mid-match either — it would be a verdict",
  state.players.find((p) => p.id === "p1")!.roundScore > 0 &&
    midRound.players.find((p) => p.id === "p1")?.roundScore === 0 &&
    midRound.players.find((p) => p.id === "p1")?.score === 0,
  `host has ${state.players.find((p) => p.id === "p1")?.roundScore}, room sees ${midRound.players.find((p) => p.id === "p1")?.roundScore}`,
);
check(
  "the room is not handed an answer key mid-round",
  midRound.roundReview === null && !midRound.roomLockedIn,
);
check(
  "nothing in the published round carries an answer",
  !JSON.stringify(midRound).includes('"correctIndex"') &&
    !JSON.stringify(midRound).includes('"reveal"'),
);
check(
  "the faster player's seat carries a later question than the slower one's",
  (midRound.lanes[0].seats.find((s) => s.playerId === "p1")?.questionNumber ?? 0) >
    (midRound.lanes[0].seats.find((s) => s.playerId === "p2")?.questionNumber ?? 0),
);

/* ------------------------------------------------------------------ *
 * 3. Answering sooner is worth more
 * ------------------------------------------------------------------ */

let scoring = baseState();
scoring = tickRound(tickRound(tickRound(scoring))); // three seconds pass
scoring = recordLaneAnswer(scoring, "p3", 0); // Cy answers on 12s
scoring = tickRound(tickRound(tickRound(tickRound(tickRound(scoring)))));
scoring = recordLaneAnswer(scoring, "p4", 0); // Di answers later

const cy = scoring.players.find((p) => p.id === "p3")?.roundScore ?? 0;
const di = scoring.players.find((p) => p.id === "p4")?.roundScore ?? 0;
check("a quicker correct answer scores more", cy > di, `${cy} vs ${di}`);

/* ------------------------------------------------------------------ *
 * 4. A timed-out clock still closes one seat, and only that seat
 * ------------------------------------------------------------------ */

let timeout = baseState();
timeout = recordLaneAnswer(timeout, "p1", 0);
for (let i = 0; i < TIMER_DURATION; i++) timeout = tickRound(timeout);

check(
  "a clock running out closes that seat on its own",
  seat(timeout, "p2")?.status !== LaneStatus.ANSWERING,
  `Bo is ${seat(timeout, "p2")?.status}`,
);
check(
  "a missed question scores nothing",
  timeout.players.find((p) => p.id === "p2")?.roundScore === 0,
);

/* ------------------------------------------------------------------ *
 * 5. The round ends only once the room has seen the last answer
 * ------------------------------------------------------------------ */

let toEnd = baseState();
for (const id of ["p1", "p2", "p3", "p4"]) {
  for (let q = 0; q < questions.length; q++) {
    toEnd = recordLaneAnswer(toEnd, id, 0);
    toEnd = advancePlayerNow(toEnd, id);
  }
}

check(
  "every seat is done once everyone has answered everything",
  toEnd.lanes.every((lane) => laneStatus(lane) === LaneStatus.DONE),
);
check(
  "the round is not over while the projector is still catching up",
  !roundIsComplete(toEnd),
);

let guard = 0;
while (!roundIsComplete(toEnd) && guard < 200) {
  toEnd = tickRound(toEnd);
  guard += 1;
}
check("the round ends once the big screen has caught up", roundIsComplete(toEnd));

/* ------------------------------------------------------------------ *
 * 5a. The verdicts arrive at the end of the match, all at once
 * ------------------------------------------------------------------ */

// One table finishes; the other has not started.
let oneDone = baseState();
for (const id of ["p1", "p2"]) {
  for (let q = 0; q < questions.length; q++) {
    oneDone = recordLaneAnswer(oneDone, id, q === 1 ? 1 : 0); // Q2 wrong
    oneDone = advancePlayerNow(oneDone, id);
  }
}
const oneDoneSnapshot = buildSnapshot(oneDone, "host-probe");
const finishedSeat = oneDoneSnapshot.lanes
  .find((lane) => lane.id === "r1-m1")
  ?.seats.find((published) => published.playerId === "p1");
const liveSeat = oneDoneSnapshot.lanes
  .find((lane) => lane.id === "r1-m2")
  ?.seats.find((published) => published.playerId === "p3");

check(
  "a finished match publishes every verdict in it",
  finishedSeat?.results?.length === questions.length &&
    finishedSeat.results.map((r) => r.correct).join(",") === "true,false,true",
  finishedSeat?.results?.map((r) => (r.correct ? "✓" : "✕")).join(" ") ?? "nothing",
);
check(
  "and its points",
  (finishedSeat?.roundPoints ?? 0) > 0 &&
    finishedSeat?.roundPoints ===
      oneDoneSnapshot.players.find((p) => p.id === "p1")?.roundScore,
);
check(
  "while the match beside it, still playing, is told nothing",
  liveSeat?.results === null,
);
check(
  "and the answer key still waits for the whole round",
  oneDoneSnapshot.roundReview === null,
);

const endSnapshot = buildSnapshot(
  { ...toEnd, phase: GamePhase.ROUND_END },
  "host-probe",
);
check(
  "the answer key goes up once the round is over",
  endSnapshot.roundReview?.length === questions.length &&
    endSnapshot.roundReview.every(
      (item) => item.reveal.label === "right" && item.correctCount === 4,
    ),
);

/* ------------------------------------------------------------------ *
 * 6. Host controls reach every seat at a table, and no others
 * ------------------------------------------------------------------ */

let desk = baseState();
desk = closeLaneQuestion(desk, "r1-m1", "host");

check(
  "revealing a table closes both of its seats",
  seat(desk, "p1")?.status === LaneStatus.REVEAL &&
    seat(desk, "p2")?.status === LaneStatus.REVEAL,
);
check(
  "the table beside it carries on",
  seat(desk, "p3")?.status === LaneStatus.ANSWERING &&
    seat(desk, "p4")?.status === LaneStatus.ANSWERING,
);

/* ------------------------------------------------------------------ *
 * 6a. Ending the round where it stands
 *
 * The host can stop a round with matches still running — a table that has gone
 * quiet, a player who has walked off, a room that has to move on. What that
 * must not do is invent a result. A round is scored continuously, so the
 * scoreboard at the moment it is stopped already is the result; the questions
 * nobody reached are simply not played, and an unanswered one is not a miss.
 * ------------------------------------------------------------------ */

let cut = baseState();
// One table plays a question through; the other has not answered anything.
cut = recordLaneAnswer(cut, "p1", 0);
cut = recordLaneAnswer(cut, "p2", 1);

const scoresBeforeCut = cut.players.map((player) => player.roundScore);
const streakBeforeCut = cut.players.find((p) => p.id === "p1")?.streak ?? 0;

cut = stopRoundInPlace(cut);

check(
  "ending the round early leaves every seat done",
  cut.lanes.every((lane) => laneStatus(lane) === LaneStatus.DONE),
);
check(
  "the projector is not left holding a question open",
  !cut.broadcastRevealing && cut.broadcastRevealSecondsLeft === 0,
);
check(
  "stopping a round changes nobody's score",
  cut.players.every(
    (player, index) => player.roundScore === scoresBeforeCut[index],
  ),
  cut.players.map((p) => `${p.id}:${p.roundScore}`).join(" "),
);
check(
  "a question nobody was given time to answer is not counted as a miss",
  // p3 and p4 never answered anything and are still on nothing; p1 answered
  // correctly and keeps the streak that earned.
  cut.players.find((p) => p.id === "p3")?.roundScore === 0 &&
    cut.players.find((p) => p.id === "p3")?.lastAnswerCorrect === undefined &&
    (cut.players.find((p) => p.id === "p1")?.streak ?? 0) === streakBeforeCut,
);
check(
  "a seat stopped part-way still reads as through the round",
  cut.lanes
    .flatMap((lane) => lane.seats)
    .every((seatAt) => seatAt.questionIndex === questions.length),
);

/* ------------------------------------------------------------------ *
 * 6b. The bracket: byes are spread, and nothing after round one is random
 *
 * The five-player game this is modelled on handed the same player a bye in
 * round one and again in round two, so they reached the final unopposed. The
 * cause was positional: a bye winner is always last in the advancing list, and
 * the last player is exactly who `pair` hands the next bye to.
 * ------------------------------------------------------------------ */

const roundOf = (roundNumber: number, ids: string[], byePlayer?: string) => ({
  roundNumber,
  matchups: ids.reduce<
    { id: string; roundNumber: number; playerAId: string; playerBId: string | null;
      winnerId: string | null; scoreA: number | null; scoreB: number | null;
      tiebreak: string | null }[]
  >((matchups, id, index) => {
    if (id === byePlayer) {
      matchups.push({
        id: `r${roundNumber}-m${matchups.length + 1}`,
        roundNumber,
        playerAId: id,
        playerBId: null,
        winnerId: id,
        scoreA: 0,
        scoreB: null,
        tiebreak: "Bye",
      });
      return matchups;
    }
    const last = matchups[matchups.length - 1];
    if (last && last.playerBId === null && last.tiebreak !== "Bye") {
      last.playerBId = id;
      return matchups;
    }
    matchups.push({
      id: `r${roundNumber}-m${matchups.length + 1}`,
      roundNumber,
      playerAId: id,
      playerBId: null,
      winnerId: null,
      scoreA: null,
      scoreB: null,
      tiebreak: null,
    });
    return matchups;
  }, []),
  resolved: true,
});

// Round one of the reported game: five players, and "e" draws the bye.
const firstRound = roundOf(1, ["a", "b", "c", "d", "e"], "e");
firstRound.matchups[0].winnerId = "a";
firstRound.matchups[1].winnerId = "c";

const secondRound = buildNextRound(2, ["a", "c", "e"], [firstRound]);
const secondByes = secondRound.matchups.filter((m) => m.playerBId === null);

check(
  "the bye moves to somebody who has not had one",
  secondByes.length === 1 && secondByes[0].playerAId !== "e",
  `round two's bye went to ${secondByes[0]?.playerAId}`,
);
check(
  "the player who sat out round one is now playing",
  secondRound.matchups.some(
    (m) => m.playerBId !== null && (m.playerAId === "e" || m.playerBId === "e"),
  ),
);
check(
  "an even field gets no bye at all",
  buildNextRound(2, ["a", "b", "c", "d"], [firstRound]).matchups.every(
    (m) => m.playerBId !== null,
  ),
);
check(
  "byes are counted off the bracket itself",
  byeCounts([firstRound]).get("e") === 1,
);

// Nothing after round one may be drawn from a hat: the same winners must
// always produce the same pairings.
const drawn = Array.from({ length: 8 }, () =>
  buildNextRound(2, ["a", "c", "e"], [firstRound])
    .matchups.map((m) => `${m.playerAId}v${m.playerBId ?? "bye"}`)
    .join("|"),
);
check(
  "the draw after round one is fixed, not random",
  new Set(drawn).size === 1,
  drawn[0],
);

// And the run the whole complaint came from: five players, three rounds,
// nobody should collect two byes while somebody else has none.
let history = [firstRound];
let standing = ["a", "c", "e"];
for (let roundNumber = 2; standing.length > 1; roundNumber++) {
  const next = buildNextRound(roundNumber, standing, history);
  const settled = resolveRound(
    next,
    standing.map((id) => ({
      id,
      name: id,
      avatar: "🐼",
      // A stable, made-up finish: the earlier a player advanced, the better
      // they do, so the run is deterministic rather than coin-flipped.
      score: 100 - standing.indexOf(id),
      roundScore: 100 - standing.indexOf(id),
      isBot: false,
      streak: 0,
    })),
  );
  history = [...history, settled.round];
  standing = settled.advancingIds;
}

const spread = byeCounts(history);
const most = Math.max(...[...spread.values()], 0);
const withNone = ["a", "b", "c", "d", "e"].filter((id) => !spread.has(id));
check(
  "no player takes a second bye while another has had none",
  most <= 1 || withNone.length === 0,
  `most byes ${most}, players with none: ${withNone.join(", ") || "nobody"}`,
);

/* ------------------------------------------------------------------ *
 * 7. Likes and votes: idempotent, and the same ballot for everyone
 * ------------------------------------------------------------------ */

let prefs = baseState();
prefs = applyCategoryLike(prefs, "p1", "science", true);
prefs = applyCategoryLike(prefs, "p1", "science", true); // a retried message
prefs = applyCategoryLike(prefs, "p2", "science", true);

check(
  "a like counts once per player however often it arrives",
  prefs.categoryLikes.find((row) => row.category.id === "science")?.playerIds
    .length === 2,
);

prefs = applyCategoryLike(prefs, "p1", "science", false);
check(
  "taking a like back removes exactly one",
  prefs.categoryLikes.find((row) => row.category.id === "science")?.playerIds
    .length === 1,
);

const poll = buildCategoryPoll(prefs, 1);
check("a ballot is drawn from the pool", Boolean(poll) && poll!.options.length > 0);
check(
  "the ballot leaves out a category this game has already played",
  !poll!.options.some((option) => option.id === "science") ||
    readCategoryPool().length <= poll!.options.length,
);

prefs = { ...prefs, categoryPoll: poll };
prefs = applyCategoryVote(prefs, "p1", poll!.id, poll!.options[0].id);
prefs = applyCategoryVote(prefs, "p2", poll!.id, poll!.options[0].id);
check(
  "votes land on the published options",
  Object.keys(prefs.categoryPoll!.votes).length === 2,
);

prefs = applyCategoryVote(prefs, "p1", "some-older-poll", poll!.options[1].id);
check(
  "a vote for a ballot that has closed is ignored",
  prefs.categoryPoll!.votes["p1"] === poll!.options[0].id,
);

const published = buildSnapshot(prefs, "host-probe");
check(
  "every screen is sent the same ballot",
  published.categoryPoll?.id === poll!.id &&
    published.categoryPoll?.options.length === poll!.options.length,
);
check(
  "the published tally counts the votes cast",
  published.categoryPoll?.tallies[poll!.options[0].id] === 2,
);

/* ------------------------------------------------------------------ *
 * 8. The durable record adds up
 * ------------------------------------------------------------------ */

const science = prefs.roundsConfig[0].category;
recordCategoryLike(science, true);
recordCategoryLike(science, true);
recordCategoryLike(science, false);
recordBallot(poll!.options);
recordCategoryVote(poll!.options[0], 1);

const stored = readCategoryInsights();
const scienceRow = stored.find((row) => row.categoryId === "science");
const votedRow = stored.find((row) => row.categoryId === poll!.options[0].id);

check("likes are banked across games", scienceRow?.likes === 1, `${scienceRow?.likes}`);
check("ballot appearances are banked", (votedRow?.ballots ?? 0) >= 1);
check("votes are banked", (votedRow?.votes ?? 0) === 1);

/* ------------------------------------------------------------------ *
 * 9. Placeholders and option-less questions never reach a room
 * ------------------------------------------------------------------ */

const mc = (text: string, options: string[], correctIndex = 0): Question => ({
  id: text,
  category: "Probe",
  text,
  options,
  correctIndex,
  type: QuestionType.MULTIPLE_CHOICE,
});

check(
  "the bank's 'Placeholder 1/2/3' wrong answers are eliminated",
  unplayableReason(
    mc("What is the boundary around a black hole?", [
      "Event horizon",
      "Placeholder 1",
      "Placeholder 2",
      "Placeholder 3",
    ]),
  ) === "placeholder options",
);
check(
  "generation's own fallback question is eliminated",
  unplayableReason(
    mc("Placeholder question #1 about Science — question generation failed.", [
      "Option A",
      "Option B",
      "Option C",
      "Option D",
    ]),
  ) !== null,
);
check(
  "a multiple choice with one option, or none, is eliminated",
  unplayableReason(mc("Only one?", ["Yes"])) === "no options" &&
    unplayableReason(mc("None?", [])) === "no options",
);
check(
  "a real question survives, including single-letter and odd answers",
  unplayableReason(
    mc("Which letter appears in no US state name?", ["X", "Z", "Q", "J"], 2),
  ) === null &&
    unplayableReason(mc("Which punctuation mark ends a question?", ["?", "!", ".", ","])) === null,
);
check(
  "a typed answer is judged on its accepted spellings, not on showing options",
  unplayableReason({
    ...mc("What element has the symbol K?", ["Potassium"]),
    type: QuestionType.TYPE_ANSWER,
  }) === null,
);

const imported = parseImportDataWithReport(
  [
    "category,question,option1,option2,option3,option4,correctAnswer,explanation",
    "Science,Real one?,Alpha,Beta,Gamma,Delta,Beta,",
    "Science,Fake one?,Alpha,Placeholder 1,Placeholder 2,Placeholder 3,Alpha,",
    "History,All filler?,Placeholder 1,Placeholder 2,Placeholder 3,Placeholder 4,Placeholder 1,",
  ].join("\n"),
);
check(
  "an import keeps the real rows and reports the eliminated ones",
  Object.values(imported.contents).flatMap((c) => c.questions).length === 1 &&
    imported.skipped.length === 2 &&
    !("history" in imported.contents),
  `${imported.skipped.map((row) => `row ${row.row}: ${row.reason}`).join("; ")}`,
);

const pruned = playableRounds([
  { roundNumber: 1, category: prefs.roundsConfig[0].category, questions: [mc("Fine?", ["a", "b"])] },
  { roundNumber: 2, category: prefs.roundsConfig[0].category, questions: [mc("Filler?", ["Option A", "Option B"])] },
  { roundNumber: 3, category: prefs.roundsConfig[0].category, questions: [mc("Also fine?", ["c", "d"])] },
]);
check(
  "a round left with nothing playable is dropped, and the rest renumbered",
  pruned.length === 2 && pruned.map((round) => round.roundNumber).join(",") === "1,2",
);


/* ------------------------------------------------------------------ *
 * 10. Comebacks: the last question counts double
 * ------------------------------------------------------------------ */

{
  // Ada answers every question the instant it lands, so each one is worth
  // the same before the multiplier — the last one should be worth exactly
  // the multiplier's times more.
  let double = baseState();
  const banked: number[] = [];
  for (let i = 0; i < questions.length; i++) {
    const before = double.players.find((p) => p.id === "p1")!.roundScore;
    double = recordLaneAnswer(double, "p1", 0);
    banked.push(double.players.find((p) => p.id === "p1")!.roundScore - before);
    double = advancePlayerNow(double, "p1");
  }

  check(
    "the last question of a round is worth double, base and time bonus both",
    banked[banked.length - 1] === banked[0] * FINAL_QUESTION_MULTIPLIER &&
      banked.slice(0, -1).every((points) => points === banked[0]),
    banked.join(", "),
  );
  check(
    "a one-question round has no double question",
    questionMultiplier(0, 1) === 1 && questionMultiplier(4, 5) === 2 && questionMultiplier(3, 5) === 1,
  );
  check(
    "a wrong answer on the double question is still worth nothing",
    (() => {
      let wrong = baseState();
      for (let i = 0; i < questions.length - 1; i++) {
        wrong = advancePlayerNow(recordLaneAnswer(wrong, "p2", 0), "p2");
      }
      const before = wrong.players.find((p) => p.id === "p2")!.roundScore;
      wrong = recordLaneAnswer(wrong, "p2", 1);
      return wrong.players.find((p) => p.id === "p2")!.roundScore === before;
    })(),
  );
}

/* ------------------------------------------------------------------ *
 * 11. The Redemption Table: knocked out is not sat out
 * ------------------------------------------------------------------ */

{
  // Round two of a night where Di went out in round one: Ada plays Bo, Cy has
  // the bye, and Di should still have a seat — on the Redemption Table. Ada
  // carries the 300 she answered her way to in round one on her redemption
  // points, and on her total with the 150 win bonus she was paid for that
  // round on top — so the room's copy of the two numbers can be told apart.
  const knockedOut = players.map((p) =>
    p.id === "p4"
      ? { ...p, eliminated: true, redemptionScore: 0 }
      : p.id === "p1"
        ? { ...p, score: 450, redemptionScore: 300 }
        : p,
  );
  const roundTwo: GameState = {
    ...baseState(),
    players: knockedOut,
    currentRound: 2,
    bracket: [
      { ...baseState().bracket[0], resolved: true },
      {
        roundNumber: 2,
        matchups: [
          { id: "r2-m1", roundNumber: 2, playerAId: "p1", playerBId: "p2", winnerId: null, scoreA: null, scoreB: null, tiebreak: null },
          { id: "r2-m2", roundNumber: 2, playerAId: "p3", playerBId: null, winnerId: null, scoreA: null, scoreB: null, tiebreak: null },
        ],
        resolved: false,
      },
    ],
  };
  let redemption: GameState = { ...roundTwo, lanes: buildRoundLanes(roundTwo) };
  const table = redemption.lanes.find((lane) => lane.playerIds.includes("p4"));

  check(
    "a knocked-out player is dealt a seat of their own on the Redemption Table",
    Boolean(table?.redemption) &&
      table?.matchupId === null &&
      table?.seats.length === 1 &&
      table?.seats[0].status === LaneStatus.ANSWERING,
    `lanes: ${redemption.lanes.map((lane) => `${lane.id}${lane.redemption ? "*" : ""}`).join(", ")}`,
  );
  check(
    "players still in the bracket are not put on it",
    redemption.lanes.filter((lane) => lane.redemption).length === 1,
  );

  redemption = recordLaneAnswer(redemption, "p4", 0);
  const di = redemption.players.find((p) => p.id === "p4")!;
  check(
    "a point banked on the table counts towards the total and the redemption score",
    di.roundScore > 0 && di.score === di.roundScore && di.redemptionScore === di.roundScore,
    `score ${di.score}, redemption ${di.redemptionScore}`,
  );
  redemption = recordLaneAnswer(redemption, "p1", 0);
  const ada = redemption.players.find((p) => p.id === "p1")!;
  check(
    "a point banked in the bracket counts towards the redemption score too",
    ada.roundScore > 0 &&
      ada.score === 450 + ada.roundScore &&
      ada.redemptionScore === 300 + ada.roundScore,
    `round ${ada.roundScore}, score ${ada.score}, redemption ${ada.redemptionScore}`,
  );

  const published = buildSnapshot(redemption, "host-probe");
  check(
    "the table is published as a redemption lane, and its points held back mid-round",
    published.lanes.some((lane) => lane.redemption && lane.playerIds.includes("p4")) &&
      published.players.find((p) => p.id === "p4")?.redemptionScore === 0,
    `room sees ${published.players.find((p) => p.id === "p4")?.redemptionScore}`,
  );
  // Ada is still mid-match against Bo: a redemption score that moved with
  // her answers would tell the room how she is doing before the match is.
  const adaInRoom = published.players.find((p) => p.id === "p1");
  check(
    "a bracket player's redemption points are held back mid-match, like their total",
    adaInRoom?.redemptionScore === 300 && adaInRoom?.score === 450,
    `room sees redemption ${adaInRoom?.redemptionScore}, score ${adaInRoom?.score}`,
  );

  // Everyone in the bracket finishes; the round still waits on the table.
  let rest = redemption;
  for (const id of ["p1", "p2", "p3"]) {
    for (let i = 0; i < questions.length; i++) {
      rest = advancePlayerNow(rest, id);
      rest = recordLaneAnswer(rest, id, 0);
    }
    rest = advancePlayerNow(rest, id);
  }
  check(
    "the round waits for the Redemption Table like any other table",
    rest.lanes
      .filter((lane) => !lane.redemption)
      .every((lane) => laneStatus(lane) === LaneStatus.DONE) &&
      !roundIsComplete(rest),
  );
  check(
    "and ending it early stops the table with everyone else",
    stopRoundInPlace(rest).lanes.every((lane) => laneStatus(lane) === LaneStatus.DONE),
  );

  const hostOut: GameState = {
    ...roundTwo,
    players: knockedOut.map((p) => (p.id === "p4" ? { ...p, isHost: true } : p)),
    hostAnsweringEnabled: false,
  };
  check(
    "a knocked-out host with answering off gets no table at all, not an empty one",
    buildRoundLanes(hostOut).every((lane) => !lane.playerIds.includes("p4")),
  );

  const noBracket = { ...baseState(), bracket: [] };
  check(
    "a game with no bracket has no Redemption Table",
    buildRoundLanes(noBracket).every((lane) => !lane.redemption),
  );
}

/* ------------------------------------------------------------------ *
 * 12. A player who has stopped playing does not hold the room
 *
 * The big screen trails the slowest seat, so a phone left face-down on a
 * table used to be the slowest seat on every question: a full clock, each
 * time, with the host looking at "1 still answering" and knowing nobody was.
 * Two questions in a row left to run out marks that player away, and nothing
 * that waits for the field waits for them after that. What it must not do is
 * take anything from them, or skip a room that has simply all gone quiet.
 * ------------------------------------------------------------------ */

{
  const who = (state: GameState, id: string) => state.players.find((p) => p.id === id)!;
  const tickUntil = (
    from: GameState,
    done: (state: GameState) => boolean,
    limit = 400,
  ): { state: GameState; ticks: number } => {
    let next = from;
    let ticks = 0;
    while (!done(next) && ticks < limit) {
      next = tickRound(next);
      ticks += 1;
    }
    return { state: next, ticks };
  };
  /** Answer every question the moment it is dealt. */
  const playThrough = (from: GameState, ids: string[]): GameState => {
    let next = from;
    for (const id of ids) {
      for (let q = 0; q < questions.length; q++) {
        next = recordLaneAnswer(next, id, 0);
        next = advancePlayerNow(next, id);
      }
    }
    return next;
  };

  // Ada, Cy and Di play the whole round. Bo's phone is on the table.
  const quiet = playThrough(baseState(), ["p1", "p3", "p4"]);
  check(
    "with one player not answering, the round is held open — the wait this fixes",
    !roundIsComplete(quiet) && awayIds(quiet).size === 0,
  );

  const first = tickUntil(quiet, (state) => (who(state, "p2").missedInRow ?? 0) === 1);
  check(
    "one question left to run out is not enough to be marked away",
    first.ticks === TIMER_DURATION && !who(first.state, "p2").inactive,
    `${first.ticks} ticks`,
  );

  const second = tickUntil(first.state, (state) => Boolean(who(state, "p2").inactive));
  check(
    `${INACTIVE_AFTER_MISSES} in a row and they are away`,
    who(second.state, "p2").inactive === true &&
      who(second.state, "p2").missedInRow === INACTIVE_AFTER_MISSES &&
      second.ticks === REVEAL_DURATION + TIMER_DURATION,
    `${second.ticks} ticks after the first miss`,
  );
  check(
    "only they are — the players who answered are not",
    ["p1", "p3", "p4"].every((id) => !who(second.state, id).inactive) &&
      [...awayIds(second.state)].join() === "p2",
  );

  const ended = tickUntil(second.state, roundIsComplete, 60);
  check(
    "the round ends without them — nobody sits through their last clock",
    roundIsComplete(ended.state) &&
      ended.ticks <= 2 * REVEAL_DURATION + 2 &&
      ended.ticks < TIMER_DURATION,
    `${ended.ticks} ticks after they were marked away; their clock alone is ${TIMER_DURATION}`,
  );
  check(
    "their seat is still open when it does: away is not out",
    seat(ended.state, "p2")?.status !== LaneStatus.DONE,
    `Bo is ${seat(ended.state, "p2")?.status} on Q${(seat(ended.state, "p2")?.questionIndex ?? 0) + 1}`,
  );

  const retired = retireOpenSeats(ended.state);
  check(
    "settling the round retires the open seat without scoring the question it was on",
    retired.lanes.every((lane) => laneStatus(lane) === LaneStatus.DONE) &&
      retired.players === ended.state.players &&
      seat(retired, "p2")?.questionIndex === questions.length,
  );
  check(
    "a round with every seat already done is left exactly as it is",
    retireOpenSeats(retired) === retired,
  );

  /* --- coming back --- */

  // Bo picks the phone up while marked away, on the "locked in" beat.
  const tapped = advancePlayerNow(second.state, "p2");
  check(
    "tapping NEXT brings an away player straight back",
    who(tapped, "p2").inactive === false &&
      who(tapped, "p2").missedInRow === 0 &&
      seat(tapped, "p2")?.status === LaneStatus.ANSWERING,
  );
  const heldAgain = tickUntil(tapped, roundIsComplete, TIMER_DURATION - 1);
  check(
    "and the room waits on them again",
    !roundIsComplete(heldAgain.state) && awayIds(heldAgain.state).size === 0,
  );

  // ...or just answers the question in front of them.
  const onNext = tickUntil(
    second.state,
    (state) => seat(state, "p2")?.status === LaneStatus.ANSWERING,
  ).state;
  const answered = recordLaneAnswer(onNext, "p2", 0);
  check(
    "so does answering — and the answer scores like any other",
    who(onNext, "p2").inactive === true &&
      who(answered, "p2").inactive === false &&
      who(answered, "p2").missedInRow === 0 &&
      who(answered, "p2").roundScore > who(onNext, "p2").roundScore,
    `Bo has ${who(answered, "p2").roundScore}`,
  );

  /* --- what does not count --- */

  // Nobody answers question one; Bo answers question two; everybody lets
  // question three go. Bo has missed two, but not two in a row.
  let onOff = tickUntil(baseState(), (state) => (who(state, "p2").missedInRow ?? 0) === 1).state;
  onOff = tickUntil(onOff, (state) => seat(state, "p2")?.status === LaneStatus.ANSWERING).state;
  onOff = recordLaneAnswer(onOff, "p2", 0);
  onOff = tickUntil(onOff, (state) => (who(state, "p2").missedInRow ?? 0) === 1).state;
  check(
    "a miss, an answer and a miss is not two in a row",
    !who(onOff, "p2").inactive &&
      who(onOff, "p2").missedInRow === 1 &&
      who(onOff, "p1").inactive === true,
  );

  // The host closes a table's question twice running.
  let closed = baseState();
  closed = closeLaneQuestion(closed, closed.lanes[0].id);
  closed = tickUntil(closed, (state) => seat(state, "p1")?.status === LaneStatus.ANSWERING).state;
  closed = closeLaneQuestion(closed, closed.lanes[0].id);
  check(
    "a question the host closed is not a miss — the desk ended it, not the player",
    ["p1", "p2"].every((id) => !who(closed, id).inactive && !who(closed, id).missedInRow) &&
      seat(closed, "p1")?.questionIndex === 1,
  );

  // A bot that never answers is still never away.
  const botBase = baseState();
  const withBot: GameState = {
    ...botBase,
    players: botBase.players.map((p) => (p.id === "p2" ? { ...p, isBot: true } : p)),
  };
  const botRun = tickUntil(withBot, (state) => Boolean(who(state, "p1").inactive)).state;
  check(
    "bots are never marked away, by the count or by hand",
    !who(botRun, "p2").inactive &&
      who(botRun, "p1").inactive === true &&
      setPlayerInactive(botRun, "p2", true) === botRun,
  );

  /* --- a room that has all gone quiet --- */

  const all = tickUntil(baseState(), (state) => state.players.every((p) => p.inactive));
  check(
    "when everybody in the round is away, nobody is skipped — there is no one to move on for",
    awayIds(all.state).size === 0 &&
      !roundIsComplete(all.state) &&
      publicAwayIds(buildSnapshot(all.state, "p1")).size === 0,
  );
  const natural = tickUntil(all.state, roundIsComplete, 200);
  check(
    "that round runs its full course, every seat to the end",
    roundIsComplete(natural.state) &&
      natural.state.lanes.every((lane) => laneStatus(lane) === LaneStatus.DONE) &&
      natural.ticks >= TIMER_DURATION,
    `${natural.ticks} more ticks`,
  );

  /* --- the host's own switch --- */

  let manual = baseState();
  for (const id of ["p1", "p3", "p4"]) manual = recordLaneAnswer(manual, id, 0);
  const beforeMark = buildSnapshot(manual, "p1");
  manual = setPlayerInactive(manual, "p2", true);
  const afterMark = buildSnapshot(manual, "p1");
  check(
    "MARK AWAY on the last holdout lets the big screen move on at once",
    !beforeMark.roomLockedIn &&
      afterMark.roomLockedIn &&
      manual.broadcastRevealing &&
      who(manual, "p2").inactive === true,
  );
  check(
    "every screen is told who is away, and nobody else is flagged",
    afterMark.players.find((p) => p.id === "p2")?.inactive === true &&
      afterMark.players.filter((p) => p.inactive).length === 1 &&
      [...publicAwayIds(afterMark)].join() === "p2" &&
      beforeMark.players.every((p) => !p.inactive),
  );
  check(
    "marking somebody away takes nothing from them",
    seat(manual, "p2")?.status === LaneStatus.ANSWERING &&
      who(manual, "p2").score === 0 &&
      who(manual, "p2").eliminated !== true,
  );
  const broughtBack = setPlayerInactive(manual, "p2", false);
  check(
    "BRING BACK undoes it, with a clean count",
    who(broughtBack, "p2").inactive === false && who(broughtBack, "p2").missedInRow === 0,
  );
  check(
    "a player who is not in the game, or already as asked, changes nothing",
    setPlayerInactive(manual, "nobody", true) === manual &&
      setPlayerInactive(manual, "p2", true) === manual,
  );

  /* --- somebody who leaves the game mid-round --- */

  // Their seat outlives them: a player who left is in nobody's list to mark
  // away, so the rule has to skip the seat itself.
  let leaving = baseState();
  for (const id of ["p1", "p3", "p4"]) leaving = recordLaneAnswer(leaving, id, 0);
  const left: GameState = {
    ...leaving,
    players: leaving.players.filter((p) => p.id !== "p2"),
  };
  check(
    "a seat whose player has left the game is never waited on",
    awayIds(left).has("p2") &&
      tickRound(left).broadcastRevealing &&
      buildSnapshot(tickRound(left), "p1").roomLockedIn &&
      publicAwayIds(buildSnapshot(left, "p1")).has("p2"),
  );
  const leftRetired = retirePlayerSeats(left, "p2");
  check(
    "and leaving retires their seat, so the round does not wait for its clock to run out",
    seat(leftRetired, "p2")?.status === LaneStatus.DONE && leftRetired.broadcastRevealing,
  );
  check(
    "while a room of only away players still waits, nobody who left is ever waited on",
    [...awayFrom([{ id: "a", inactive: true }], [{ playerId: "a" }, { playerId: "gone" }])].join() ===
      "gone",
  );

  /* --- the room's answer on the big screen --- */

  const stillAnswering = (() => {
    let state = baseState();
    for (const id of ["p1", "p3"]) state = recordLaneAnswer(state, id, 0);
    return state;
  })();
  check(
    "the answer cannot go up while anybody the room waits on is still answering",
    setBroadcastAnswerShown(stillAnswering, true) === stillAnswering &&
      buildSnapshot(stillAnswering, "p1").roomAnswer === null,
  );
  const shown = setBroadcastAnswerShown(manual, true);
  const shownSnap = buildSnapshot(shown, "p1");
  check(
    "once the field is through, the host can put it up, and the room gets the key for that question only",
    shown.broadcastAnswerShown === true &&
      shownSnap.roomAnswer !== null &&
      shownSnap.roomAnswer.question.id === shownSnap.question?.id &&
      shownSnap.roomAnswer.answeredCount === 3 &&
      shownSnap.roundReview === null,
  );
  let held = { ...shown, autoAdvance: true };
  let unheld = { ...manual, autoAdvance: true };
  for (let i = 0; i < REVEAL_DURATION + 3; i++) {
    held = tickRound(held);
    unheld = tickRound(unheld);
  }
  check(
    "while it is up, auto-advance holds the big screen on it",
    held.broadcastQuestionIndex === shown.broadcastQuestionIndex &&
      unheld.broadcastQuestionIndex === manual.broadcastQuestionIndex + 1,
    `held on Q${held.broadcastQuestionIndex + 1}, unheld on Q${unheld.broadcastQuestionIndex + 1}`,
  );
  const movedOn = advanceBroadcast(shown);
  check(
    "moving the room on takes it down, and so does hiding it",
    movedOn.broadcastAnswerShown === false &&
      buildSnapshot(movedOn, "p1").roomAnswer === null &&
      setBroadcastAnswerShown(shown, false).broadcastAnswerShown === false,
  );

  /* --- a free-for-all: every player a seat of their own --- */

  const soloBase = baseState();
  const soloState: GameState = {
    ...soloBase,
    freeForAll: true,
    bracket: [
      {
        roundNumber: 1,
        resolved: false,
        matchups: players.map((p, index) => ({
          id: `r1-ffa${index + 1}`,
          roundNumber: 1,
          bracket: "freeForAll" as const,
          playerAId: p.id,
          playerBId: null,
          winnerId: null,
          scoreA: null,
          scoreB: null,
          tiebreak: null,
        })),
      },
    ],
  };
  let solo: GameState = { ...soloState, lanes: buildRoundLanes(soloState) };
  solo = recordLaneAnswer(solo, "p1", 0);
  solo = recordLaneAnswer(solo, "p3", 0);
  const soloBefore = buildSnapshot(solo, "p1");
  solo = setPlayerInactive(solo, "p2", true);
  const soloAway = buildSnapshot(solo, "p1");
  check(
    "the big screen's count drops an away player: 2 of 4 through becomes 2 of 3",
    solo.lanes.length === 4 &&
      soloBefore.lanesCompleted === 2 &&
      soloBefore.lanesInPlay === 4 &&
      soloAway.lanesCompleted === 2 &&
      soloAway.lanesInPlay === 3 &&
      !soloAway.roomLockedIn,
    `${soloBefore.lanesCompleted}/${soloBefore.lanesInPlay} -> ${soloAway.lanesCompleted}/${soloAway.lanesInPlay}`,
  );
  solo = recordLaneAnswer(solo, "p4", 0);
  const soloLocked = buildSnapshot(solo, "p1");
  check(
    "and the room is locked in when the last player it is waiting on answers",
    soloLocked.roomLockedIn && soloLocked.lanesCompleted === 3 && soloLocked.lanesInPlay === 3,
  );
}

console.log(
  failures === 0
    ? "\nAll round-pacing checks passed."
    : `\n${failures} check(s) failed.`,
);
process.exit(failures === 0 ? 0 : 1);
