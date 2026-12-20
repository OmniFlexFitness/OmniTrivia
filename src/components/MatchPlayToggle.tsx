import React from "react";
import { Layers } from "lucide-react";
import { MATCH_ROUNDS } from "../constants";
import { matchCountFor, matchLength } from "../services/bracket";

/**
 * How a game of this many rounds divides into matches, in words: "2 matches
 * of 3 categories", "3 matches — two of 3 categories and a last one of 2".
 * Said out loud wherever the switch is, because a host who loads eight rounds
 * should know before START GAME that the last match is a short one.
 */
export const matchPlanText = (rounds: number): string => {
  const matches = matchCountFor(rounds);
  if (matches === 0) return "no rounds loaded yet";
  const last = matchLength(matches, rounds);
  const noun = (count: number) => `${count} match${count === 1 ? "" : "es"}`;
  const cats = (count: number) => `${count} categor${count === 1 ? "y" : "ies"}`;

  if (last === MATCH_ROUNDS) return `${noun(matches)} of ${cats(MATCH_ROUNDS)}`;
  if (matches === 1) return `1 match of ${cats(last)}`;
  return `${noun(matches)} — ${matches - 1} of ${cats(MATCH_ROUNDS)} and a last one of ${last}`;
};

/**
 * The switch for match play — the option that pairs with a free-for-all.
 *
 * On, the rounds are played in matches of three categories. Everybody starts
 * a match level, the best score across its three categories wins it, the same
 * pool of players is held for the whole match, and the night goes to whoever
 * won the most matches. Shown directly under the free-for-all switch, and
 * only while that is on: without a free-for-all there is nothing for it to
 * group.
 */
const MatchPlayToggle: React.FC<{
  enabled: boolean;
  onChange: (enabled: boolean) => void;
  /** Rounds loaded, when there are some — how the night divides. */
  rounds?: number;
  disabled?: boolean;
}> = ({ enabled, onChange, rounds, disabled = false }) => (
  <div>
    <button
      type="button"
      role="switch"
      aria-checked={enabled}
      disabled={disabled}
      onClick={() => onChange(!enabled)}
      className={`w-full flex items-center gap-3 rounded-lg border p-3 text-left transition-colors disabled:opacity-50 ${
        enabled
          ? "border-neon-blue/70 bg-neon-blue/10"
          : "border-slate-600 bg-slate-900 hover:border-slate-400"
      }`}
    >
      <Layers
        size={20}
        className={enabled ? "text-neon-blue shrink-0" : "text-slate-500 shrink-0"}
      />
      <span className="flex-1 min-w-0">
        <span className="block text-sm uppercase tracking-wider text-slate-300">
          Match play — best of {MATCH_ROUNDS} categories
        </span>
        <span className="block text-xs text-slate-500">
          {enabled
            ? `Every ${MATCH_ROUNDS} rounds are one match. Everyone starts a match level, the highest score across its ${MATCH_ROUNDS} categories wins it, and the same players stay in for the whole match. Most matches won takes the night.`
            : `Off — one running total decides the night. Switch on to play it as matches of ${MATCH_ROUNDS} categories, each with its own winner.`}
        </span>
      </span>
      <span
        className={`relative w-11 h-6 rounded-full shrink-0 transition-colors ${
          enabled ? "bg-neon-blue" : "bg-slate-700"
        }`}
      >
        <span
          className={`absolute top-0.5 w-5 h-5 rounded-full bg-white transition-all ${
            enabled ? "left-[1.375rem]" : "left-0.5"
          }`}
        />
      </span>
    </button>

    {enabled && (
      <p className="text-xs mt-2 text-slate-500">
        {rounds !== undefined
          ? `${rounds} round${rounds === 1 ? "" : "s"} loaded: ${matchPlanText(rounds)}. Anyone who joins late is dealt in at the start of the next match — or partway into the last one, credited the lowest score for each category they missed.`
          : `Load a multiple of ${MATCH_ROUNDS} rounds for full matches — anything left over is played as a shorter last match. Anyone who joins late is dealt in at the start of the next match — or partway into the last one, credited the lowest score for each category they missed.`}
      </p>
    )}
  </div>
);

export default MatchPlayToggle;
