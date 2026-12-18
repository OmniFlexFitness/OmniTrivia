import { useEffect, useSyncExternalStore } from "react";

/**
 * How the whole app is dressed: the everyday neon grid; Code Red — the
 * Halloween look, blood red and pumpkin on black, with the decorations; or
 * Neon Noel — Christmas, still a neon HUD, recoloured candy-cane red, evergreen
 * and gold around a frost-blue glow, with string lights and snow.
 *
 * The host owns it. Their window sets it, the snapshot carries it, and every
 * other window — the projector, the remote, each player's phone — paints
 * whatever the host's snapshot says. Nothing about the game changes with it:
 * it is colours, a few decorations and some copy, never a rule.
 *
 * The colours themselves are CSS custom properties in `index.html`, switched by
 * `data-theme` on <html>, so one attribute repaints every screen at once
 * without a component having to know which theme is on.
 */
export type Theme = "neon" | "code-red" | "christmas";

/**
 * What a snapshot means when it does not say: neon. A host on a build from
 * before themes never names one, and their room was neon, so a screen that
 * hears nothing paints neon. It is not what a new game opens in — that is
 * the season's (see `seasonalDefaultTheme`).
 */
export const DEFAULT_THEME: Theme = "neon";

const PREFERENCE_KEY = "omnitrivia:theme";

export const isTheme = (value: unknown): value is Theme =>
  value === "neon" || value === "code-red" || value === "christmas";

/**
 * The themes, in the order the host's pickers show them, with what a picker
 * needs to say about each: its name, an emoji to recognise it by at a glance,
 * and one line on what it does to the room. Kept here, beside the type, so a
 * fourth theme is one entry and every picker learns it at once.
 */
export const THEMES: { id: Theme; label: string; emoji: string; blurb: string }[] = [
  {
    id: "neon",
    label: "Neon",
    emoji: "⚡",
    blurb: "The everyday grid: cyan, magenta and violet on deep blue.",
  },
  {
    id: "code-red",
    label: "Code Red",
    emoji: "🎃",
    blurb: "Halloween: blood red and pumpkin, cobwebs, bats and a spider.",
  },
  {
    id: "christmas",
    label: "Neon Noel",
    emoji: "🎄",
    blurb: "Christmas: candy-cane red, evergreen and gold, string lights and snow.",
  },
];

/** The picker entry for `theme`, for a label or an emoji. */
export const themeInfo = (theme: Theme) => THEMES.find((entry) => entry.id === theme) ?? THEMES[0];

/**
 * The theme the season calls for on `date`: Neon Noel from the first of
 * December through Twelfth Night (6 January), neon the rest of the year.
 *
 * Read on the local calendar, not UTC — a host in Sydney on the morning of
 * 1 December is in December, whatever the clock in Greenwich says — and
 * inclusive at both ends, so the run is December 1 to January 6 whole.
 *
 * Code Red is deliberately not seasonal: one night of Halloween red is a
 * choice, but a month of Christmas is what the room expects.
 */
export const seasonalDefaultTheme = (date: Date): Theme => {
  const month = date.getMonth(); // 0 = January, 11 = December
  const day = date.getDate();
  if (month === 11) return "christmas";
  if (month === 0 && day <= 6) return "christmas";
  return "neon";
};

/**
 * The theme a new game opens in: the season's — Neon Noel through the
 * holidays, neon otherwise.
 *
 * It is never a remembered choice. Themes used to be remembered in the host's
 * browser, which meant a host who switched Code Red on for Halloween opened
 * every game after it in Halloween red. The season is the only default; the
 * host switches from there. A game in progress still keeps its own theme —
 * the host session saves it with the game — so a reload mid-night does not
 * undo the host's choice.
 *
 * The choice that older builds saved is cleared here, so it cannot come back.
 */
export const readThemePreference = (): Theme => {
  try {
    window.localStorage.removeItem(PREFERENCE_KEY);
  } catch {
    // Private mode: there is nothing saved to clear.
  }
  return seasonalDefaultTheme(new Date());
};

/* ------------------------------------------------------------------ *
 * The theme this window is showing
 *
 * One value per window, held outside React so the decorations at the root and
 * the wheel deep inside a screen read the same thing without a provider —
 * the projector and the remote sit outside the game's provider entirely.
 * ------------------------------------------------------------------ */

let current: Theme = DEFAULT_THEME;
const listeners = new Set<() => void>();

/** Paint this window in `theme`. Cheap to call with the theme already on. */
export const applyTheme = (theme: Theme): void => {
  if (typeof document !== "undefined") {
    document.documentElement.dataset.theme = theme;
  }
  if (theme === current) return;
  current = theme;
  listeners.forEach((listener) => listener());
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** The theme this window is painted in, kept current. */
export const useTheme = (): Theme =>
  useSyncExternalStore(subscribe, () => current, () => current);

/**
 * Paint this window in whatever theme its source says.
 *
 * A screen calls this with the host's choice as it reaches it — its own state
 * on the host's window, the snapshot everywhere else. `undefined` means the
 * source has not said (no snapshot yet, or one from a host on a build from
 * before themes), and falls back to `fallback`.
 */
export const useApplyTheme = (theme: Theme | undefined, fallback: Theme = DEFAULT_THEME): void => {
  const resolved = isTheme(theme) ? theme : fallback;
  useEffect(() => {
    applyTheme(resolved);
  }, [resolved]);
};
