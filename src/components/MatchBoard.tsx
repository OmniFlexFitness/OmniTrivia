import React from "react";
import { Crown } from "lucide-react";
import { BracketRound, PublicPlayer } from "../types";
import {
  matchClosesWith,
  matchIsDecided,
  matchLength,
  matchOpensWith,
  matchTable,
  matchWinnerId,
  matchWins,
  matchesPlayed,
} from "../services/bracket";
import AvatarDisplay from "./AvatarDisplay";

/**
 * One match of a match-play night, as a table: everybody who has played in
 * it, best match score first, with what each category was worth to them.
 *
 * This is to a match what `RoundPlacings` is to a round — the screen the
 * option is built around. Between a match's categories it is the race as it
 * stands; after the last one it is the result, with the winner crowned. The
 * projector, the host's desk, the remote and every phone draw it from the
 * same settled rounds, so none of them can call a different winner.
 */

type BoardSize = "phone" | "desk" | "room";

const MatchBoard: React.FC<{
  rounds: BracketRound[];
  matchNumber: number;
  /**
   * Rounds in the game, to know when a match is finished. Leave it out once
   * the night is over: a match cut short then stands on the rounds it got.
   */
  totalRounds?: number;
  players: PublicPlayer[];
  size?: BoardSize;
  /** Show only this many rows — the top end of a long room. */
  limit?: number;
  /** A phone's own player: their row is picked out, and shown even past `limit`. */
  meId?: string | null;
}> = ({ rounds, matchNumber, totalRounds, players, size = "desk", limit, meId = null }) => {
  const rows = matchTable(rounds, matchNumber);
  if (rows.length === 0) return null;

  const room = size === "room";
  const phone = size === "phone";
  const byId = new Map(players.map((p) => [p.id, p]));
  const decided = matchIsDecided(rounds, matchNumber, totalRounds);
  const winnerId = matchWinnerId(rounds, matchNumber, totalRounds);
  const categoriesPlayed = rows[0].categories.length;
  const categoriesInMatch =
    totalRounds === undefined ? categoriesPlayed : matchLength(matchNumber, totalRounds);

  const visible =
    limit === undefined
      ? rows
      : rows.filter(
          (row, index) => index < limit || (meId !== null && row.playerId === meId),
        );
  const hidden = rows.length - visible.length;

  return (
    <div className={room ? "space-y-2" : "space-y-1.5"}>
      <div
        className={`flex items-center justify-between font-mono uppercase tracking-widest text-slate-500 ${
          room ? "text-sm" : "text-[10px]"
        }`}
      >
        <span>
          Match {matchNumber}
          {decided
            ? " · final"
            : ` · after category ${categoriesPlayed} of ${categoriesInMatch}`}
        </span>
        <span>
          {Array.from({ length: categoriesPlayed }, (_, i) => `C${i + 1}`).join(" + ")} = match
        </span>
      </div>

      {visible.map((row) => {
        const index = rows.indexOf(row);
        const player = byId.get(row.playerId);
        const won = winnerId === row.playerId;
        const leading = !decided && index === 0 && row.score > 0;
        const mine = meId !== null && row.playerId === meId;

        return (
          <div
            key={row.playerId}
            className={`flex items-center gap-3 rounded-xl border ${room ? "p-3" : "p-2"} ${
              won
                ? "border-yellow-400/70 bg-yellow-400/10"
                : mine
                  ? "border-neon-blue/60 bg-neon-blue/10"
                  : "border-slate-800 bg-slate-900/60"
            }`}
          >
            <div
              className={`shrink-0 text-center font-black ${
                room ? "w-12 text-3xl" : "w-8 text-lg"
              } ${won ? "text-yellow-300" : leading ? "text-neon-blue" : "text-slate-500"}`}
            >
              {won ? (
                <Crown size={room ? 32 : 18} className="mx-auto" aria-label="Match winner" />
              ) : (
                `#${index + 1}`
              )}
            </div>
            <AvatarDisplay
              avatar={player?.avatar ?? "❔"}
              color={player?.avatarColor}
              accessory={player?.avatarAccessory}
              size={room ? "md" : "sm"}
            />
            <div className="flex-1 min-w-0">
              <div
                className={`font-bold truncate ${
                  room ? "text-2xl" : phone ? "text-sm" : "text-base"
                } ${mine ? "text-neon-blue" : "text-white"}`}
              >
                {player?.name ?? "Unknown"}
                {mine && (
                  <span className="ml-2 text-[10px] font-mono uppercase tracking-widest text-slate-400">
                    you
                  </span>
                )}
              </div>
              <div
                className={`font-mono text-slate-400 ${room ? "text-sm" : "text-[10px]"}`}
              >
                {row.categories.map((value) => (value === null ? "–" : value)).join(" + ")}
                {won && (
                  <span className="ml-2 uppercase tracking-widest text-yellow-300">
                    wins match {matchNumber}
                  </span>
                )}
              </div>
            </div>
            <div
              className={`shrink-0 text-right font-mono font-black ${
                room ? "text-3xl w-28" : "text-lg w-16"
              } ${won ? "text-yellow-300" : "text-slate-200"}`}
            >
              {row.score}
            </div>
          </div>
        );
      })}

      {hidden > 0 && (
        <div className="text-center text-[10px] font-mono uppercase tracking-widest text-slate-500">
          + {hidden} more
        </div>
      )}
    </div>
  );
};

/**
 * The night so far, one line a match: which rounds it was, and who took it.
 * A match still being played says who leads it instead.
 */
export const MatchLedger: React.FC<{
  rounds: BracketRound[];
  totalRounds?: number;
  players: PublicPlayer[];
  size?: BoardSize;
}> = ({ rounds, totalRounds, players, size = "desk" }) => {
  const matches = matchesPlayed(rounds);
  if (matches.length === 0) return null;

  const room = size === "room";
  const byId = new Map(players.map((p) => [p.id, p]));
  const wins = matchWins(rounds, totalRounds);

  return (
    <div className={room ? "space-y-2" : "space-y-1.5"}>
      {matches.map((matchNumber) => {
        const decided = matchIsDecided(rounds, matchNumber, totalRounds);
        const winnerId = matchWinnerId(rounds, matchNumber, totalRounds);
        const top = matchTable(rounds, matchNumber)[0];
        const shownId = decided ? winnerId : top && top.score > 0 ? top.playerId : null;
        const shown = shownId ? byId.get(shownId) : undefined;
        const first = matchOpensWith(matchNumber);
        const last =
          totalRounds === undefined
            ? first + (top?.categories.length ?? 1) - 1
            : matchClosesWith(matchNumber, totalRounds);

        return (
          <div
            key={matchNumber}
            className={`flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-900/60 ${
              room ? "p-3 text-xl" : "p-2 text-sm"
            }`}
          >
            <div className="shrink-0 font-mono uppercase tracking-widest text-slate-500 text-[0.7em]">
              Match {matchNumber}
              <span className="block text-slate-600">
                {first === last ? `round ${first}` : `rounds ${first}–${last}`}
              </span>
            </div>
            <div className="flex-1 min-w-0 flex items-center gap-2 justify-end">
              {shown ? (
                <>
                  {decided && <Crown size={room ? 22 : 14} className="text-yellow-300 shrink-0" />}
                  <span className={`font-bold truncate ${decided ? "text-white" : "text-slate-300"}`}>
                    {shown.name}
                  </span>
                  <span className="font-mono text-slate-400">{top?.score ?? 0}</span>
                  {!decided && (
                    <span className="font-mono uppercase tracking-widest text-[0.6em] text-neon-blue">
                      leads
                    </span>
                  )}
                </>
              ) : (
                <span className="text-slate-500">
                  {decided ? "nobody scored" : "level"}
                </span>
              )}
            </div>
          </div>
        );
      })}
      {wins.size > 0 && (
        <div
          className={`font-mono uppercase tracking-widest text-slate-500 ${
            room ? "text-sm" : "text-[10px]"
          }`}
        >
          Matches won:{" "}
          {[...wins.entries()]
            .sort((a, b) => b[1] - a[1])
            .map(([id, count]) => `${byId.get(id)?.name ?? "Unknown"} ${count}`)
            .join(" · ")}
        </div>
      )}
    </div>
  );
};

export default MatchBoard;
