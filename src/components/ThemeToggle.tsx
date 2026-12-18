import React from "react";
import { Palette } from "lucide-react";
import { Theme, THEMES, themeInfo } from "../services/theme";

/**
 * The host's picker for the room's theme: Neon, Code Red (Halloween) or Neon
 * Noel (Christmas).
 *
 * Shown wherever the host already has their other switches — setup, the
 * lobby, the desk during the game, the remote — and open the whole night:
 * it is only how the screens look, so changing it mid-round changes nothing
 * about the game.
 *
 * The full version is three cards, one above the next, each with its one-line
 * blurb, so a host can see what they are choosing. Stacked rather than side
 * by side because setup is a phone-width column, and a blurb squeezed into a
 * third of it wraps a word to a line. It is a radio group, because it
 * is one choice out of three; the arrow keys move between them the way they
 * do in any other radio group.
 *
 * `compact` is the slim version for the home screen and the desk's header:
 * one small button wearing the current theme's emoji and name that steps to
 * the next theme on each press. Three themes is few enough that cycling never
 * takes more than two presses, and it fits where a row of cards would not.
 */
const ThemeToggle: React.FC<{
  theme: Theme;
  onChange: (theme: Theme) => void;
  compact?: boolean;
  /** Extra classes for the compact button, so a header can size it. */
  className?: string;
}> = ({ theme, onChange, compact = false, className = "" }) => {
  const index = Math.max(
    0,
    THEMES.findIndex((entry) => entry.id === theme),
  );
  const next = THEMES[(index + 1) % THEMES.length];

  if (compact) {
    const current = themeInfo(theme);
    return (
      <button
        type="button"
        onClick={() => onChange(next.id)}
        aria-label={`Theme: ${current.label}. Switch to ${next.label}`}
        title={`Theme: ${current.label} — press for ${next.label}`}
        className={`flex items-center gap-2 text-xs font-mono uppercase tracking-widest transition-colors ${
          theme === "neon" ? "text-slate-500 hover:text-neon-blue" : "text-neon-blue hover:text-neon-pink"
        } ${className}`}
      >
        <span aria-hidden="true">{current.emoji}</span> theme: {current.label}
      </button>
    );
  }

  // Arrow keys move the choice, as in any radio group: the picker is one stop
  // in the tab order, and the arrows walk the three themes from there.
  const onKeyDown = (event: React.KeyboardEvent) => {
    const step =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? 1
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? -1
          : 0;
    if (!step) return;
    event.preventDefault();
    // Step from the card that has focus, not from the `theme` prop. On the
    // remote the prop only changes when the host's next snapshot arrives, so
    // two quick presses would both step from the old theme: the second would
    // re-send the first one's target and leave the host on Code Red when they
    // were walking to Neon Noel. The focused card is where the last press
    // left them, whatever the room has caught up to. With nothing focused
    // inside the group (a press before any card took focus), the prop it is.
    const focusedId = (event.target as HTMLElement | null)
      ?.closest<HTMLElement>("[data-theme-id]")
      ?.dataset.themeId;
    const focusedIndex = THEMES.findIndex((entry) => entry.id === focusedId);
    const from = focusedIndex === -1 ? index : focusedIndex;
    const target = THEMES[(from + step + THEMES.length) % THEMES.length];
    onChange(target.id);
    const group = event.currentTarget;
    // Focus follows the choice once React has re-rendered the checked card.
    requestAnimationFrame(() => {
      group.querySelector<HTMLButtonElement>(`[data-theme-id="${target.id}"]`)?.focus();
    });
  };

  return (
    <div>
      <div className="flex items-center gap-2 mb-2 text-sm uppercase tracking-wider text-slate-300">
        <Palette size={16} className="text-neon-blue" /> Theme
      </div>
      <div
        role="radiogroup"
        aria-label="Theme for every screen"
        className="grid grid-cols-1 gap-2"
        onKeyDown={onKeyDown}
      >
        {THEMES.map((entry) => {
          const checked = entry.id === theme;
          return (
            <button
              key={entry.id}
              type="button"
              role="radio"
              aria-checked={checked}
              tabIndex={checked ? 0 : -1}
              data-theme-id={entry.id}
              onClick={() => onChange(entry.id)}
              className={`flex items-center gap-3 rounded-lg border p-3 text-left transition-colors ${
                checked
                  ? "border-neon-blue/70 bg-neon-blue/10 shadow-[0_0_14px_rgb(var(--neon-blue)/0.25)]"
                  : "border-slate-600 bg-slate-900 hover:border-slate-400"
              }`}
            >
              <span aria-hidden="true" className="text-xl shrink-0">
                {entry.emoji}
              </span>
              <span className="flex-1 min-w-0">
                <span
                  className={`block text-sm uppercase tracking-wider ${
                    checked ? "text-neon-blue" : "text-slate-300"
                  }`}
                >
                  {entry.label}
                </span>
                <span className="block text-xs text-slate-500">{entry.blurb}</span>
              </span>
              {/* The radio's dot: filled on the theme that is on. */}
              <span
                aria-hidden="true"
                className={`w-4 h-4 rounded-full border-2 shrink-0 flex items-center justify-center ${
                  checked ? "border-neon-blue" : "border-slate-600"
                }`}
              >
                {checked && <span className="w-2 h-2 rounded-full bg-neon-blue" />}
              </span>
            </button>
          );
        })}
      </div>
      <p className="mt-2 text-xs text-slate-500">
        Every screen follows — the big screen, the remote and every phone. Looks only; the game
        plays the same. Switch it any time.
      </p>
    </div>
  );
};

export default ThemeToggle;
