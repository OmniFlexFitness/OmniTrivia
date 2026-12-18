import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  BracketRound,
  BroadcastSnapshot,
  Category,
  GamePhase,
  LaneStatus,
  Matchup,
  PublicLane,
  PublicPlayer,
  QuestionType,
  RoundReviewItem,
} from "../types";
import {
  PLAYER_ATTACH_TIMEOUT_MS,
  attachRoomChannel,
  canReachOtherDevices,
  detachRoomChannel,
  joinUrl,
  pinFromUrl,
  pinViewToUrl,
  postMessage,
  readStoredSnapshot,
  reloadForNewBuild,
  roomFailureReason,
  snapshotFit,
  subscribeToMessages,
} from "../services/broadcastBus";
import { publicAwayIds, seatsOf } from "../services/snapshot";
import { useApplyTheme } from "../services/theme";
import CodeRedBadge from "./CodeRedBadge";
import NeonNoelBadge from "./NeonNoelBadge";
import AvatarDisplay from "./AvatarDisplay";
import PrizePodium from "./PrizePodium";
import BracketView, { MatchupCard, SideTag } from "./BracketView";
import RoundPlacings from "./RoundPlacings";
import MatchBoard, { MatchLedger } from "./MatchBoard";
import { PLACE_MULTIPLIER_TEXT } from "./FreeForAllToggle";
import {
  categoryOfMatch,
  freeForAllStandings,
  gameFormat,
  isFreeForAllRound,
  isMatchCloser,
  matchCountFor,
  matchLength,
  matchNumberOf,
  matchPlayStandings,
  matchWinnerId,
  matchWins,
  placeCounts,
  seriesScore,
  sideOf,
} from "../services/bracket";
import { MATCH_ROUNDS, WIN_MULTIPLIER } from "../constants";
import {
  DEFAULT_BROADCAST_SUBTITLE,
  DEFAULT_BROADCAST_TITLE,
  renderBroadcastText,
} from "../services/broadcastText";
import JoinCode from "./JoinCode";
import QRCode from "react-qr-code";
import { awaitingHost, takesNewPlayers } from "../services/latecomers";
import CategoryVotePanel from "./CategoryVotePanel";
import SpectatorWheel from "./SpectatorWheel";
import { GLOSSARY, SCORING_RULES } from "../content/instructions";
import { CHOICE_KEYS, QuestionPanel, accentStyle } from "./CyberQuestion";
import PinBoard, { QuestionImage } from "./answers/PinBoard";
import AnswerReveal from "./answers/AnswerReveal";
import { formatNumber, typeInfo } from "../services/questionTypes";
import {
  Check,
  CheckCircle2,
  Crown,
  Flag,
  Heart,
  Hourglass,
  Lock,
  Radio,
  Swords,
  TimerOff,
  Trophy,
  Users,
  X,
} from "lucide-react";

/**
 * The broadcast interface: the screen on the projector that the whole room
 * watches. It renders the host's snapshot and nothing else — there are no
 * controls here, and no way for anything on this screen to change the game.
 *
 * It follows the field rather than setting its pace. Each matchup plays at its
 * own speed, so the big screen holds whichever question the slowest table is
 * still working on, and says so when every table is through it — nothing
 * more. Nobody is told whether they were right until their match is over, and
 * the answers themselves go up as an answer key once the whole round is. The
 * race board is where the room watches the faster tables pull ahead.
 */

/** No word from the host window for this long and we say so on screen. */
const HOST_TIMEOUT_MS = 8000;

/* ------------------------------------------------------------------ *
 * Shared pieces
 * ------------------------------------------------------------------ */

const CountdownRing: React.FC<{
  timeLeft: number;
  duration: number;
  paused: boolean;
}> = ({ timeLeft, duration, paused }) => {
  const radius = 76;
  const circumference = 2 * Math.PI * radius;
  const fraction = Math.max(0, Math.min(1, duration ? timeLeft / duration : 0));
  const urgent = timeLeft <= 5;

  return (
    <div className="relative w-48 h-48 shrink-0">
      {/* Unclipped, so the glow fades out on its own instead of stopping dead
          at the edge of the drawing — the ring sits only 7 units inside it. */}
      <svg className="w-full h-full -rotate-90 overflow-visible" viewBox="0 0 180 180" overflow="visible">
        <circle
          cx="90"
          cy="90"
          r={radius}
          fill="none"
          style={{ stroke: "rgb(var(--slate-800))" }}
          strokeWidth="14"
        />
        <circle
          cx="90"
          cy="90"
          r={radius}
          fill="none"
          strokeWidth="14"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - fraction)}
          style={{
            // Set as a style, not an attribute: the colour is a theme
            // variable, and SVG attributes do not read those.
            stroke: urgent ? "rgb(var(--hud-alarm))" : "rgb(var(--neon-blue))",
            transition: "stroke-dashoffset 1s linear, stroke 0.3s ease",
            // A tight core and a wide, faint halo: a soft falloff rather
            // than one heavy blur with a visible outer edge.
            filter: `drop-shadow(0 0 4px ${urgent ? "rgb(var(--hud-alarm))" : "rgb(var(--neon-blue))"}) drop-shadow(0 0 14px ${urgent ? "rgb(var(--hud-alarm) / 0.55)" : "rgb(var(--neon-blue) / 0.5)"})`,
          }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <div
          className={`text-6xl font-black font-mono ${urgent ? "text-hud-alarm animate-pulse-fast" : "text-white"}`}
        >
          {Math.max(0, timeLeft)}
        </div>
        <div className="text-[11px] font-mono uppercase tracking-widest text-slate-500">
          {paused ? "paused" : "seconds"}
        </div>
      </div>
    </div>
  );
};

/**
 * Where the room is on the question it is being shown: how many matchups are
 * through it, and which players have locked an answer in. Locked in, never
 * right or wrong — that is for the end of the match.
 */
const RoomProgress: React.FC<{
  snapshot: BroadcastSnapshot;
  players: PublicPlayer[];
}> = ({ snapshot, players }) => {
  const answered = new Set(snapshot.answeredPlayerIds);
  const lockedIn = snapshot.roomLockedIn;
  const waiting = Math.max(0, snapshot.lanesInPlay - snapshot.lanesCompleted);
  const progress = snapshot.lanesInPlay
    ? (snapshot.lanesCompleted / snapshot.lanesInPlay) * 100
    : 0;
  // Players who have gone away: in none of the counts above, and marked as
  // such here so the room can see the screen is not holding for them.
  const away = publicAwayIds(snapshot);
  const awayCount = snapshot.activePlayerIds.filter((id) => away.has(id)).length;
  // Who is through the room's question at all — answered, timed out, or
  // closed from the desk. Only an answer earns the lock: drawing one on
  // everybody once the room is through put an answer on the screen for
  // players who never gave one.
  const seats = new Map(
    snapshot.lanes.flatMap(seatsOf).map((seat) => [seat.playerId, seat]),
  );
  const isThrough = (id: string): boolean => {
    const seat = seats.get(id);
    if (!seat) return lockedIn;
    return seat.status === LaneStatus.DONE || seat.completed >= snapshot.questionNumber;
  };

  return (
    <div className="w-full cyber-panel p-5">
      <div className="flex items-end justify-between mb-3">
        <div>
          <div className="font-hud text-5xl font-black text-hud-green leading-none">
            {snapshot.lanesCompleted}
            <span className="text-2xl text-slate-600">
              /{snapshot.lanesInPlay}
            </span>
          </div>
          <div className="cyber-hud text-[10px] text-slate-500 mt-2">
            tables through it
          </div>
        </div>
        <div className="text-right">
          <div
            className={`font-hud text-5xl font-black leading-none ${waiting > 0 ? "text-hud-yellow" : "text-slate-700"}`}
          >
            {waiting}
          </div>
          <div className="cyber-hud text-[10px] text-slate-500 mt-2">
            still on it
          </div>
        </div>
      </div>

      <div className="cyber-timer h-3">
        <div
          className="cyber-timer-fill"
          style={{ width: `${progress}%` }}
        />
      </div>

      <div className="flex flex-wrap gap-2 mt-4">
        {snapshot.activePlayerIds.map((id) => {
          const player = players.find((p) => p.id === id);
          if (!player) return null;
          const isIn = answered.has(id);
          const isAway = !isIn && away.has(id);
          // Through the question with nothing locked in: the clock ran out,
          // or the desk closed it.
          const noAnswer = !isIn && !isAway && isThrough(id);

          return (
            <div
              key={id}
              className={`relative transition-all duration-300 ${
                isIn
                  ? "opacity-100 scale-100"
                  : noAnswer
                    ? "opacity-60 grayscale scale-95"
                    : "opacity-30 grayscale scale-95"
              }`}
              title={
                isAway
                  ? `${player.name} — away`
                  : noAnswer
                    ? `${player.name} — no answer`
                    : player.name
              }
            >
              <AvatarDisplay
                avatar={player.avatar}
                color={player.avatarColor}
                accessory={player.avatarAccessory}
                size="md"
              />
              {isIn && (
                <span className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full flex items-center justify-center bg-slate-950 border border-hud-cyan text-hud-cyan">
                  <Lock size={10} />
                </span>
              )}
              {noAnswer && (
                <span className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full flex items-center justify-center bg-slate-950 border border-hud-yellow text-hud-yellow">
                  <TimerOff size={10} />
                </span>
              )}
              {isAway && (
                <span className="absolute -bottom-1 -right-1 h-5 px-1 rounded-full flex items-center justify-center bg-slate-950 border border-slate-500 text-[9px] font-mono text-slate-300">
                  zz
                </span>
              )}
            </div>
          );
        })}
      </div>

      {awayCount > 0 && (
        <div className="cyber-hud text-[10px] text-slate-500 mt-3">
          {awayCount} away — not waited on · answer to jump back in
        </div>
      )}
    </div>
  );
};

/**
 * The race board: every player, and how far through the round they are.
 *
 * This is the part of the screen that makes an asynchronous round readable
 * from the back of the room. Players inside one matchup are stacked together
 * so the duel still reads as a duel — but they get a bar each, because one of
 * them being three questions clear of the other is the whole drama of the
 * format and a single bar per table would hide it.
 */
const LaneRace: React.FC<{
  lanes: PublicLane[];
  players: PublicPlayer[];
  questionsInRound: number;
}> = ({ lanes, players, questionsInRound }) => {
  if (lanes.length === 0) return null;

  const playerOf = (id: string) => players.find((p) => p.id === id);
  const total = questionsInRound || 1;

  // The table with the furthest-along player first, so the leaders sit at the
  // top of the board.
  const ordered = [...lanes].sort(
    (a, b) =>
      Math.max(0, ...seatsOf(b).map((seat) => seat.completed)) -
      Math.max(0, ...seatsOf(a).map((seat) => seat.completed)),
  );

  return (
    <div className="w-full cyber-panel p-4">
      <div className="cyber-hud text-[10px] text-slate-500 mb-3">
        The field
      </div>
      <div className="space-y-3">
        {ordered.map((lane) => (
          <div
            key={lane.id}
            className={`space-y-1.5 border-l-2 pl-2 ${
              lane.redemption ? "border-orange-400/50" : "border-slate-800"
            }`}
          >
            {lane.redemption && (
              <div className="cyber-hud text-[9px] text-orange-300">
                Redemption table
              </div>
            )}
            {seatsOf(lane).map((seat) => {
              const player = playerOf(seat.playerId);
              // Somebody who has left the game: their seat is retired, and
              // the room has no name to put on it.
              if (!player) return null;
              const done = seat.status === LaneStatus.DONE;

              return (
                <div key={seat.playerId} className="space-y-1">
                  <div className="flex items-center gap-2 text-sm">
                    <span className="flex-1 truncate font-bold text-white">
                      {player.name}
                    </span>
                    {/* Points only once this match is over — a live score
                        is a verdict on every answer. */}
                    {seat.roundPoints !== null && (
                      <span className="font-mono text-neon-green shrink-0">
                        {seat.roundPoints}
                      </span>
                    )}
                    <span
                      className={`font-mono text-xs shrink-0 w-16 text-right ${done ? "text-neon-green" : "text-slate-500"}`}
                    >
                      {done ? (
                        <span className="flex items-center justify-end gap-1">
                          <Flag size={11} /> done
                        </span>
                      ) : (
                        `Q${Math.min(seat.completed + 1, total)}/${total}`
                      )}
                    </span>
                  </div>
                  <div className="h-2 w-full bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className={`h-full transition-all duration-700 ${done ? "bg-neon-green" : "bg-neon-pink"}`}
                      style={{ width: `${(seat.completed / total) * 100}%` }}
                    />
                  </div>
                </div>
              );
            })}
            {seatsOf(lane).length === 0 && (
              <div className="text-xs font-mono uppercase tracking-widest text-slate-600">
                nobody answering at this table
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};

/**
 * What kind of round a draw is, for a heading: qualifying, the seeded
 * bracket, or a game of the final series.
 */
const roundKind = (matchups: Matchup[] | null | undefined): string | null => {
  const first = matchups?.[0];
  if (!first) return null;
  if (sideOf(first) === "freeForAll") {
    return `Free-for-all — everyone against everyone · top 3 count ${PLACE_MULTIPLIER_TEXT}`;
  }
  if (sideOf(first) === "roundRobin") {
    return `Round robin — nobody goes out · wins count ×${WIN_MULTIPLIER}`;
  }
  if (sideOf(first) === "qualifying") {
    return `Qualifying — nobody goes out · wins count ×${WIN_MULTIPLIER}`;
  }
  if (first.series) {
    const score = seriesScore(first);
    return score && first.winnerId
      ? `Grand final · game ${score.game} of ${score.bestOf} · series ${score.winsA}–${score.winsB}`
      : `Grand final · game ${first.series.game} of ${first.series.bestOf} · series ${first.series.winsA}–${first.series.winsB}`;
  }
  if (first.seedA) return "The bracket — seeded on total score";
  return null;
};

/** The pairing strip: who each player is up against this round. */
const MatchupStrip: React.FC<{
  matchups: Matchup[];
  players: PublicPlayer[];
  title: string;
}> = ({ matchups, players, title }) => {
  const nameOf = (id: string | null) =>
    id ? (players.find((p) => p.id === id)?.name ?? "Unknown") : null;
  const playerOf = (id: string | null) =>
    id ? players.find((p) => p.id === id) : undefined;

  if (matchups.length === 0) return null;

  return (
    <div className="w-full">
      <div className="text-center text-xs font-mono uppercase tracking-[0.3em] text-slate-500 mb-3">
        {title}
      </div>
      <div className="flex flex-wrap justify-center gap-3">
        {matchups.map((matchup) => {
          const a = playerOf(matchup.playerAId);
          const b = playerOf(matchup.playerBId);

          return (
            <div
              key={matchup.id}
              className={`flex items-center gap-3 bg-slate-900/70 border rounded-full pl-2 pr-4 py-2 ${
                sideOf(matchup) === "final"
                  ? "border-yellow-400/70"
                  : sideOf(matchup) === "losers"
                    ? "border-orange-400/50"
                    : "border-slate-800"
              }`}
            >
              <SideTag side={sideOf(matchup)} />
              <AvatarDisplay
                avatar={a?.avatar ?? "❔"}
                color={a?.avatarColor}
                accessory={a?.avatarAccessory}
                size="sm"
              />
              <span
                className={`font-bold ${matchup.winnerId === matchup.playerAId ? "text-green-400" : "text-white"}`}
              >
                {matchup.seedA ? (
                  <span className="mr-1 font-mono text-slate-500">#{matchup.seedA}</span>
                ) : null}
                {nameOf(matchup.playerAId)}
              </span>
              <Swords size={14} className="text-neon-pink" />
              {matchup.playerBId ? (
                <>
                  <span
                    className={`font-bold ${matchup.winnerId === matchup.playerBId ? "text-green-400" : "text-white"}`}
                  >
                    {matchup.seedB ? (
                      <span className="mr-1 font-mono text-slate-500">#{matchup.seedB}</span>
                    ) : null}
                    {nameOf(matchup.playerBId)}
                  </span>
                  {matchup.wildcardId === matchup.playerBId && (
                    <span className="cyber-hud text-[10px] text-hud-yellow">
                      wildcard
                    </span>
                  )}
                  <AvatarDisplay
                    avatar={b?.avatar ?? "❔"}
                    color={b?.avatarColor}
                    accessory={b?.avatarAccessory}
                    size="sm"
                  />
                </>
              ) : (
                <span className="italic text-slate-500">bye</span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

/**
 * The four terms the wall has room for — the shape of the night, start to
 * finish: qualifying rounds nobody goes out of, a bracket seeded on what they
 * built, a Redemption Table for anybody knocked out, and a best-of-3 final.
 */
const WALL_TERMS = ["Qualifying round", "Seeding", "Redemption Table", "Final series"];
/** A free-for-all has none of those: the format and its bonus are the rules. */
const FREE_FOR_ALL_TERMS = ["Free-for-all", "Round places"];

/**
 * The rules, on the wall.
 *
 * Nobody in the room has read anything, and the format is unusual enough that
 * "why is she on question five and I'm on question two" is the first thing
 * somebody asks. Answering it on the big screen, before the first question,
 * saves the host explaining it over a microphone.
 */
const RoomRules: React.FC<{
  compact?: boolean;
  freeForAll?: boolean;
  matchPlay?: boolean;
}> = ({ compact = false, freeForAll = false, matchPlay = false }) => {
  if (compact && freeForAll) {
    return (
      <div className="flex flex-wrap justify-center gap-x-8 gap-y-2 text-lg text-slate-400">
        <span>
          <span className="text-neon-purple font-bold">Everyone</span> against
          everyone
        </span>
        <span>
          <span className="text-neon-blue font-bold">Your own pace</span> — no
          waiting
        </span>
        <span>
          <span className="text-neon-green font-bold">Answer fast</span> for more
          points
        </span>
        <span>
          <span className="text-yellow-300 font-bold">Top 3</span> each round
          count {PLACE_MULTIPLIER_TEXT}
        </span>
        <span>
          <span className="text-neon-yellow font-bold">Last question</span>{" "}
          counts double
        </span>
      </div>
    );
  }

  if (compact) {
    return (
      <div className="flex flex-wrap justify-center gap-x-8 gap-y-2 text-lg text-slate-400">
        <span>
          <span className="text-neon-pink font-bold">One opponent</span> per
          round
        </span>
        <span>
          <span className="text-neon-blue font-bold">Your own pace</span> — no
          waiting
        </span>
        <span>
          <span className="text-neon-green font-bold">Answer fast</span> for more
          points
        </span>
        <span>
          <span className="text-cyan-300 font-bold">Win</span> and your round
          counts ×{WIN_MULTIPLIER}
        </span>
        <span>
          <span className="text-neon-yellow font-bold">Last question</span>{" "}
          counts double
        </span>
        <span>
          <span className="text-orange-300 font-bold">Knocked out?</span> Keep
          playing for redemption
        </span>
      </div>
    );
  }

  return (
    <div className="w-full max-w-5xl bg-slate-900/70 border border-slate-800 rounded-2xl p-6">
      <div className="text-center text-sm font-mono uppercase tracking-[0.3em] text-slate-500 mb-4">
        How this works
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-3">
        {(freeForAll ? FREE_FOR_ALL_TERMS : WALL_TERMS)
          .map((term) => GLOSSARY.find((entry) => entry.term === term))
          .filter((entry): entry is (typeof GLOSSARY)[number] => Boolean(entry))
          .map((entry) => (
          <div key={entry.term} className="flex gap-3">
            <span className="text-neon-pink font-black shrink-0 w-24 text-right">
              {entry.term}
            </span>
            <span className="text-slate-300 text-left flex-1">
              {entry.definition}
            </span>
          </div>
        ))}
      </div>
      <div className="mt-5 pt-4 border-t border-slate-800 flex flex-wrap justify-center gap-x-8 gap-y-2 text-slate-400">
        {SCORING_RULES.slice(0, freeForAll ? 3 : 4).map((rule) => (
          <span key={rule} className="text-base">
            <span className="text-neon-green">▸</span> {rule}
          </span>
        ))}
        {freeForAll && matchPlay && (
          <span className="text-base">
            <span className="text-neon-blue">▸</span> Match play: every{" "}
            {MATCH_ROUNDS} categories are one match, everyone starts it level,
            and the best score across them wins it
          </span>
        )}
      </div>
    </div>
  );
};

/** What the room has liked so far, for the between-rounds screens. */
const LikedStrip: React.FC<{ snapshot: BroadcastSnapshot }> = ({ snapshot }) => {
  const liked = snapshot.categoryLikes.filter((row) => row.count > 0);
  if (liked.length === 0) return null;

  return (
    <div className="flex flex-wrap justify-center items-center gap-3">
      <span className="text-xs font-mono uppercase tracking-[0.3em] text-slate-500">
        Liked tonight
      </span>
      {liked.map((row) => (
        <span
          key={row.categoryId}
          className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-slate-900 border border-neon-pink/40 text-white"
        >
          <span>{row.icon}</span>
          <span className="font-bold">{row.name}</span>
          <span className="flex items-center gap-1 font-mono text-neon-pink">
            <Heart size={13} className="fill-current" />
            {row.count}
          </span>
        </span>
      ))}
    </div>
  );
};

/* ------------------------------------------------------------------ *
 * Phase views
 * ------------------------------------------------------------------ */

/**
 * How a display on its own device is getting on with reaching the room.
 * "local" is the projector window beside the host's own, which needs no
 * network at all.
 */
type RoomLink = "local" | "connecting" | "connected" | "unreachable" | "denied";

/**
 * Pointing a screen at a game from scratch.
 *
 * A TV's browser, a second laptop, a projector's own stick: none of them is
 * the host's machine, so none of them can hear the host's window directly.
 * Typing the PIN reaches the room the same way a phone does.
 */
const CastPinForm: React.FC<{ onPin: (pin: string) => void }> = ({ onPin }) => {
  const [value, setValue] = useState("");
  const valid = /^\d{4}$/.test(value);

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (valid) onPin(value);
      }}
      className="flex items-center justify-center gap-3"
    >
      <input
        value={value}
        onChange={(event) => setValue(event.target.value.replace(/\D/g, "").slice(0, 4))}
        inputMode="numeric"
        placeholder="PIN"
        aria-label="Game PIN"
        className="w-48 bg-slate-900 border border-slate-600 rounded-xl px-4 py-3 text-4xl text-center font-mono tracking-[0.3em] text-white focus:border-neon-blue outline-none"
      />
      <button
        type="submit"
        disabled={!valid}
        className="px-6 py-4 rounded-xl border border-neon-blue text-neon-blue font-bold uppercase tracking-widest disabled:opacity-40"
      >
        Show this game
      </button>
    </form>
  );
};

const StandbyStage: React.FC<{
  snapshot: BroadcastSnapshot | null;
  pin?: string | null;
  link?: RoomLink;
  onPin?: (pin: string) => void;
}> = ({ snapshot, pin = null, link = "local", onPin }) => (
  <div className="flex-1 flex flex-col items-center justify-center text-center gap-6">
    {/* The host's words, not the app's: "Trivia" and "Elevate · today's
        date" until they change them from the desk. */}
    <div className="text-6xl md:text-8xl font-black tracking-tighter text-transparent bg-clip-text bg-gradient-to-r from-neon-blue to-neon-pink pb-2">
      {renderBroadcastText(snapshot?.broadcastTitle, DEFAULT_BROADCAST_TITLE)}
    </div>

    {snapshot?.gamePin ? (
      <>
        <div className="text-4xl md:text-5xl font-black text-white">
          {renderBroadcastText(snapshot.broadcastSubtitle, DEFAULT_BROADCAST_SUBTITLE)}
        </div>
        <div className="text-2xl text-slate-400 font-mono uppercase tracking-widest">
          Scan to join, or type the PIN
        </div>
        <JoinCode pin={snapshot.gamePin} size="lg" />
        <div className="flex items-center gap-3 text-2xl text-slate-300">
          <Users className="text-neon-pink" />
          {snapshot.players.length} in the room
        </div>
        <div className="flex flex-wrap justify-center gap-4 max-w-4xl mt-4">
          {snapshot.players.map((player) => (
            <div key={player.id} className="flex flex-col items-center gap-1">
              <AvatarDisplay
                avatar={player.avatar}
                color={player.avatarColor}
                accessory={player.avatarAccessory}
                size="lg"
              />
              <span className="font-bold text-slate-200">{player.name}</span>
            </div>
          ))}
        </div>

        <RoomRules
          freeForAll={snapshot.freeForAll === true}
          matchPlay={snapshot.matchPlay === true}
        />
      </>
    ) : (
      <div className="max-w-2xl space-y-5">
        <div className="text-2xl text-slate-300 animate-pulse font-mono">
          {pin
            ? link === "connecting"
              ? `CONNECTING TO PIN ${pin}…`
              : link === "denied"
                ? "THE GAME SERVER IS REFUSING THIS SCREEN"
                : link === "unreachable"
                  ? `CAN'T REACH PIN ${pin} YET`
                  : `WAITING FOR PIN ${pin}`
            : "WAITING FOR THE HOST"}
        </div>
        <p className="text-slate-500">
          {pin
            ? link === "denied"
              ? "The room database's rules have not been published, so no device can follow a game. The host has to run npm run rules:deploy (see MULTIPLAYER.md)."
              : link === "unreachable"
                ? "This screen has no working connection to the game server. It keeps trying — check the Wi-Fi on this device."
                : "Keep this window open and full screen. It picks the game up as soon as the host publishes it, and follows it from here on."
            : canReachOtherDevices()
              ? "Opened on the host's own machine, this follows the host window by itself. On any other screen — a TV's browser, a second laptop — type the game's PIN."
              : "Keep this window open on the big screen. It follows the host window automatically — they have to be the same browser on the same machine."}
        </p>
        {onPin && canReachOtherDevices() && <CastPinForm onPin={onPin} />}
      </div>
    )}
  </div>
);

/**
 * Between rounds, on the big screen.
 *
 * The room used to watch a spinning emoji here. It now watches the wheel
 * itself: the same slices the host is turning, turning with them, stopping on
 * the same category. Nothing about which category that will be reaches this
 * window before the host's wheel has stopped — see `SpectatorWheel`.
 */
const RoundIntroStage: React.FC<{ snapshot: BroadcastSnapshot }> = ({
  snapshot,
}) => {
  const bracketRound = snapshot.bracket[snapshot.roundNumber - 1];
  // Absent from a snapshot written by a build older than the wheel; that game
  // still runs, it just gets the screen it had before.
  const slices = snapshot.wheelSlices ?? [];
  // Named by the wheel on *this* screen once it has stopped, so the room is not
  // read the answer while it is still watching the wheel travel to it.
  const [settled, setSettled] = useState<Category | null>(null);

  return (
    <div className="flex-1 min-h-0 flex flex-col items-center justify-center gap-6 text-center">
      <div className="text-3xl font-mono uppercase tracking-[0.4em] text-slate-500">
        Round {snapshot.roundNumber} of {snapshot.totalRounds}
      </div>

      {slices.length > 0 ? (
        <>
          <SpectatorWheel
            categories={slices}
            spinning={snapshot.wheelSpinning}
            landed={snapshot.category}
            roundNumber={snapshot.roundNumber}
            onSettled={setSettled}
            className="w-[30vh] h-[30vh] shrink-0"
          />
          {settled ? (
            <div className="cyber-question text-7xl text-white neon-text neon-pop">
              {settled.icon} {settled.name}
            </div>
          ) : (
            <div
              className={`text-4xl font-black ${
                snapshot.wheelSpinning || snapshot.category
                  ? "text-white animate-pulse"
                  : "text-slate-400"
              }`}
            >
              {snapshot.wheelSpinning || snapshot.category
                ? "SPINNING FOR THE CATEGORY…"
                : "CATEGORY UP NEXT"}
            </div>
          )}
        </>
      ) : snapshot.wheelSpinning ? (
        <div className="flex flex-col items-center gap-6">
          <div className="text-8xl animate-spin-slow">🎡</div>
          <div className="text-4xl font-black text-white animate-pulse">
            SPINNING FOR THE CATEGORY…
          </div>
        </div>
      ) : !snapshot.category ? (
        <div className="flex flex-col items-center gap-6">
          <div className="text-8xl">🎡</div>
          <div className="text-4xl font-black text-slate-400">
            CATEGORY UP NEXT
          </div>
          <div className="text-xl font-mono uppercase tracking-widest text-slate-600">
            Waiting on the host to spin
          </div>
        </div>
      ) : (
        <div className="flex flex-col items-center gap-4 neon-pop">
          <div
            className={`w-40 h-40 rounded-full flex items-center justify-center text-8xl ${snapshot.category.color} shadow-[0_0_60px_rgba(255,255,255,0.25)]`}
          >
            {snapshot.category.icon}
          </div>
          <div className="text-7xl font-black text-white neon-text">
            {snapshot.category.name}
          </div>
        </div>
      )}

      {bracketRound && isFreeForAllRound(bracketRound) ? (
        <div className="text-xl font-mono uppercase tracking-[0.25em] text-neon-purple">
          {roundKind(bracketRound.matchups)}
          {snapshot.matchPlay === true && (
            <div className="mt-2 text-neon-blue">
              Match {matchNumberOf(snapshot.roundNumber)} of{" "}
              {matchCountFor(snapshot.totalRounds)} · category{" "}
              {categoryOfMatch(snapshot.roundNumber)} of{" "}
              {matchLength(matchNumberOf(snapshot.roundNumber), snapshot.totalRounds)} ·
              best score across the match wins it
            </div>
          )}
        </div>
      ) : bracketRound ? (
        <MatchupStrip
          matchups={bracketRound.matchups}
          players={snapshot.players}
          title={roundKind(bracketRound?.matchups) ?? "This round's head-to-heads"}
        />
      ) : null}

      <RoomRules compact freeForAll={snapshot.freeForAll === true} />
    </div>
  );
};

/**
 * How the room is told to answer, under the question on the big screen.
 * Never marked: the answer waits for the end of the round, where it goes up
 * in the answer key. Every type gets a layout that says what kind of answer
 * is wanted before anyone has read the small print — two slabs for true or
 * false, a map for a pin, tiles for a scramble.
 */
const BroadcastOptions: React.FC<{ snapshot: BroadcastSnapshot }> = ({
  snapshot,
}) => {
  const question = snapshot.question;
  if (!question) return null;
  const info = typeInfo(question.type);

  const caption = (
    <div className="cyber-hud text-center text-sm text-slate-400 mt-3">
      {info.prompt}
      {question.margin && question.margin !== "none" ? " · close counts" : ""}
    </div>
  );

  switch (question.type) {
    case QuestionType.TYPE_ANSWER:
      return (
        <div className="flex items-center justify-center py-6">
          <div className="cyber-panel px-12 py-8 text-center">
            <div className="cyber-hud text-sm text-hud-cyan">Typed answer</div>
            <div className="cyber-question text-4xl mt-2">✍️ Type it on your phone</div>
          </div>
        </div>
      );

    case QuestionType.NUMBER:
      return (
        <div className="flex items-center justify-center py-6">
          <div className="cyber-panel px-12 py-8 text-center">
            <div className="cyber-hud text-sm text-hud-cyan">Closest number</div>
            <div className="cyber-question text-6xl mt-2 tabular-nums">
              ?{question.unit ? <span className="text-3xl text-slate-400 normal-case"> {question.unit}</span> : null}
            </div>
            <div className="cyber-hud text-sm text-slate-400 mt-3">Type a number — closest guess scores the most</div>
          </div>
        </div>
      );

    case QuestionType.SLIDER:
    case QuestionType.RANGE: {
      const [min, max] = question.options.map(Number);
      const isRange = question.type === QuestionType.RANGE;
      return (
        <div className="py-8 px-6">
          <div className="relative">
            <div className="cyber-timer h-8">
              <div className="cyber-timer-fill opacity-30" style={{ width: "100%" }} />
            </div>
            {isRange &&
              [30, 70].map((at) => (
                <div
                  key={at}
                  className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-10 h-10 rounded-full border-4 border-hud-cyan bg-hud-ink shadow-[0_0_16px_rgb(var(--hud-cyan)/0.8)]"
                  style={{ left: `${at}%` }}
                />
              ))}
          </div>
          <div className="font-hud flex justify-between mt-3 text-3xl text-slate-300">
            <span>{formatNumber(min)}</span>
            <span>{formatNumber(max)}</span>
          </div>
          {/* Its own line: on a 1280-wide screen the range caption is wider
              than the gap between the two numbers and ran into both. */}
          <div className="cyber-hud text-center text-sm text-slate-500 mt-2">
            {isRange ? "catch the answer — the tighter, the more it pays" : "slide to your guess"}
            {question.unit ? <span style={{ textTransform: "none" }}> · {question.unit}</span> : null}
          </div>
        </div>
      );
    }

    case QuestionType.PIN:
      return (
        <div className="w-full max-w-5xl mx-auto">
          <PinBoard image={question.image ?? ""} zoomable={false} />
          {caption}
        </div>
      );

    case QuestionType.PUZZLE:
      return (
        <div className="flex flex-col gap-3 max-w-4xl mx-auto w-full py-2">
          {question.options.map((item, index) => (
            <div
              key={item}
              style={accentStyle(index)}
              className="cyber-option gap-5 px-5 py-4"
            >
              <span className="cyber-option-key w-12 h-12 text-2xl">?</span>
              <span className="text-3xl">{item}</span>
            </div>
          ))}
          {caption}
        </div>
      );

    case QuestionType.MATCH:
      return (
        <div className="max-w-5xl mx-auto w-full">
          <div className="grid grid-cols-2 gap-x-10 gap-y-3">
            <div className="space-y-3">
              {question.options.map((item, index) => (
                <div key={item} style={accentStyle(index)} className="cyber-option px-5 py-4 text-3xl">
                  {item}
                </div>
              ))}
            </div>
            <div className="space-y-3">
              {(question.choices ?? []).map((partner) => (
                <div
                  key={partner}
                  className="cyber-option px-5 py-4 text-3xl"
                  style={{ "--accent": "#94a3b8", "--accent-rgb": "148, 163, 184" } as React.CSSProperties}
                >
                  {partner}
                </div>
              ))}
            </div>
          </div>
          {caption}
        </div>
      );

    case QuestionType.CATEGORIZE:
      return (
        <div className="max-w-5xl mx-auto w-full">
          <div className="flex justify-center gap-4 mb-5">
            {(question.choices ?? []).map((group, g) => (
              <div
                key={group}
                style={accentStyle(g)}
                className="cyber-hud rounded-2xl border-[3px] border-[var(--accent)] text-[var(--accent)] px-8 py-3 text-2xl shadow-[0_0_20px_rgba(var(--accent-rgb),0.45)]"
              >
                {group}
              </div>
            ))}
          </div>
          <div className="flex flex-wrap justify-center gap-3">
            {question.options.map((item) => (
              <span key={item} className="font-cyber font-bold text-3xl text-white rounded-xl border-2 border-slate-600 bg-slate-900/80 px-5 py-3">
                {item}
              </span>
            ))}
          </div>
          {caption}
        </div>
      );

    case QuestionType.SCRAMBLE: {
      const lengths = (question.choices ?? []).map(Number);
      return (
        <div className="flex flex-col items-center gap-6 py-4">
          <div className="flex flex-wrap justify-center gap-3">
            {question.options.map((letter, index) => (
              <span
                key={index}
                style={accentStyle(index)}
                className="cyber-option justify-center w-20 h-24 text-5xl font-hud font-black"
              >
                {letter}
              </span>
            ))}
          </div>
          <div className="flex gap-6">
            {lengths.map((length, w) => (
              <div key={w} className="flex gap-2">
                {Array.from({ length }).map((_, i) => (
                  <span key={i} className="w-10 h-1.5 rounded-full bg-hud-sky/60" />
                ))}
              </div>
            ))}
          </div>
          {caption}
        </div>
      );
    }

    case QuestionType.TRUE_FALSE:
      return (
        <div className="relative grid grid-cols-2 gap-6 max-w-5xl mx-auto w-full">
          {["True", "False"].map((label, index) => {
            const Icon = index === 0 ? Check : X;
            return (
              <div
                key={label}
                style={accentStyle(index)}
                className="cyber-option flex-col justify-center gap-4 min-h-[13rem]"
              >
                <span className="w-24 h-24 rounded-full border-4 border-current flex items-center justify-center">
                  <Icon size={60} strokeWidth={3} />
                </span>
                <span className="cyber-hud font-black text-5xl tracking-[0.18em]">{label}</span>
              </div>
            );
          })}
          <span className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-16 h-16 rounded-full bg-hud-ink border-2 border-hud-violet flex items-center justify-center font-hud font-black italic text-lg shadow-[0_0_18px_rgb(var(--hud-violet)/0.6)]">
            OR
          </span>
        </div>
      );

    case QuestionType.MULTI_SELECT:
    default: {
      const multi = question.type === QuestionType.MULTI_SELECT;
      return (
        <div>
          <div className="grid gap-5 grid-cols-1 md:grid-cols-2">
            {question.options.map((option, index) => (
              <div
                key={index}
                style={accentStyle(index)}
                className="cyber-option min-h-[6rem] px-6 py-5 gap-6"
              >
                <span className="cyber-option-key w-14 h-14 text-2xl">
                  {CHOICE_KEYS[index] ?? index + 1}
                </span>
                <span className="leading-snug flex-1 text-3xl">{option}</span>
              </div>
            ))}
          </div>
          {multi && caption}
        </div>
      );
    }
  }
};

/**
 * The room's question.
 *
 * The header says plainly which question of the round this is, and the
 * caption under the options says it is the field's slowest table rather than
 * anybody's live question, so nobody reads it as the one they should be on.
 */
const QuestionStage: React.FC<{ snapshot: BroadcastSnapshot }> = ({
  snapshot,
}) => {
  const lockedIn = snapshot.roomLockedIn;
  // Older hosts never send it; read as "not up".
  const roomAnswer = snapshot.roomAnswer ?? null;
  const waiting = Math.max(0, snapshot.lanesInPlay - snapshot.lanesCompleted);
  // Everyone still answering is paused, so the room's clock is too.
  const awayIds = publicAwayIds(snapshot);
  const answering = snapshot.lanes
    .flatMap(seatsOf)
    .filter(
      (seat) => seat.status === LaneStatus.ANSWERING && !awayIds.has(seat.playerId),
    );
  const paused = answering.length > 0 && answering.every((seat) => seat.timerPaused);

  return (
    <div className="flex-1 flex flex-col lg:flex-row gap-6 min-h-0">
      {/* Question + answers */}
      <div className="flex-1 flex flex-col justify-center gap-6 min-w-0">
        <QuestionPanel
          text={snapshot.question?.text ?? ""}
          number={snapshot.questionNumber}
          total={snapshot.questionsInRound}
          category={snapshot.category?.name ?? snapshot.question?.category}
          size="room"
        />

        {snapshot.question?.type !== QuestionType.PIN && (
          <QuestionImage image={snapshot.question?.image} />
        )}

        {/* The host has put the answer up: it takes the options' place, lit
            with how the room picked. Otherwise the options, unmarked. */}
        {roomAnswer ? (
          <div className="cyber-panel px-6 py-5">
            <div className="flex items-baseline justify-between gap-4 mb-3">
              <span className="cyber-hud text-sm text-hud-green">The answer</span>
              <span className="cyber-hud text-xs text-slate-400 tracking-normal">
                {roomAnswer.correctCount}/{roomAnswer.answeredCount} got it
                {roomAnswer.closeCount ? ` · ${roomAnswer.closeCount} close` : ""}
              </span>
            </div>
            <AnswerReveal
              question={roomAnswer.question}
              reveal={roomAnswer.reveal}
              tallies={roomAnswer.optionTallies}
              responses={roomAnswer.responses}
              size="room"
            />
          </div>
        ) : (
          <BroadcastOptions snapshot={snapshot} />
        )}

        {lockedIn ? (
          <div className="text-center">
            <div className="cyber-question text-3xl text-hud-cyan neon-text">
              Everyone is locked in
            </div>
            {!roomAnswer && (
              <div className="cyber-hud text-sm text-slate-400 mt-2">
                Answers revealed when the round is over
              </div>
            )}
            {snapshot.autoAdvance && !roomAnswer && (
              <div className="cyber-hud mt-3 text-base text-hud-magenta animate-pulse">
                Next question in {snapshot.revealSecondsLeft}…
              </div>
            )}
          </div>
        ) : (
          <div className="cyber-hud text-center text-sm text-slate-500">
            {waiting > 0
              ? `Moves on when the last ${waiting === 1 ? "table is" : `${waiting} tables are`} through it`
              : "Everyone is through — moving on"}
          </div>
        )}
      </div>

      {/* Clock and the field's progress */}
      {/* The column scrolls, and a scrolling box clips whatever spills past
          its edges — so the padding is room for the timer's glow to fade out
          inside it rather than be sliced off along the top. */}
      <div className="w-full lg:w-96 shrink-0 flex flex-col items-center gap-5 overflow-y-auto custom-scrollbar pt-8 px-2">
        {lockedIn ? (
          <div className="w-48 h-48 shrink-0 rounded-full border-4 border-hud-cyan flex flex-col items-center justify-center bg-hud-cyan/5 shadow-[0_0_40px_rgb(var(--hud-cyan)/0.35)]">
            <Lock size={52} className="text-hud-cyan" />
            <div className="cyber-hud mt-3 text-[10px] text-hud-cyan text-center px-4">
              All locked in
            </div>
          </div>
        ) : (
          <CountdownRing
            // The room is waiting on the table with the most clock left, so
            // that — not any one player's timer — is the honest countdown.
            timeLeft={snapshot.timeLeft}
            duration={snapshot.timerDuration}
            paused={paused}
          />
        )}

        <RoomProgress snapshot={snapshot} players={snapshot.players} />

        <LaneRace
          lanes={snapshot.lanes}
          players={snapshot.players}
          questionsInRound={snapshot.questionsInRound}
        />
      </div>
    </div>
  );
};

/**
 * The round's answers, once there is no match left to spoil: every question,
 * its answer — with every pin and every guess the room put down, for the types
 * that have them — and how many in the room got it.
 */
const AnswerKey: React.FC<{ review: RoundReviewItem[] }> = ({ review }) => (
  <div>
    <div className="cyber-hud text-center text-xs text-slate-500 mb-3">
      Answer key
    </div>
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
      {review.map((item, index) => (
        <div key={`${item.question.id}-${index}`} className="cyber-panel px-5 py-4">
          <div className="flex items-baseline justify-between gap-4">
            <span className="cyber-hud text-xs text-hud-cyan">
              Q{String(index + 1).padStart(2, "0")} · {typeInfo(item.question.type).badge}
            </span>
            <span className="cyber-hud text-[10px] text-slate-400 tracking-normal">
              {item.correctCount}/{item.answeredCount} got it
              {item.closeCount ? ` · ${item.closeCount} close` : ""}
            </span>
          </div>
          <div className="cyber-question text-xl mt-1 mb-2 leading-snug">
            {item.question.text}
          </div>
          <AnswerReveal
            question={item.question}
            reveal={item.reveal}
            tallies={item.optionTallies}
            responses={item.responses}
            size="room"
          />
        </div>
      ))}
    </div>
  </div>
);

const StandingsList: React.FC<{
  players: PublicPlayer[];
  showRoundScore: boolean;
  /**
   * The free-for-all's rounds: ranks on the totals the way the night is
   * decided, and lists each player's round places in place of the
   * redemption score, which a free-for-all has no table to play for.
   */
  freeForAllRounds?: BracketRound[];
  /** Those rounds were match play: ranks on matches won, and says how many. */
  matchPlay?: boolean;
}> = ({ players, showRoundScore, freeForAllRounds, matchPlay = false }) => {
  const places = freeForAllRounds ? placeCounts(freeForAllRounds) : null;
  const wins = freeForAllRounds && matchPlay ? matchWins(freeForAllRounds) : null;
  const sorted = freeForAllRounds
    ? matchPlay
      ? matchPlayStandings(players, freeForAllRounds)
      : freeForAllStandings(players, freeForAllRounds)
    : [...players].sort((a, b) =>
        showRoundScore ? b.roundScore - a.roundScore : b.score - a.score,
      );

  return (
    <div className="space-y-2">
      {sorted.map((player, index) => (
        <div
          key={player.id}
          className={`flex items-center gap-4 p-3 rounded-xl border ${
            player.eliminated
              ? "bg-slate-900/40 border-slate-800 opacity-50"
              : "bg-slate-800 border-slate-700"
          }`}
        >
          <div className="w-10 text-center font-black text-xl text-slate-500">
            {index === 0 ? (
              <Trophy className="text-yellow-400 mx-auto" size={24} />
            ) : (
              `#${index + 1}`
            )}
          </div>
          <AvatarDisplay
            avatar={player.avatar}
            color={player.avatarColor}
            accessory={player.avatarAccessory}
            size="md"
          />
          {/* Redemption on a line of its own under the name: every row has
              one, and beside the name it crowded out the status labels. The
              two lines are the avatar's height, so the row does not grow. */}
          <div className="flex-1 min-w-0">
            <div className="text-2xl font-bold text-white truncate">
              {player.name}
              {!player.eliminated && player.wildcardUsed && (
                <span className="ml-3 text-xs font-mono uppercase tracking-widest text-hud-yellow">
                  wildcard
                </span>
              )}
              {!player.eliminated && player.losersBracket && (
                <span className="ml-3 text-xs font-mono uppercase tracking-widest text-orange-300">
                  loser's bracket
                </span>
              )}
              {player.benched && (
                <span className="ml-3 text-xs font-mono uppercase tracking-widest text-slate-400">
                  {player.entering ? "in next round" : "joined late"}
                </span>
              )}
            </div>
            {wins ? (
              <div className="text-xs font-mono uppercase tracking-widest text-neon-blue">
                {wins.get(player.id) ?? 0} match
                {(wins.get(player.id) ?? 0) === 1 ? "" : "es"} won
                <span className="text-neon-purple"> · {placesLine(places?.get(player.id))}</span>
              </div>
            ) : places ? (
              <div className="text-xs font-mono uppercase tracking-widest text-neon-purple">
                {placesLine(places.get(player.id))}
              </div>
            ) : (
              <div className="text-xs font-mono uppercase tracking-widest text-orange-300">
                redemption · {player.redemptionScore ?? 0}
              </div>
            )}
          </div>
          {showRoundScore && (
            <div className="text-xl font-mono text-neon-green">
              +{player.roundScore}
            </div>
          )}
          <div className="text-3xl font-mono font-black text-neon-pink w-28 text-right">
            {player.score}
          </div>
        </div>
      ))}
    </div>
  );
};

/** "2× 1st · 1× 3rd", or a dash for a player who has not placed yet. */
const placesLine = (counts: number[] | undefined): string => {
  const parts = ["1st", "2nd", "3rd"]
    .map((label, i) => ((counts?.[i] ?? 0) > 0 ? `${counts![i]}× ${label}` : null))
    .filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : "no round places yet";
};

const RoundEndStage: React.FC<{ snapshot: BroadcastSnapshot }> = ({
  snapshot,
}) => {
  const round = snapshot.bracket[snapshot.roundNumber - 1];
  const freeForAll = isFreeForAllRound(round);
  // Match play: the round belongs to a match, and may have just decided it.
  const inMatches = freeForAll && snapshot.matchPlay === true;
  const matchNumber = matchNumberOf(snapshot.roundNumber);
  const matchOver = inMatches && isMatchCloser(snapshot.roundNumber, snapshot.totalRounds);
  const matchWinner = matchOver
    ? snapshot.players.find(
        (p) => p.id === matchWinnerId(snapshot.bracket, matchNumber, snapshot.totalRounds),
      )
    : undefined;

  return (
    <div className="flex-1 flex flex-col gap-6 min-h-0 overflow-y-auto custom-scrollbar">
      <div className="text-center">
        <h1 className="text-6xl font-black text-white neon-text neon-room">
          {matchOver
            ? matchWinner
              ? `MATCH ${matchNumber} GOES TO ${matchWinner.name.toUpperCase()}`
              : `MATCH ${matchNumber} COMPLETE`
            : `ROUND ${snapshot.roundNumber} COMPLETE`}
        </h1>
        {inMatches && (
          <div className="text-lg font-mono uppercase tracking-[0.25em] text-neon-blue mt-3">
            {matchOver
              ? snapshot.roundNumber < snapshot.totalRounds
                ? `Match ${matchNumber + 1} of ${matchCountFor(snapshot.totalRounds)} is next — everyone starts level`
                : "That was the last match"
              : `Match ${matchNumber} · category ${categoryOfMatch(snapshot.roundNumber)} of ${matchLength(matchNumber, snapshot.totalRounds)} played`}
          </div>
        )}
        {roundKind(round?.matchups) && (
          <div className="text-lg font-mono uppercase tracking-[0.25em] text-cyan-300 mt-3">
            {roundKind(round?.matchups)}
          </div>
        )}
        {snapshot.category && (
          <div className="text-2xl text-slate-400 mt-2">
            {snapshot.category.icon} {snapshot.category.name}
          </div>
        )}
      </div>

      {/* The match first: in match play it is the race the room is watching,
          and the round's own leaderboard is one leg of it. */}
      {inMatches && (
        <div className="w-full max-w-5xl mx-auto">
          <div className="text-center text-xs font-mono uppercase tracking-[0.3em] text-slate-500 mb-3">
            {matchOver
              ? `Match ${matchNumber} — final`
              : `Match ${matchNumber} so far — the best score across its ${matchLength(matchNumber, snapshot.totalRounds)} categories wins it`}
          </div>
          <MatchBoard
            rounds={snapshot.bracket}
            matchNumber={matchNumber}
            totalRounds={snapshot.totalRounds}
            players={snapshot.players}
            size="room"
            limit={10}
          />
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <div>
          <div className="text-center text-xs font-mono uppercase tracking-[0.3em] text-slate-500 mb-3">
            {freeForAll ? `Round ${snapshot.roundNumber} leaderboard` : "Round results"}
          </div>
          {round && freeForAll ? (
            <RoundPlacings round={round} players={snapshot.players} size="room" limit={10} />
          ) : round && (
            <div className="space-y-3">
              {round.matchups.map((matchup) => (
                <MatchupCard
                  key={matchup.id}
                  matchup={matchup}
                  players={snapshot.players}
                  isLive={false}
                  size="lg"
                  showSide
                />
              ))}
            </div>
          )}
        </div>

        {inMatches ? (
          <div>
            <div className="text-center text-xs font-mono uppercase tracking-[0.3em] text-slate-500 mb-3">
              The night so far — most matches won takes it
            </div>
            <MatchLedger
              rounds={snapshot.bracket}
              totalRounds={snapshot.totalRounds}
              players={snapshot.players}
              size="room"
            />
          </div>
        ) : (
        <div>
          <div className="text-center text-xs font-mono uppercase tracking-[0.3em] text-slate-500 mb-3">
            {freeForAll
              ? snapshot.roundNumber >= snapshot.totalRounds
                ? "Standings — final round played"
                : `Standings — the highest total after round ${snapshot.totalRounds} wins`
              : round?.matchups.some((m) => sideOf(m) === "qualifying")
              ? "Standings — the bracket is seeded on these"
              : round?.matchups.some((m) => sideOf(m) === "roundRobin")
                ? "Standings — the highest total wins the night"
                : "Standings"}
          </div>
          <StandingsList
            players={snapshot.players}
            showRoundScore
            freeForAllRounds={freeForAll ? snapshot.bracket : undefined}
          />
        </div>
        )}
      </div>

      {snapshot.roundReview && snapshot.roundReview.length > 0 && (
        <AnswerKey review={snapshot.roundReview} />
      )}

      <LikedStrip snapshot={snapshot} />

      {snapshot.categoryPoll && (
        <CategoryVotePanel poll={snapshot.categoryPoll} readOnly size="lg" />
      )}

      {!freeForAll && snapshot.nextRoundMatchups && snapshot.nextRoundMatchups.length > 0 && (
        <div className="bg-slate-900/60 border border-neon-blue/40 rounded-2xl p-5">
          <MatchupStrip
            matchups={snapshot.nextRoundMatchups}
            players={snapshot.players}
            title={`Round ${snapshot.roundNumber + 1} · ${roundKind(snapshot.nextRoundMatchups) ?? "advancing"}`}
          />
        </div>
      )}

      {snapshot.bracket.length > 0 && (
        <div>
          <div className="text-xs font-mono uppercase tracking-[0.3em] text-slate-500 mb-3">
            {snapshot.roundRobin || freeForAll ? "Every round so far" : "Bracket"}
          </div>
          <BracketView
            bracket={snapshot.bracket}
            players={snapshot.players}
            currentRound={snapshot.roundNumber}
            championId={snapshot.championId}
          />
        </div>
      )}
    </div>
  );
};

const GameOverStage: React.FC<{ snapshot: BroadcastSnapshot }> = ({
  snapshot,
}) => {
  const champion = snapshot.players.find((p) => p.id === snapshot.championId);
  const format = gameFormat(snapshot);
  const inMatches = format === "freeForAll" && snapshot.matchPlay === true;
  const championMatches = inMatches
    ? (matchWins(snapshot.bracket).get(snapshot.championId ?? "") ?? 0)
    : 0;

  return (
    <div className="flex-1 flex flex-col gap-6 min-h-0 overflow-y-auto custom-scrollbar">
      <div className="text-center">
        {champion ? (
          <>
            <Crown size={72} className="mx-auto text-yellow-400 mb-2" />
            <div className="text-sm font-mono uppercase tracking-[0.4em] text-yellow-400">
              1st place{format === "bracket" ? " · Champion" : ""}
            </div>
            <div className="flex flex-col items-center gap-3 mt-4">
              <AvatarDisplay
                avatar={champion.avatar}
                color={champion.avatarColor}
                accessory={champion.avatarAccessory}
                size="2xl"
              />
              <div className="text-7xl font-black text-white neon-text">
                {champion.name}
              </div>
              <div className="text-3xl font-mono text-neon-pink">
                {inMatches
                  ? `${championMatches} match${championMatches === 1 ? "" : "es"} won · ${champion.score} pts`
                  : `${champion.score} pts`}
              </div>
            </div>
          </>
        ) : (
          <h1 className="text-6xl font-black text-white neon-text neon-room">
            FINAL STANDINGS
          </h1>
        )}
      </div>

      <PrizePodium
        players={snapshot.players}
        bracket={snapshot.bracket}
        championId={snapshot.championId}
        format={format}
        matchPlay={inMatches}
        size="room"
        hideChampion={Boolean(champion)}
        className="w-full max-w-4xl mx-auto"
      />

      {inMatches && (
        <div className="w-full max-w-4xl mx-auto">
          <div className="text-xs font-mono uppercase tracking-[0.3em] text-slate-500 mb-3">
            Every match
          </div>
          <MatchLedger rounds={snapshot.bracket} players={snapshot.players} size="room" />
        </div>
      )}

      <LikedStrip snapshot={snapshot} />

      {snapshot.categoryPoll && (
        <CategoryVotePanel poll={snapshot.categoryPoll} readOnly size="lg" />
      )}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <div>
          <div className="text-xs font-mono uppercase tracking-[0.3em] text-slate-500 mb-3">
            Final standings
          </div>
          <StandingsList
            players={snapshot.players}
            showRoundScore={false}
            freeForAllRounds={format === "freeForAll" ? snapshot.bracket : undefined}
            matchPlay={inMatches}
          />
        </div>
        {snapshot.bracket.length > 0 && (
          <div>
            <div className="text-xs font-mono uppercase tracking-[0.3em] text-slate-500 mb-3">
              How it played out
            </div>
            <BracketView
              bracket={snapshot.bracket}
              players={snapshot.players}
              currentRound={snapshot.roundNumber}
            />
          </div>
        )}
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------ *
 * Shell
 * ------------------------------------------------------------------ */

/**
 * The game as the room may see it: everybody except latecomers still waiting
 * on the host. Their phones read their own place on the bench off the same
 * snapshot, so they are left in what is published and only kept off this
 * screen — dealing somebody in or turning them away is the host's call, made
 * on the host's own screen, and the room only ever sees the outcome.
 */
const roomView = (snapshot: BroadcastSnapshot | null): BroadcastSnapshot | null =>
  snapshot && snapshot.players.some(awaitingHost)
    ? { ...snapshot, players: snapshot.players.filter((player) => !awaitingHost(player)) }
    : snapshot;

/**
 * The way in for anybody who arrives after START GAME, kept in the corner of
 * the screen for as long as the game takes latecomers. Small enough never to
 * sit on a question; big enough to scan from a table.
 */
const LateJoinCorner: React.FC<{ pin: string }> = ({ pin }) => (
  <div className="flex items-center gap-3 rounded-xl border border-slate-700 bg-slate-900/70 pl-1.5 pr-3 py-1.5">
    <div className="bg-white rounded-md p-1 shrink-0" style={{ width: 76, height: 76 }}>
      <QRCode value={joinUrl(pin)} style={{ height: "100%", width: "100%" }} />
    </div>
    <div className="leading-tight text-left">
      <div className="text-[11px] font-mono uppercase tracking-[0.25em] text-slate-400">
        Late? Scan to join
      </div>
      <div className="font-mono font-black text-2xl tracking-[0.2em] text-white">{pin}</div>
    </div>
  </div>
);

const BroadcastScreen: React.FC = () => {
  const [heard, setSnapshot] = useState<BroadcastSnapshot | null>(() =>
    readStoredSnapshot(),
  );
  const snapshot = useMemo(() => roomView(heard), [heard]);
  const [hostSeenAt, setHostSeenAt] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [outOfDate, setOutOfDate] = useState(false);
  // The host's theme. Until a snapshot names one, neon — the same as every
  // other window that has not heard from the host yet (player phones too).
  // Not `readThemePreference()`: that is the theme a *new game* opens in,
  // which is seasonal, so in December this screen would flash Neon Noel's
  // snow and badge before snapping to a host who picked Neon or Code Red,
  // while the phones in the same room flashed neon. See DEFAULT_THEME.
  useApplyTheme(snapshot?.theme);
  // The channel is shared by the whole origin, so a second host tab would
  // otherwise flip this screen between two different games. Follow the first
  // host we hear from, and only switch once it has gone quiet.
  const latchedHost = useRef<string | null>(null);
  const lastHeard = useRef(0);

  /**
   * The room this screen follows over the network, when it is not the
   * projector window on the host's own machine. Carried on the URL, so a TV
   * that reloads comes straight back to the same game.
   */
  const [pin, setPin] = useState<string | null>(pinFromUrl);
  const pinRef = useRef(pin);
  pinRef.current = pin;
  const [link, setLink] = useState<RoomLink>(
    pin && canReachOtherDevices() ? "connecting" : "local",
  );

  // Anything this browser was holding from a different game is not this one.
  useEffect(() => {
    if (pin) {
      setSnapshot((current) =>
        current && current.gamePin !== pin ? null : current,
      );
    }
  }, [pin]);

  useEffect(() => {
    if (!pin || !canReachOtherDevices()) return;

    let cancelled = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    setLink("connecting");

    const connect = async () => {
      const attached = await attachRoomChannel(pin, false, PLAYER_ATTACH_TIMEOUT_MS);
      if (cancelled) return;
      if (attached) {
        setLink("connected");
        // Ask for the game rather than waiting for its next change.
        postMessage({ type: "broadcast-hello", hostId: latchedHost.current });
        return;
      }
      const denied = roomFailureReason() === "denied";
      setLink(denied ? "denied" : "unreachable");
      // A screen on the wall has nobody standing at it to press retry.
      if (!denied) retry = setTimeout(() => void connect(), 5000);
    };

    void connect();

    return () => {
      cancelled = true;
      clearTimeout(retry);
      void detachRoomChannel();
    };
  }, [pin]);

  const followPin = (next: string) => {
    pinViewToUrl(next);
    latchedHost.current = null;
    setSnapshot(null);
    setPin(next);
  };

  useEffect(() => {
    const claim = (id: string | undefined): boolean => {
      if (!id) return true; // A host from before this handshake existed.

      const stale = Date.now() - lastHeard.current > HOST_TIMEOUT_MS;
      if (latchedHost.current === null || stale) {
        const switching = latchedHost.current !== id;
        latchedHost.current = id;
        // A heartbeat is not a game. Without asking, this screen could sit on
        // the previous host's round until the new one happens to change state.
        if (switching) postMessage({ type: "broadcast-hello", hostId: id });
      }
      if (latchedHost.current !== id) return false;
      lastHeard.current = Date.now();
      return true;
    };

    const unsubscribe = subscribeToMessages((message) => {
      if (message.type === "snapshot") {
        // Rendering a snapshot from a build this window does not understand is
        // how a projector goes black in front of a room. Fetch the build that
        // wrote it instead.
        if (snapshotFit(message.snapshot) !== "ok") {
          setOutOfDate(true);
          reloadForNewBuild();
          return;
        }

        // A screen following one game by PIN ignores every other game this
        // browser can hear — including a host running on this same machine.
        if (pinRef.current && message.snapshot.gamePin !== pinRef.current) return;
        if (!claim(message.snapshot.hostId)) return;
        setSnapshot(message.snapshot);
        setHostSeenAt(Date.now());
      } else if (message.type === "host-heartbeat") {
        // A heartbeat carries no PIN, so a screen following one game only
        // takes them from the host whose snapshot it has already accepted.
        if (pinRef.current && latchedHost.current === null) return;
        if (!claim(message.hostId)) return;
        // When it got here, not the time the host stamped on it: that is the
        // host's clock, and a phone or projector running a few seconds ahead
        // of it would read every heartbeat as stale and show "no host" for
        // the whole game.
        setHostSeenAt(Date.now());
      }
    });

    // Announce ourselves so the host replies with a fresh snapshot rather than
    // leaving us on whatever localStorage happened to be holding.
    postMessage({ type: "broadcast-hello", hostId: latchedHost.current });
    const heartbeat = setInterval(
      () =>
        postMessage({
          type: "broadcast-heartbeat",
          at: Date.now(),
          hostId: latchedHost.current,
        }),
      2000,
    );
    const clock = setInterval(() => setNow(Date.now()), 1000);

    return () => {
      unsubscribe();
      clearInterval(heartbeat);
      clearInterval(clock);
    };
  }, []);

  const hostLive = hostSeenAt > 0 && now - hostSeenAt < HOST_TIMEOUT_MS;

  const stage = useMemo(() => {
    if (outOfDate) {
      return (
        <div className="flex-1 flex flex-col items-center justify-center text-center gap-5">
          <div className="text-5xl font-black text-white">
            This display is out of date
          </div>
          <p className="text-2xl text-slate-400 max-w-3xl">
            The game was updated while this window was open. Reload it — the
            host's screen and the players are unaffected.
          </p>
          <div className="text-xl font-mono uppercase tracking-widest text-neon-blue animate-pulse">
            Trying to update itself…
          </div>
        </div>
      );
    }

    if (!snapshot) {
      return (
        <StandbyStage snapshot={null} pin={pin} link={link} onPin={followPin} />
      );
    }

    switch (snapshot.phase) {
      case GamePhase.CATEGORY_SELECT:
        return <RoundIntroStage snapshot={snapshot} />;
      case GamePhase.PLAYING:
        return snapshot.question ? (
          <QuestionStage snapshot={snapshot} />
        ) : (
          <StandbyStage snapshot={snapshot} />
        );
      case GamePhase.ROUND_END:
        return <RoundEndStage snapshot={snapshot} />;
      case GamePhase.GAME_OVER:
        return <GameOverStage snapshot={snapshot} />;
      default:
        return <StandbyStage snapshot={snapshot} />;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot, outOfDate, pin, link]);

  return (
    <div className="min-h-screen h-screen tron-backdrop text-white p-6 flex flex-col overflow-hidden">
      <header className="flex items-center justify-between mb-5 shrink-0">
        <div className="flex items-center gap-4">
          <div className="text-2xl font-black tracking-tighter text-transparent bg-clip-text bg-gradient-to-r from-neon-blue to-neon-pink">
            OMNI<span className="text-white">TRIVIA</span>
          </div>
          <CodeRedBadge label="Halloween Night" />
          <NeonNoelBadge label="Holiday Edition" />
        </div>

        <div className="flex items-center gap-5 text-sm font-mono uppercase tracking-widest text-slate-500">
          {snapshot && snapshot.roundNumber > 0 && (
            <span>
              Round {snapshot.roundNumber}/{snapshot.totalRounds}
            </span>
          )}
          {snapshot?.gameName && (
            <span className="text-slate-300 normal-case tracking-normal font-sans font-bold">
              {snapshot.gameName}
            </span>
          )}
          {snapshot?.gamePin &&
            (snapshot.phase !== GamePhase.LOBBY && takesNewPlayers(snapshot) ? (
              <LateJoinCorner pin={snapshot.gamePin} />
            ) : (
              <span className="text-slate-400">PIN {snapshot.gamePin}</span>
            ))}
          <span
            className={`flex items-center gap-2 ${hostLive ? "text-neon-green" : "text-red-500 animate-pulse"}`}
          >
            {hostLive ? <Radio size={14} /> : <Hourglass size={14} />}
            {hostLive ? "live" : "no host"}
          </span>
        </div>
      </header>

      {stage}
    </div>
  );
};

export default BroadcastScreen;
