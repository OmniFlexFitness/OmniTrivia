import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  BroadcastSnapshot,
  Category,
  GamePhase,
  LaneStatus,
  Matchup,
  PublicLane,
  PublicPlayer,
  PublicSeat,
  RoundReviewItem,
} from "../types";
import { useGame } from "../context/GameContext";
import { seatsOf } from "../services/snapshot";
import { useApplyTheme } from "../services/theme";
import CodeRedBadge from "./CodeRedBadge";
import NeonNoelBadge from "./NeonNoelBadge";
import { readSeat } from "../services/seat";
import { SideTag } from "./BracketView";
import {
  categoryOfMatch,
  freeForAllStandings,
  gameFormat,
  isFreeForAllRound,
  matchCountFor,
  matchLength,
  matchNumberOf,
  matchPlayStandings,
  matchWins,
  matchupById,
  placeCounts,
  seriesScore,
  sideOf,
  winBonusFor,
} from "../services/bracket";
import RoundPlacings, { PLACE_STYLES } from "./RoundPlacings";
import MatchBoard, { MatchLedger } from "./MatchBoard";
import { PLACE_MULTIPLIER_TEXT } from "./FreeForAllToggle";
import { PLACE_MULTIPLIERS } from "../constants";
import { WIN_MULTIPLIER } from "../constants";
import {
  postMessage,
  readStoredSnapshot,
  reloadForNewBuild,
  snapshotFit,
  subscribeToMessages,
} from "../services/broadcastBus";
import AvatarDisplay from "./AvatarDisplay";
import QuestionCard from "./QuestionCard";
import Instructions from "./Instructions";
import CategoryLikeButton from "./CategoryLikeButton";
import CategoryVotePanel from "./CategoryVotePanel";
import SpectatorWheel from "./SpectatorWheel";
import VersusIntro, { VersusStrip } from "./VersusIntro";
import PrizePodium from "./PrizePodium";
import { QuestionPanel } from "./CyberQuestion";
import AnswerReveal, { describeAnswer } from "./answers/AnswerReveal";
import { typeInfo } from "../services/questionTypes";
import Button from "./Button";
import {
  ArrowRight,
  Check,
  Flag,
  Hourglass,
  Lock,
  Minus,
  Pause,
  Radio,
  Swords,
  Target,
  TimerOff,
  Trophy,
  X,
} from "lucide-react";

/**
 * What a guest player sees after joining with a PIN.
 *
 * This tab holds no game of its own: it renders the host's snapshot and posts
 * answers back. That is the same one-way arrangement the projector uses, with
 * an answer panel added — so a player can never see or change anything the
 * host has not published.
 *
 * Everything on this screen comes from *this player's own seat*, never from
 * the room and not even from the person they are playing. Answer, lock it in,
 * take the next one: the only thing that ever holds this screen up is the
 * player holding it.
 *
 * What it does not do is say how an answer went. Nobody learns whether they
 * were right until their match is over — then the whole round lands at once,
 * and the answer key follows when every match in the room has finished.
 */

const HOST_TIMEOUT_MS = 8000;

/**
 * Who this player is drawn against, for a round that has not started yet.
 *
 * Between rounds a phone has nothing in front of it — no question, no clock —
 * and the one thing its owner wants to know is who they are playing. The
 * bracket travels on the snapshot, so it can be answered here rather than left
 * to whoever can read the projector from where they are sitting.
 */
const MyMatchup: React.FC<{
  matchups: Matchup[];
  snapshot: BroadcastSnapshot;
  playerId: string | null;
  label: string;
}> = ({ matchups, snapshot, playerId, label }) => {
  if (!playerId) return null;

  const matchup = matchups.find(
    (candidate) =>
      candidate.playerAId === playerId || candidate.playerBId === playerId,
  );

  const opponentId = matchup
    ? matchup.playerAId === playerId
      ? matchup.playerBId
      : matchup.playerAId
    : null;
  const opponent = opponentId
    ? snapshot.players.find((player) => player.id === opponentId)
    : null;

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-2xl px-4 py-3">
      <div className="flex items-center justify-between gap-2 text-[11px] font-mono uppercase tracking-widest text-slate-500 mb-2">
        <span>{label}</span>
        {matchup && <SideTag side={sideOf(matchup)} />}
      </div>

      {/* What is riding on it. In a game with a loser's bracket the same
          matchup card means three different things, and a player should not
          find out which from the results screen. */}
      {/* A comeback, called out on both phones in it: the player who earned
          it, and the player who was owed a bye and drew them instead. */}
      {matchup?.wildcardId && (
        <div className="text-xs font-bold text-neon-yellow mb-2">
          {matchup.wildcardId === playerId
            ? "WILDCARD — your round on the Redemption Table got you back in. One shot: make it count."
            : "Your opponent is back in as a wildcard from the Redemption Table."}
        </div>
      )}

      {matchup && (
        <StakesLine
          matchup={matchup}
          playerId={playerId}
          losersBracket={snapshot.losersBracket}
          hasOpponent={Boolean(opponent)}
        />
      )}

      {!matchup ? (
        <div className="text-sm text-slate-300 space-y-1">
          <div className="font-bold text-orange-300">Redemption Table</div>
          <div className="text-slate-400">
            Out of the bracket, not out of the game. Play the round on your
            own — every point counts towards the redemption prize, and the
            best round here takes the next wildcard back in.
          </div>
        </div>
      ) : opponent ? (
        <div className="flex items-center justify-center gap-3">
          <span className="font-bold text-white">You</span>
          <Swords size={16} className="text-neon-pink shrink-0" />
          <AvatarDisplay
            avatar={opponent.avatar}
            color={opponent.avatarColor}
            accessory={opponent.avatarAccessory}
            size="sm"
          />
          <span className="font-bold text-neon-blue truncate">
            {opponent.name}
          </span>
        </div>
      ) : sideOf(matchup) === "freeForAll" ? (
        <div className="text-sm text-neon-purple font-bold">
          You against the whole room.
        </div>
      ) : (
        <div className="text-sm text-neon-green font-bold">
          Bye — you go through without playing anyone.
        </div>
      )}
    </div>
  );
};

/**
 * What is riding on a matchup, in one line: a qualifying round nobody goes
 * out of, a seeded bracket game, a game of the final series.
 */
const StakesLine: React.FC<{
  matchup: Matchup;
  playerId: string;
  losersBracket: boolean;
  hasOpponent: boolean;
}> = ({ matchup, playerId, losersBracket, hasOpponent }) => {
  const side = sideOf(matchup);
  const mySeed = matchup.playerAId === playerId ? matchup.seedA : matchup.seedB;
  const theirSeed = matchup.playerAId === playerId ? matchup.seedB : matchup.seedA;
  const series = seriesScore(matchup);
  const mine = series
    ? matchup.playerAId === playerId
      ? series.winsA
      : series.winsB
    : 0;
  const theirs = series
    ? matchup.playerAId === playerId
      ? series.winsB
      : series.winsA
    : 0;

  const line =
    side === "freeForAll"
      ? `Free-for-all — no opponent, you're up against the whole room. Finish the round 1st, 2nd or 3rd and it counts ${PLACE_MULTIPLIER_TEXT} on your total.`
      : side === "roundRobin"
      ? hasOpponent
        ? `Round robin — nobody goes out, and you'll play everybody. Beat them and this round's points count ×${WIN_MULTIPLIER} on your total; the highest total wins the night.`
        : `Round robin bye — play the round on your own; it counts as a win, so your points count ×${WIN_MULTIPLIER}.`
      : side === "qualifying"
      ? hasOpponent
        ? `Qualifying — nobody goes out. Beat them and this round's points count ×${WIN_MULTIPLIER} on your total, which is what the bracket is seeded on.`
        : `Qualifying bye — play the round on your own; it counts as a win, so your points count ×${WIN_MULTIPLIER}.`
      : side === "final"
        ? series
          ? `Grand final · game ${series.game} of ${series.bestOf} · series ${mine}–${theirs}. First to ${Math.floor(series.bestOf / 2) + 1} takes the night.`
          : "Win this and you take the night."
        : side === "losers"
          ? "You have lost once — lose this and you're out."
          : losersBracket
            ? "Lose this and you drop to the loser's bracket, still in it."
            : hasOpponent
              ? "Bracket — lose this and you go to the Redemption Table."
              : "";

  return (
    <div className="text-xs text-slate-400 mb-2 space-y-1">
      {mySeed ? (
        <div className="font-mono uppercase tracking-widest text-cyan-300">
          You are seed #{mySeed}
          {theirSeed ? ` · they are #${theirSeed}` : ""}
        </div>
      ) : null}
      {line && <div>{line}</div>}
    </div>
  );
};

/** How long the VS intro holds, at least, before the wheel may replace it. */
const VERSUS_MIN_MS = 3200;

/** This player's pairing in a round, and the two people in it. */
const pairingFor = (
  matchups: Matchup[] | undefined,
  snapshot: BroadcastSnapshot,
  playerId: string | null,
): { me: PublicPlayer; opponent: PublicPlayer | null } | null => {
  if (!playerId || !matchups) return null;
  const matchup = matchups.find(
    (candidate) =>
      candidate.playerAId === playerId || candidate.playerBId === playerId,
  );
  const me = snapshot.players.find((player) => player.id === playerId);
  if (!matchup || !me) return null;

  const opponentId =
    matchup.playerAId === playerId ? matchup.playerBId : matchup.playerAId;
  return {
    me,
    opponent: opponentId
      ? (snapshot.players.find((player) => player.id === opponentId) ?? null)
      : null,
  };
};

/**
 * Between rounds, on a player's phone: first who they are playing, then the
 * wheel.
 *
 * The phone opens on the matchup — a VS screen — because that is the thing
 * its owner wants to know, and it is the one screen in the room that is only
 * about them. When the host spins, the wheel takes over, turning with the
 * host's and stopping on the same category; like the projector's, it is never
 * told which one that is until it has stopped. The pairing stays above it.
 */
const RoundIntro: React.FC<{
  snapshot: BroadcastSnapshot;
  playerId: string | null;
  /** Shown once the wheel has stopped — it names the category. */
  children?: React.ReactNode;
}> = ({ snapshot, playerId, children }) => {
  // Missing from a snapshot written by a build older than the wheel, which is
  // a game that keeps running — it just gets the screen it had before.
  const slices = snapshot.wheelSlices ?? [];
  const round = snapshot.bracket[snapshot.roundNumber - 1];
  // A free-for-all has nobody to put across the VS from you.
  const freeForAll = isFreeForAllRound(round);
  const pairing = freeForAll ? null : pairingFor(round?.matchups, snapshot, playerId);
  // What this phone's own wheel has stopped on. Naming the category the moment
  // the host's wheel stops would spoil the one on the screen in front of them.
  const [settled, setSettled] = useState<Category | null>(null);
  // Without a wheel there is nothing to spoil, so the caption follows the host.
  const announced = slices.length > 0 ? settled : snapshot.category;
  const turning = snapshot.wheelSpinning || (!!snapshot.category && !announced);

  // The VS gets its moment even if the host spins straight away: the wheel
  // joins mid-turn and still lands on the same slice.
  const [versusHeld, setVersusHeld] = useState(true);
  useEffect(() => {
    setVersusHeld(true);
    const timer = setTimeout(() => setVersusHeld(false), VERSUS_MIN_MS);
    return () => clearTimeout(timer);
  }, [snapshot.roundNumber]);

  const spinStarted = snapshot.wheelSpinning || !!snapshot.category;
  if (pairing && (versusHeld || !spinStarted)) {
    return (
      <VersusIntro
        me={pairing.me}
        opponent={pairing.opponent}
        roundNumber={snapshot.roundNumber}
        totalRounds={snapshot.totalRounds}
      />
    );
  }

  return (
    <div className="flex flex-col items-center gap-5 py-6">
      <div className="cyber-hud text-[11px] text-slate-500">
        Round {snapshot.roundNumber} of {snapshot.totalRounds}
      </div>

      {pairing && <VersusStrip me={pairing.me} opponent={pairing.opponent} />}

      {slices.length > 0 ? (
        <SpectatorWheel
          categories={slices}
          spinning={snapshot.wheelSpinning}
          landed={snapshot.category}
          roundNumber={snapshot.roundNumber}
          onSettled={setSettled}
          className="w-56 h-56 sm:w-64 sm:h-64"
        />
      ) : (
        <div
          className={`text-6xl ${snapshot.wheelSpinning ? "animate-spin-slow" : ""}`}
        >
          🎡
        </div>
      )}

      <div className="text-center">
        {announced ? (
          <div className="cyber-question text-3xl text-white neon-text">
            {announced.icon} {announced.name}
          </div>
        ) : (
          <div className="cyber-hud text-sm text-slate-300 animate-pulse">
            {turning ? "Spinning…" : "Waiting on the spin"}
          </div>
        )}
        <p className="cyber-hud text-slate-500 mt-2 text-[10px]">
          {announced ? "Get ready" : "Category up next"}
        </p>
      </div>

      {round && !pairing && (
        <div className="w-full max-w-sm">
          <MyMatchup
            matchups={round.matchups}
            snapshot={snapshot}
            playerId={playerId}
            label={freeForAll ? "This round" : "Your matchup this round"}
          />
        </div>
      )}

      <p className="text-slate-500 text-sm text-center max-w-sm">
        {freeForAll
          ? "You play this round against the whole room, at your own pace."
          : pairing
            ? "You play this round against one opponent, at your own pace."
            : "You play this round on the Redemption Table — same questions, no opponent."}{" "}
        Answer fast — every second left on your clock is worth points — and
        the last question counts double. You find out how you did when your
        {freeForAll ? " round" : " match"} is over.
      </p>

      {freeForAll && snapshot.matchPlay === true && (
        <p className="cyber-hud text-[11px] text-neon-blue text-center max-w-sm">
          Match {matchNumberOf(snapshot.roundNumber)} of{" "}
          {matchCountFor(snapshot.totalRounds)} · category{" "}
          {categoryOfMatch(snapshot.roundNumber)} of{" "}
          {matchLength(matchNumberOf(snapshot.roundNumber), snapshot.totalRounds)} —
          the best score across the match wins it
        </p>
      )}

      {announced && children}
    </div>
  );
};

/**
 * This round's opponent, and where they have got to in their own match.
 *
 * Progress only — no scores. A score that jumps after an answer is a verdict
 * on it, and nobody gets one of those until the match is over.
 */
const OpponentStrip: React.FC<{
  lane: PublicLane;
  snapshot: BroadcastSnapshot;
  playerId: string;
}> = ({ lane, snapshot, playerId }) => {
  const opponentId = lane.playerIds.find((id) => id !== playerId) ?? null;
  const opponent = opponentId
    ? snapshot.players.find((p) => p.id === opponentId)
    : null;
  const opponentSeat = seatsOf(lane).find((seat) => seat.playerId === opponentId);
  const mySeat = seatsOf(lane).find((seat) => seat.playerId === playerId);
  const total = snapshot.questionsInRound || 1;

  const where = (seat: PublicSeat | undefined) =>
    seat?.status === LaneStatus.DONE
      ? "done"
      : `Q${Math.min((seat?.completed ?? 0) + 1, total)}/${total}`;

  const laneMatchup = matchupById(snapshot.bracket ?? [], lane.matchupId);
  if (laneMatchup && sideOf(laneMatchup) === "freeForAll") {
    return (
      <div className="cyber-panel flex items-center justify-between gap-3 px-4 py-3 mb-4 border border-neon-purple/40">
        <div className="min-w-0">
          <div className="cyber-hud text-[10px] text-neon-purple">Free-for-all</div>
          <div className="text-xs text-slate-400">
            You against the room · top 3 count {PLACE_MULTIPLIER_TEXT}
          </div>
        </div>
        <div className="cyber-hud text-[10px] text-slate-400 tracking-normal shrink-0">
          {where(mySeat)}
        </div>
      </div>
    );
  }

  if (lane.redemption) {
    const me = snapshot.players.find((p) => p.id === playerId);
    return (
      <div className="cyber-panel flex items-center justify-between gap-3 px-4 py-3 mb-4 border border-orange-400/40">
        <div className="min-w-0">
          <div className="cyber-hud text-[10px] text-orange-300">Redemption table</div>
          <div className="text-xs text-slate-400">
            Best round here takes the next wildcard back in
          </div>
        </div>
        <div className="text-right shrink-0">
          <div className="font-mono font-bold text-orange-300">
            {me?.redemptionScore ?? 0}
          </div>
          <div className="cyber-hud text-[9px] text-slate-500 tracking-normal">
            {where(mySeat)}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="cyber-panel flex items-center justify-between gap-3 px-4 py-3 mb-4">
      <div className="flex items-center gap-2 min-w-0">
        <span className="cyber-question text-base text-hud-cyan truncate">You</span>
        <span className="cyber-hud text-[10px] text-slate-400 tracking-normal">
          {where(mySeat)}
        </span>
      </div>

      <span
        className="font-hud font-black italic text-lg shrink-0"
        style={{ textShadow: "-2px 0 0 rgb(var(--hud-cyan)), 2px 0 0 rgb(var(--hud-magenta))" }}
      >
        VS
      </span>

      {opponent ? (
        <div className="flex items-center gap-2 min-w-0">
          {/* Where they are, not whether you are waiting on them — you never
              are. It is a scoreboard of pace, not of points. */}
          <span className="cyber-hud text-[10px] text-slate-400 tracking-normal shrink-0">
            {where(opponentSeat)}
          </span>
          <span className="cyber-question text-base text-hud-magenta truncate">
            {opponent.name}
          </span>
          <AvatarDisplay
            avatar={opponent.avatar}
            color={opponent.avatarColor}
            accessory={opponent.avatarAccessory}
            size="sm"
          />
        </div>
      ) : (
        <span className="italic text-slate-500 text-sm">bye — no opponent</span>
      )}
    </div>
  );
};

/**
 * One question's outcome as a small chip: ✓, ≈ for a near miss that still
 * scored, ✕, or – for no answer.
 */
const ResultChip: React.FC<{ index: number; answered: boolean; correct: boolean; points: number }> = ({
  index,
  answered,
  correct,
  points,
}) => {
  const close = !correct && points > 0;
  return (
    <div
      className={`flex flex-col items-center justify-center gap-0.5 w-14 py-2 border ${
        correct
          ? "border-hud-green bg-hud-green/10 text-hud-green"
          : close
            ? "border-hud-amber bg-hud-amber/10 text-hud-amber"
            : answered
              ? "border-hud-red bg-hud-red/10 text-hud-red"
              : "border-slate-600 bg-slate-800/60 text-slate-400"
      }`}
      title={close ? "Close — part of the points" : undefined}
    >
      <span className="cyber-hud text-[9px] tracking-normal text-slate-400">Q{index + 1}</span>
      {correct ? <Check size={18} /> : close ? <Target size={18} /> : answered ? <X size={18} /> : <Minus size={18} />}
      <span className="font-mono text-[10px]">{points > 0 ? `+${points}` : "0"}</span>
    </div>
  );
};

/**
 * The end of a match, on the phone of someone in it.
 *
 * This is where a player finds out how they did — every question at once, and
 * where they finished against their opponent. The answers themselves follow
 * at the end of the round, once no other match can still be on them.
 */
const MatchResult: React.FC<{
  lane: PublicLane;
  seat: PublicSeat;
  snapshot: BroadcastSnapshot;
  playerId: string;
}> = ({ lane, seat, snapshot, playerId }) => {
  const results = seat.results ?? [];
  const mine = seat.roundPoints ?? 0;
  const correct = results.filter((result) => result.correct).length;

  const opponentId = lane.playerIds.find((id) => id !== playerId) ?? null;
  const opponent = opponentId
    ? snapshot.players.find((p) => p.id === opponentId)
    : null;
  const opponentSeat = seatsOf(lane).find((candidate) => candidate.playerId === opponentId);
  const theirs = opponentSeat?.roundPoints ?? opponent?.roundScore ?? 0;
  const theirCorrect = (opponentSeat?.results ?? []).filter((r) => r.correct).length;
  const seatMatchup = matchupById(snapshot.bracket ?? [], lane.matchupId);

  if (seatMatchup && sideOf(seatMatchup) === "freeForAll") {
    // The place is only known once every seat in the room is in, which is
    // when the round settles — until then, the points are the whole story.
    const settled = seatMatchup.winnerId !== null;
    const style = seatMatchup.place ? PLACE_STYLES[seatMatchup.place - 1] : null;
    return (
      <div className="py-4 space-y-5">
        <div className="text-center">
          <div className="cyber-hud text-[11px] text-slate-500">Round complete</div>
          <div className={`cyber-question text-3xl mt-1 ${style ? style.tone : "text-white"}`}>
            {style
              ? `${style.medal} ${style.label} this round`
              : settled
                ? `+${mine} points`
                : `${mine} points`}
          </div>
          <div className="text-xs text-slate-400 mt-1">
            {correct}/{results.length} correct
            {style ? ` · ${mine} points` : ""}
          </div>
          {style && (seatMatchup.winBonus ?? 0) > 0 && (
            <div className={`cyber-hud text-xs mt-2 ${style.tone}`}>
              +{seatMatchup.winBonus} place bonus (×{PLACE_MULTIPLIERS[seatMatchup.place! - 1]}) on your total
            </div>
          )}
          {!settled && (
            <div className="text-xs text-slate-500 mt-2">
              The round's places go up when everyone has finished.
            </div>
          )}
        </div>

        <div>
          <div className="cyber-hud text-[10px] text-slate-500 mb-2 text-center">
            Your answers
          </div>
          <div className="flex flex-wrap justify-center gap-2">
            {results.map((result, index) => (
              <ResultChip
                key={index}
                index={index}
                answered={result.answered}
                correct={result.correct}
                points={result.points}
              />
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (lane.redemption) {
    const me = snapshot.players.find((p) => p.id === playerId);
    return (
      <div className="py-4 space-y-5">
        <div className="text-center">
          <div className="cyber-hud text-[11px] text-slate-500">Redemption round complete</div>
          <div className="cyber-question text-3xl mt-1 text-orange-300">+{mine} redemption</div>
          <div className="text-xs text-slate-400 mt-1">
            {correct}/{results.length} correct
            {me ? ` · ${me.redemptionScore ?? 0} redemption points tonight` : ""}
          </div>
        </div>

        <div>
          <div className="cyber-hud text-[10px] text-slate-500 mb-2 text-center">
            Your answers
          </div>
          <div className="flex flex-wrap justify-center gap-2">
            {results.map((result, index) => (
              <ResultChip
                key={index}
                index={index}
                answered={result.answered}
                correct={result.correct}
                points={result.points}
              />
            ))}
          </div>
        </div>

        <p className="text-center text-sm text-slate-400">
          {me?.wildcardUsed
            ? "You have had your wildcard this game — every point still counts towards the redemption prize."
            : "If the next round has an odd seat, the best round on the Redemption Table takes it as a wildcard."}
        </p>
      </div>
    );
  }

  // Matchups are settled on this round's points; a tie falls to total score,
  // which is decided on the desk when the round closes.
  const matchup = matchupById(snapshot.bracket ?? [], lane.matchupId);
  const side = matchup ? sideOf(matchup) : "winners";
  // A first loss is not the end when there is a loser's bracket to fall into,
  // and saying "you lose" without that would send a player home early.
  const losing =
    side === "roundRobin"
      ? "You lose this one — nobody goes out in a round robin"
      : side === "qualifying"
      ? "You lose this one — nobody goes out in qualifying"
      : side === "final" && matchup?.series
        ? `You lose game ${matchup.series.game}`
        : snapshot.losersBracket && side === "winners"
          ? "You lose — down to the loser's bracket"
          : "You lose the match";
  const winning =
    side === "final" && matchup?.series
      ? `You win game ${matchup.series.game}`
      : "You win the match";
  const open = side === "qualifying" || side === "roundRobin";
  const verdict = !opponent
    ? open
      ? { text: "Bye — counts as a win", tone: "text-hud-green" }
      : { text: "Bye — you advance", tone: "text-hud-green" }
    : mine > theirs
      ? { text: winning, tone: "text-hud-green" }
      : mine < theirs
        ? { text: losing, tone: "text-hud-red" }
        : { text: "Dead level — settled on total score", tone: "text-hud-yellow" };
  // The bonus is paid when the round settles; until then, say what it will be.
  const bonus =
    (opponent && mine > theirs) || (!opponent && open)
      ? winBonusFor(mine)
      : 0;

  return (
    <div className="py-4 space-y-5">
      <div className="text-center">
        <div className="cyber-hud text-[11px] text-slate-500">Match complete</div>
        <div className={`cyber-question text-3xl mt-1 ${verdict.tone}`}>{verdict.text}</div>
        {bonus > 0 && (
          <div className="cyber-hud text-xs text-hud-green mt-2">
            +{bonus} win bonus (×{WIN_MULTIPLIER}) on your total
          </div>
        )}
      </div>

      <div className="cyber-panel grid grid-cols-[1fr_auto_1fr] items-center gap-3 px-4 py-4">
        <div className="text-center min-w-0">
          <div className="cyber-hud text-[10px] text-hud-cyan">You</div>
          <div className="font-hud font-black text-3xl text-white tabular-nums">{mine}</div>
          <div className="text-xs text-slate-400">
            {correct}/{results.length} correct
          </div>
        </div>
        <span
          className="font-hud font-black italic text-xl"
          style={{ textShadow: "-2px 0 0 rgb(var(--hud-cyan)), 2px 0 0 rgb(var(--hud-magenta))" }}
        >
          VS
        </span>
        <div className="text-center min-w-0">
          <div className="cyber-hud text-[10px] text-hud-magenta truncate">
            {opponent?.name ?? "No opponent"}
          </div>
          <div className="font-hud font-black text-3xl text-white tabular-nums">
            {opponent ? theirs : "—"}
          </div>
          {opponent && opponentSeat?.results && (
            <div className="text-xs text-slate-400">
              {theirCorrect}/{opponentSeat.results.length} correct
            </div>
          )}
        </div>
      </div>

      <div>
        <div className="cyber-hud text-[10px] text-slate-500 mb-2 text-center">
          Your answers
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          {results.map((result, index) => (
            <ResultChip
              key={index}
              index={index}
              answered={result.answered}
              correct={result.correct}
              points={result.points}
            />
          ))}
        </div>
      </div>

      {snapshot.phase === GamePhase.PLAYING && (
        <p className="text-center text-sm text-slate-400">
          The correct answers go up once every match in the room has finished.
        </p>
      )}
    </div>
  );
};

/**
 * The round, question by question, once it is over: what was asked, the
 * answer — drawn, for the types that have something to draw — and, for a
 * player who played it, what they said.
 */
const RoundReview: React.FC<{
  review: RoundReviewItem[];
  seat: PublicSeat | null;
}> = ({ review, seat }) => (
  <div className="space-y-3">
    <div className="cyber-hud text-[11px] text-slate-500 text-center">
      Answer key
    </div>
    {review.map((item, index) => {
      const result = seat?.results?.[index] ?? null;
      const close = result ? !result.correct && result.points > 0 : false;
      return (
        <div key={`${item.question.id}-${index}`} className="cyber-panel px-4 py-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="cyber-hud text-[9px] text-hud-cyan mb-1">
                Q{String(index + 1).padStart(2, "0")} · {typeInfo(item.question.type).badge}
              </div>
              <div className="cyber-question text-base leading-snug">
                {item.question.text}
              </div>
            </div>
            {result && (
              <span
                className={`shrink-0 mt-1 ${
                  result.correct
                    ? "text-hud-green"
                    : close
                      ? "text-hud-amber"
                      : result.answered
                        ? "text-hud-red"
                        : "text-slate-500"
                }`}
              >
                {result.correct ? <Check size={20} /> : close ? <Target size={20} /> : result.answered ? <X size={20} /> : <Minus size={20} />}
              </span>
            )}
          </div>
          <div className="mt-2">
            <AnswerReveal
              question={item.question}
              reveal={item.reveal}
              responses={item.responses}
              mine={result?.answer ?? null}
              showExplanation={false}
            />
          </div>
          {result && !result.correct && (
            <div className="text-sm mt-1">
              <span className="text-slate-500">You said: </span>
              <span className="text-slate-300">
                {describeAnswer(result.answer, item.question, item.reveal)}
              </span>
              {close && <span className="text-hud-amber"> — close, +{result.points}</span>}
            </div>
          )}
          {result?.correct && (
            <div className="text-xs font-mono text-hud-green mt-1">+{result.points}</div>
          )}
          {item.reveal.explanation && (
            <p className="text-xs text-slate-400 mt-1">{item.reveal.explanation}</p>
          )}
        </div>
      );
    })}
  </div>
);

/** How far into the round this player is, against the rest of the field. */
const SeatProgress: React.FC<{
  seat: PublicSeat;
  snapshot: BroadcastSnapshot;
}> = ({ seat, snapshot }) => {
  const total = snapshot.questionsInRound || 1;
  const ahead = snapshot.lanes
    .flatMap(seatsOf)
    .filter(
      (other) =>
        other.playerId !== seat.playerId && other.completed > seat.completed,
    ).length;

  return (
    <div className="mb-4">
      <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-widest text-slate-500 mb-1">
        {/* Which question this is about, not which one is next: on the
            locked-in beat these two differ, and the beat belongs to the one
            just closed. */}
        <span>
          {seat.status === LaneStatus.REVEAL
            ? `Question ${seat.questionNumber} of ${total} locked in`
            : seat.status === LaneStatus.DONE
              ? `All ${total} questions done`
              : `Question ${Math.min(seat.completed + 1, total)} of ${total}`}
        </span>
        <span>
          {ahead === 0
            ? "you're leading the field"
            : `${ahead} player${ahead === 1 ? " is" : "s are"} ahead`}
        </span>
      </div>
      <div className="h-1.5 w-full bg-slate-800 rounded-full overflow-hidden">
        <div
          className="h-full bg-neon-pink transition-all duration-500"
          style={{ width: `${(seat.completed / total) * 100}%` }}
        />
      </div>
    </div>
  );
};


/**
 * How long a newly granted seat may be missing from the host's snapshots
 * before this phone takes it that the host turned it away. Generous against a
 * slow room link: a late verdict only delays the turned-away screen.
 */
const SEAT_SETTLE_MS = 5000;

const PlayerScreen: React.FC = () => {
  const {
    clientPin,
    currentPlayerId,
    gameName,
    restartGame,
    advanceMyQuestion,
    setCategoryLike,
    voteForCategory,
  } = useGame();
  // The code this phone joined with, kept in view so nobody has to remember
  // it — it only ever lives in this browser and on the host's desk. Read on
  // every render rather than once: the seat is saved a moment after the join
  // lands, and this screen is already up by then.
  const rejoinCode = readSeat(clientPin)?.code ?? null;
  const [snapshot, setSnapshot] = useState<BroadcastSnapshot | null>(() => {
    const stored = readStoredSnapshot();
    return stored?.gamePin === clientPin ? stored : null;
  });
  const [hostSeenAt, setHostSeenAt] = useState(0);
  // When the last snapshot reached this phone, by this phone's clock. Kept
  // apart from `hostSeenAt`, which a heartbeat also moves: only a snapshot
  // says who is in the game.
  const [snapshotAt, setSnapshotAt] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [outOfDate, setOutOfDate] = useState(false);
  const latchedHost = useRef<string | null>(null);
  // This phone wears the host's theme, whatever it wore before it joined.
  useApplyTheme(snapshot?.theme);

  useEffect(() => {
    const unsubscribe = subscribeToMessages((message) => {
      // Only this room's host, so a second game in another tab cannot take
      // the player's screen over.
      if (message.type === "snapshot") {
        if (message.snapshot.gamePin !== clientPin) return;

        // A snapshot from a build this one does not understand is not rendered
        // — it is what turns a phone black in the middle of a round. Fields
        // move between versions, and a moved field reads as `undefined` right
        // up until something calls a method on it.
        if (snapshotFit(message.snapshot) !== "ok") {
          setOutOfDate(true);
          // The game has been redeployed under this phone; go and get it.
          reloadForNewBuild();
          return;
        }

        latchedHost.current = message.snapshot.hostId;
        setSnapshot(message.snapshot);
        setHostSeenAt(Date.now());
        setSnapshotAt(Date.now());
      } else if (message.type === "host-heartbeat") {
        if (latchedHost.current && message.hostId !== latchedHost.current) return;
        // When it got here, not the time the host stamped on it: that is the
        // host's clock, and a phone or projector running a few seconds ahead
        // of it would read every heartbeat as stale and show "no host" for
        // the whole game.
        setHostSeenAt(Date.now());
      }
    });

    // Ask for a snapshot rather than waiting for the host's next change.
    postMessage({ type: "broadcast-hello", hostId: null });
    const clock = setInterval(() => setNow(Date.now()), 1000);

    return () => {
      unsubscribe();
      clearInterval(clock);
    };
  }, [clientPin]);

  const leave = () => {
    if (clientPin && currentPlayerId) {
      postMessage({ type: "player-leave", pin: clientPin, playerId: currentPlayerId });
    }
    restartGame();
  };

  const hostLive = hostSeenAt > 0 && now - hostSeenAt < HOST_TIMEOUT_MS;
  const me = snapshot?.players.find((p) => p.id === currentPlayerId);
  // A latecomer the host turns away is simply gone from the next snapshot,
  // which has to be told apart from a snapshot that is merely older than the
  // join. Two things settle it: this seat has been in a snapshot before, or a
  // snapshot has arrived since the seat was granted and the seat has still
  // not shown up a few seconds on. Seating somebody changes the host's game,
  // so a snapshot with them in it follows within a second or so; when the
  // host turns them away before that one gets here, none ever does. A link
  // slow enough to miss the window shows this screen only until the seat
  // turns up, which clears it.
  const seenInGame = useRef(false);
  const seatSince = useRef({ id: currentPlayerId, at: Date.now() });
  if (seatSince.current.id !== currentPlayerId) {
    seatSince.current = { id: currentPlayerId, at: Date.now() };
    seenInGame.current = false;
  }
  if (me) seenInGame.current = true;
  const turnedAway = Boolean(
    snapshot &&
      currentPlayerId &&
      !me &&
      snapshot.phase !== GamePhase.LOBBY &&
      (seenInGame.current ||
        (snapshotAt > seatSince.current.at && now - seatSince.current.at > SEAT_SETTLE_MS)),
  );

  // The two things this screen is built around: the match this player is in,
  // and their own seat at it.
  const lane = useMemo(
    () =>
      snapshot?.lanes.find((candidate) =>
        candidate.playerIds.includes(currentPlayerId ?? ""),
      ) ?? null,
    [snapshot, currentPlayerId],
  );
  const seat = useMemo(
    () =>
      (lane ? seatsOf(lane) : []).find(
        (candidate) => candidate.playerId === currentPlayerId,
      ) ?? null,
    [lane, currentPlayerId],
  );
  // The snapshot's question carries no answer key, which is the point — and
  // it is exactly what the answer card takes.
  const question = seat?.question ?? null;

  /* --- liking the category this game is on --- */
  const category = snapshot?.category ?? null;
  const likeRow = category
    ? snapshot?.categoryLikes.find((row) => row.categoryId === category.id)
    : undefined;
  const liked = Boolean(
    currentPlayerId && likeRow?.playerIds.includes(currentPlayerId),
  );

  const likeStrip = category && (
    <div className="flex justify-center mt-5">
      <CategoryLikeButton
        category={category}
        count={likeRow?.count ?? 0}
        liked={liked}
        onToggle={(next) => setCategoryLike(category.id, next)}
        compact
      />
    </div>
  );

  const poll = snapshot?.categoryPoll ?? null;
  const ballot = poll && (
    <div className="mt-5">
      <CategoryVotePanel
        poll={poll}
        myVote={currentPlayerId ? (poll.votes[currentPlayerId] ?? null) : null}
        onVote={(categoryId) => voteForCategory(poll.id, categoryId)}
      />
    </div>
  );

  const roundBody = () => {
    if (!lane) {
      return (
        <div className="text-center py-12 text-slate-400">
          {me?.entering
            ? "You are back in the bracket from the next round — watching this one on the big screen."
            : "You are out of the bracket — watching this one on the big screen."}
        </div>
      );
    }

    if (!seat) {
      return (
        <div className="text-center py-12 text-slate-400">
          You are not answering this round — watching your match play out.
        </div>
      );
    }

    if (seat.status === LaneStatus.DONE) {
      // The match is over once both players are through — that is when the
      // seat publishes how it went.
      if (seat.results && snapshot) {
        return (
          <MatchResult
            lane={lane}
            seat={seat}
            snapshot={snapshot}
            playerId={currentPlayerId ?? ""}
          />
        );
      }

      const opponentId = lane.playerIds.find((id) => id !== currentPlayerId);
      const opponent = snapshot?.players.find((p) => p.id === opponentId);

      return (
        <div className="text-center py-12">
          <Flag size={40} className="mx-auto text-hud-green mb-3" />
          <div className="cyber-question text-3xl text-white mb-2">You're through</div>
          <p className="text-slate-400 max-w-sm mx-auto">
            All {snapshot?.questionsInRound} questions locked in.{" "}
            {opponent
              ? `Your results land when ${opponent.name} finishes too.`
              : "Your results are on their way."}
          </p>
        </div>
      );
    }

    if (seat.status === LaneStatus.REVEAL) {
      // A beat to mark the handover, not a verdict: whether it was right is
      // for the end of the match.
      const timedOut = !seat.answered;
      return (
        <div className="text-center py-8">
          <div
            className={`inline-flex items-center justify-center w-20 h-20 rounded-full border-2 mb-4 ${
              timedOut
                ? "border-hud-yellow text-hud-yellow shadow-[0_0_24px_rgb(var(--hud-yellow)/0.35)]"
                : "border-hud-cyan text-hud-cyan shadow-[0_0_24px_rgb(var(--hud-cyan)/0.4)]"
            }`}
          >
            {timedOut ? <TimerOff size={34} /> : <Lock size={34} />}
          </div>
          <div className="cyber-question text-3xl text-white">
            {timedOut ? "Time's up" : "Locked in"}
          </div>
          <p className="cyber-hud text-[10px] text-slate-500 mt-2">
            Results at the end of the match
          </p>

          {/* Keep the clock on your side: take the next one now. The countdown
              below is only a backstop. */}
          <Button
            onClick={advanceMyQuestion}
            variant="neon"
            fullWidth
            className="mt-6 h-14 text-lg flex items-center justify-center gap-2"
          >
            {seat.questionNumber >= (snapshot?.questionsInRound ?? 0)
              ? "FINISH THE ROUND"
              : "NEXT QUESTION"}
            <ArrowRight size={20} />
          </Button>
          <div className="mt-2 text-[11px] font-mono uppercase tracking-widest text-slate-600">
            moves on by itself in {seat.revealSecondsLeft}s
          </div>
        </div>
      );
    }

    if (seat.answered) {
      return (
        <div className="text-center py-12">
          <Lock size={36} className="mx-auto text-hud-cyan mb-3" />
          <div className="cyber-question text-3xl text-white mb-1">Locked in</div>
          <p className="cyber-hud text-[10px] text-slate-500">Sending it…</p>
        </div>
      );
    }

    if (!question) return null;

    return (
      <>
        {seat.timerPaused && (
          <div className="flex items-center justify-center gap-2 text-neon-yellow font-mono uppercase tracking-widest text-xs mb-3">
            <Pause size={14} /> the host paused your clock
          </div>
        )}
        <QuestionCard
          key={`${question.id}-${seat.questionNumber}`}
          question={question}
          timeLeft={seat.timeLeft}
          duration={seat.timerDuration}
          paused={seat.timerPaused}
          compact
        />
      </>
    );
  };

  const body = () => {
    if (outOfDate) {
      return (
        <div className="text-center py-16 space-y-4">
          <div className="text-2xl font-black text-white">
            This page is out of date
          </div>
          <p className="text-slate-400 max-w-sm mx-auto">
            The game was updated while you had it open, so this phone is
            running an older version of it. Reload to join back in — your seat
            and your score are kept.
          </p>
          <Button
            onClick={() => window.location.reload()}
            variant="neon"
            className="mx-auto"
          >
            RELOAD
          </Button>
        </div>
      );
    }

    if (!snapshot) {
      return (
        <div className="text-center text-slate-400 py-16">
          <Hourglass className="mx-auto mb-4 animate-pulse" size={40} />
          <p className="font-mono uppercase tracking-widest">
            Waiting for the host
          </p>
        </div>
      );
    }

    if (turnedAway) {
      return (
        <div className="text-center py-12">
          <Hourglass className="mx-auto mb-4 text-slate-400" size={40} />
          <div className="text-2xl font-black text-white mb-2">
            Not added to this game
          </div>
          <p className="text-slate-400 max-w-sm mx-auto mb-6">
            The host did not deal you into this one. Have a word with them — if
            they want you in, scan the code on the big screen again.
          </p>
          <Button onClick={leave} variant="secondary" className="mx-auto">
            LEAVE
          </Button>
        </div>
      );
    }

    // On the bench: joined after the game started, in the room but not in the
    // field until the host deals them in. The same screen whatever the phase,
    // because nothing on their phone changes until then.
    if (me?.benched) {
      return (
        <div className="text-center py-12">
          <Hourglass className="mx-auto mb-4 text-neon-yellow" size={40} />
          <div className="text-2xl font-black text-white mb-2">
            {me.entering
              ? snapshot.matchPlay === true
                ? "You're in from the next match"
                : "You're in from the next round"
              : "Waiting for the host"}
          </div>
          <p className="text-slate-400 max-w-sm mx-auto">
            {me.entering
              ? snapshot.matchPlay === true
                ? "The host has dealt you in. The same players stay in for a whole match, so you start with everyone else when the next match does."
                : "The host has dealt you in. Hang on for this round to finish — you are in the draw for the next one."
              : "The game had already started, so the host has to let you in. They can see you're here — sit tight. Your score starts from the round you're dealt into."}
          </p>
          {rejoinCode && (
            <div className="mt-6 inline-flex flex-col items-center gap-1 rounded-xl border border-neon-yellow/50 bg-neon-yellow/5 px-6 py-3">
              <span className="text-[11px] font-mono uppercase tracking-widest text-slate-400">
                Your rejoin code
              </span>
              <span className="font-mono text-3xl font-black tracking-[0.3em] text-neon-yellow">
                {rejoinCode}
              </span>
            </div>
          )}
        </div>
      );
    }

    // How the night is shaped, for the standings below: a free-for-all ranks
    // on its own tiebreaks and shows round places in place of redemption.
    const format = gameFormat(snapshot);
    const places = format === "freeForAll" ? placeCounts(snapshot.bracket ?? []) : null;
    // Match play: the night is decided on matches won, and between rounds
    // the match is the race worth showing.
    const inMatches = format === "freeForAll" && snapshot.matchPlay === true;
    const nightOver = snapshot.phase === GamePhase.GAME_OVER;
    const matchesWon = inMatches
      ? matchWins(snapshot.bracket ?? [], nightOver ? undefined : snapshot.totalRounds)
      : null;

    switch (snapshot.phase) {
      case GamePhase.LOBBY:
        return (
          <div className="text-center py-12">
            <div className="text-2xl font-black text-white mb-2">You're in</div>
            <p className="text-slate-400">
              {snapshot.players.length} in the room. The host starts when
              everyone has joined.
            </p>
            {rejoinCode && (
              <div className="mt-6 inline-flex flex-col items-center gap-1 rounded-xl border border-neon-yellow/50 bg-neon-yellow/5 px-6 py-3">
                <span className="text-[11px] font-mono uppercase tracking-widest text-slate-400">
                  Your rejoin code
                </span>
                <span className="font-mono text-3xl font-black tracking-[0.3em] text-neon-yellow">
                  {rejoinCode}
                </span>
                <span className="text-[11px] text-slate-500 max-w-[16rem]">
                  With your name, this gets you back into your seat from any
                  phone. The host has it too.
                </span>
              </div>
            )}
          </div>
        );

      case GamePhase.CATEGORY_SELECT:
        return (
          <RoundIntro snapshot={snapshot} playerId={currentPlayerId}>
            {likeStrip}
          </RoundIntro>
        );

      case GamePhase.PLAYING:
        return (
          <>
            {/* Marked away: two questions ran out on the clock, or the host
                marked them. Said plainly, with the way back, because their
                seat is still live and their clock is still running. */}
            {me?.inactive && seat && seat.status !== LaneStatus.DONE && (
              <div
                role="status"
                className="mb-3 rounded-xl border border-amber-400/60 bg-amber-400/10 px-4 py-3 text-center"
              >
                <div className="font-black text-amber-200">You're marked away</div>
                <p className="text-xs text-amber-100/80 mt-1">
                  The room has stopped waiting on you. Answer a question — or
                  tap NEXT — and you are straight back in.
                </p>
              </div>
            )}
            {roundBody()}
            {likeStrip}
          </>
        );

      default:
        return (
          <>
            {/* How this player's match went — the verdicts they were not
                given during it. */}
            {lane && seat?.results && (
              <MatchResult
                lane={lane}
                seat={seat}
                snapshot={snapshot}
                playerId={currentPlayerId ?? ""}
              />
            )}

            {snapshot.phase === GamePhase.GAME_OVER && (
              <PrizePodium
                players={snapshot.players}
                bracket={snapshot.bracket ?? []}
                championId={snapshot.championId}
                format={format}
                matchPlay={inMatches}
                className="my-4"
              />
            )}

            {/* Match play's moment: where the match stands, or who took it. */}
            {inMatches && snapshot.phase === GamePhase.ROUND_END && (
              <div className="py-2">
                <MatchBoard
                  rounds={snapshot.bracket ?? []}
                  matchNumber={matchNumberOf(snapshot.roundNumber)}
                  totalRounds={snapshot.totalRounds}
                  players={snapshot.players}
                  size="phone"
                  limit={5}
                  meId={currentPlayerId}
                />
              </div>
            )}
            {inMatches && nightOver && (
              <div className="py-2">
                <div className="cyber-hud text-[11px] text-slate-500 mb-2 text-center">
                  Every match
                </div>
                <MatchLedger
                  rounds={snapshot.bracket ?? []}
                  players={snapshot.players}
                  size="phone"
                />
              </div>
            )}

            {/* The free-for-all's moment: who took the round. */}
            {format === "freeForAll" && snapshot.phase === GamePhase.ROUND_END && (
              <div className="py-2">
                <div className="cyber-hud text-[11px] text-slate-500 mb-2 text-center">
                  Round {snapshot.roundNumber} leaderboard
                </div>
                <RoundPlacings
                  round={snapshot.bracket?.[snapshot.roundNumber - 1]}
                  players={snapshot.players}
                  size="phone"
                  limit={5}
                  meId={currentPlayerId}
                />
              </div>
            )}

            {/* The pairings for the round after this one are drawn the moment
                this one is settled, so the wait between rounds can at least
                say who you are playing next. */}
            {format !== "freeForAll" && snapshot.nextRoundMatchups && (
              <MyMatchup
                matchups={snapshot.nextRoundMatchups}
                snapshot={snapshot}
                playerId={currentPlayerId}
                label="Next round"
              />
            )}

            <div className="space-y-2 py-6">
              {format === "freeForAll" && (
                <div className="cyber-hud text-[11px] text-slate-500 text-center">
                  {inMatches ? "The night — most matches won, then total" : "Standings"}
                </div>
              )}
              {(inMatches
                ? matchPlayStandings(
                    snapshot.players,
                    snapshot.bracket ?? [],
                    nightOver ? undefined : snapshot.totalRounds,
                  )
                : format === "freeForAll"
                  ? freeForAllStandings(snapshot.players, snapshot.bracket ?? [])
                  : [...snapshot.players].sort((a, b) => b.score - a.score)
              ).map((player, index) => (
                  <div
                    key={player.id}
                    className={`flex items-center gap-3 p-3 rounded-xl border ${
                      player.id === currentPlayerId
                        ? "bg-slate-800 border-neon-blue"
                        : "bg-slate-900 border-slate-800"
                    } ${player.eliminated ? "opacity-50" : ""}`}
                  >
                    <span className="w-8 text-center font-mono text-slate-500">
                      {index === 0 ? (
                        <Trophy size={16} className="text-yellow-400 mx-auto" />
                      ) : (
                        index + 1
                      )}
                    </span>
                    <AvatarDisplay
                      avatar={player.avatar}
                      color={player.avatarColor}
                      accessory={player.avatarAccessory}
                      size="sm"
                    />
                    {/* Redemption under the name rather than beside it, so
                        the name keeps the row's width on a narrow phone. */}
                    <div className="flex-1 min-w-0 leading-tight">
                      <div className="truncate font-bold text-white">
                        {player.name}
                      </div>
                      {matchesWon && (
                        <div className="font-mono text-[10px] uppercase tracking-widest text-neon-blue">
                          {matchesWon.get(player.id) ?? 0} match
                          {(matchesWon.get(player.id) ?? 0) === 1 ? "" : "es"} won
                        </div>
                      )}
                      {places ? (
                        <div className="font-mono text-[10px] uppercase tracking-widest text-neon-purple">
                          {(places.get(player.id) ?? [])
                            .map((n, i) => (n > 0 ? `${n}× ${PLACE_STYLES[i].label}` : null))
                            .filter(Boolean)
                            .join(" · ") || "—"}
                        </div>
                      ) : (
                        <div className="font-mono text-[10px] uppercase tracking-widest text-orange-300">
                          R {player.redemptionScore ?? 0}
                        </div>
                      )}
                    </div>
                    {!player.eliminated && player.wildcardUsed && (
                      <span className="font-mono text-[10px] uppercase tracking-widest text-neon-yellow">
                        wildcard
                      </span>
                    )}
                    <span className="font-mono font-bold text-neon-pink">
                      {player.score}
                    </span>
                  </div>
                ))}
            </div>
            {/* Every match is finished, so the answers can go up without
                spoiling anyone's question. */}
            {snapshot.roundReview && snapshot.roundReview.length > 0 && (
              <div className="pb-4">
                <RoundReview review={snapshot.roundReview} seat={seat} />
              </div>
            )}
            {likeStrip}
            {ballot}
          </>
        );
    }
  };

  const guide = (() => {
    switch (snapshot?.phase) {
      case GamePhase.PLAYING:
        return "playing" as const;
      case GamePhase.CATEGORY_SELECT:
        return "categorySelect" as const;
      case GamePhase.ROUND_END:
        return "roundEnd" as const;
      case GamePhase.GAME_OVER:
        return "gameOver" as const;
      default:
        return "join" as const;
    }
  })();

  const showingQuestion =
    snapshot?.phase === GamePhase.PLAYING &&
    seat?.status === LaneStatus.ANSWERING &&
    !seat.answered &&
    !!seat.question;

  return (
    <div className="min-h-screen tron-backdrop text-white p-4 flex flex-col">
      <header className="flex items-center justify-between mb-4">
        <div>
          <div className="text-lg font-black tracking-tighter text-transparent bg-clip-text bg-gradient-to-r from-neon-blue to-neon-pink">
            OMNI<span className="text-white">TRIVIA</span>
          </div>
          <CodeRedBadge size="sm" label="" className="my-1" />
          <NeonNoelBadge size="sm" label="" className="my-1" />
          <div className="text-xs font-mono uppercase tracking-widest text-slate-500">
            {snapshot?.gameName || gameName} · PIN {clientPin}
            {rejoinCode && <span className="text-neon-yellow/80"> · code {rejoinCode}</span>}
          </div>
        </div>

        <div className="flex items-center gap-3">
          {me && (
            <div className="flex items-center gap-2">
              <AvatarDisplay
                avatar={me.avatar}
                color={me.avatarColor}
                accessory={me.avatarAccessory}
                size="sm"
              />
              <div className="text-right">
                <div className="text-sm font-bold leading-none">{me.name}</div>
                <div className="text-xs font-mono text-neon-pink">
                  {me.score}
                </div>
              </div>
            </div>
          )}
          <span
            className={`flex items-center gap-1 text-xs font-mono uppercase ${
              hostLive ? "text-neon-green" : "text-red-500 animate-pulse"
            }`}
          >
            <Radio size={12} />
            {hostLive ? "live" : "no host"}
          </span>
        </div>
      </header>

      <main className="flex-1 flex flex-col justify-center max-w-3xl w-full mx-auto">
        <Instructions guide={guide} className="mb-4" />

        {snapshot?.phase === GamePhase.PLAYING && lane && seat && (
          <>
            <OpponentStrip
              lane={lane}
              snapshot={snapshot}
              playerId={currentPlayerId ?? ""}
            />
            <SeatProgress seat={seat} snapshot={snapshot} />
          </>
        )}

        {showingQuestion && seat?.question && (
          <QuestionPanel
            text={seat.question.text}
            number={seat.questionNumber}
            total={snapshot?.questionsInRound}
            category={snapshot?.category?.name ?? seat.question.category}
            className="mb-4"
          />
        )}
        {body()}
      </main>

      <footer className="pt-4 text-center">
        <button
          onClick={leave}
          className="text-xs font-mono uppercase tracking-widest text-slate-600 hover:text-slate-300"
        >
          Leave game
        </button>
      </footer>
    </div>
  );
};

export default PlayerScreen;
