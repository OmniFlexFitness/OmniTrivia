import React from "react";
import { useTheme } from "../services/theme";

/**
 * Neon Noel's set dressing, laid over whichever screen this window is showing:
 * a strand of string lights along the top edge, snow drifting down through the
 * room, a Christmas tree and a snowflake drawn in lines of light in the two
 * lower corners, a bauble swinging under each end of the strand, frost around
 * the edge of the glass and a glow of snow along the floor.
 *
 * It is Code Red's decorations' counterpart and follows the same rules (see
 * HalloweenDecor): drawn once at the root of every kind of window — host,
 * projector, remote, phone — so every screen gets it without any of them
 * knowing; no clicks; kept to the edges. The look is a HUD at Christmas, not a
 * greetings card: everything is a thin neon stroke or a point of light, never
 * a cartoon. The styling and the motion are in `index.html` (`.xm-*`), and all
 * of the motion stops for anyone who has asked their device for less of it.
 */

/* ------------------------------------------------------------------ *
 * The string lights
 * ------------------------------------------------------------------ */

/**
 * The strand sags between hooks: `SCALLOPS` loops across the width of the
 * screen, each starting `WIRE_TOP` px from the top and dipping `SAG` px at its
 * middle. Drawn as quadratic curves with the control point twice as deep as
 * the dip, so the curve's height at any fraction `f` of the way across a loop
 * is exactly `WIRE_TOP + 4 · SAG · f · (1 − f)` — which is how each bulb
 * below finds the wire to hang from without measuring anything.
 */
const SCALLOPS = 6;
const WIRE_TOP = 4;
const SAG = 11;

/** Where the wire is, in px from the top, a fraction `f` across a loop. */
const wireDepth = (f: number) => WIRE_TOP + 4 * SAG * f * (1 - f);

/** Each loop as a curve in a 100-wide box, stretched to the screen's width. */
const WIRE_PATH = Array.from({ length: SCALLOPS }, (_, i) => {
  const from = (i * 100) / SCALLOPS;
  const to = ((i + 1) * 100) / SCALLOPS;
  const mid = (from + to) / 2;
  return `${i === 0 ? `M${from} ${WIRE_TOP}` : ""} Q${mid} ${WIRE_TOP + 2 * SAG} ${to} ${WIRE_TOP}`;
}).join(" ");

/**
 * The bulbs' colours, in the order they run along the strand: candy red,
 * evergreen, gold and ice — the theme's own four — so the strand reads as the
 * room's lights and not as a sticker on top of it.
 */
const BULB_COLORS = ["#ff3058", "#32eb7d", "#ffcd3c", "#78e8ff"];

/**
 * Three bulbs on every loop, at a quarter, a half and three-quarters of the
 * way across: eighteen in all, spaced evenly at any width. Each runs its
 * twinkle on its own delay and period, so the strand shimmers rather than
 * blinking in unison like a warning light.
 */
const BULBS = Array.from({ length: SCALLOPS * 3 }, (_, n) => {
  const loop = Math.floor(n / 3);
  const f = [0.25, 0.5, 0.75][n % 3];
  return {
    x: ((loop + f) * 100) / SCALLOPS,
    top: wireDepth(f),
    color: BULB_COLORS[n % BULB_COLORS.length],
    // Spread out of step with a stride that never lines two neighbours up.
    delay: ((n * 7) % 11) * 0.37,
    duration: 2.6 + ((n * 5) % 7) * 0.22,
  };
});

const StringLights: React.FC = () => (
  <div className="xm-lights" aria-hidden="true">
    <svg className="xm-wire" viewBox="0 0 100 34" preserveAspectRatio="none">
      <path
        d={WIRE_PATH}
        fill="none"
        stroke="rgb(var(--slate-600))"
        strokeWidth={1.4}
        // The box is stretched sideways to the screen's width; without this
        // the wire would be stretched with it into a thick smear.
        vectorEffect="non-scaling-stroke"
      />
    </svg>
    {BULBS.map((bulb) => (
      <span
        key={bulb.x}
        className="xm-bulb"
        style={
          {
            left: `${bulb.x}%`,
            top: `${bulb.top + 2}px`,
            "--bulb": bulb.color,
            animationDelay: `${bulb.delay}s`,
            animationDuration: `${bulb.duration}s`,
          } as React.CSSProperties
        }
      />
    ))}
  </div>
);

/* ------------------------------------------------------------------ *
 * The snow
 * ------------------------------------------------------------------ */

/**
 * A fixed handful of flakes — 36, enough to read as snowfall on a projector
 * and few enough that a phone does not notice them. Their places, sizes and
 * speeds come from simple strides over the index rather than from a random
 * number, so every screen in the room snows the same snow and a re-render
 * never reshuffles it.
 *
 * The delays are negative: each flake starts part-way through its fall, so the
 * screen is already snowing when it opens instead of waiting for the first
 * flakes to arrive from the top.
 */
const FLAKES = Array.from({ length: 36 }, (_, n) => ({
  left: (n * 37) % 100,
  size: 2 + ((n * 3) % 5),
  duration: 14 + ((n * 7) % 13),
  delay: -((n * 11) % 23),
  sway: 12 + ((n * 13) % 28),
  swayDuration: 4 + ((n * 5) % 5),
  // Smaller flakes are further away, so fainter.
  opacity: 0.25 + ((n * 3) % 5) * 0.09,
}));

const Snowfall: React.FC = () => (
  <>
    {FLAKES.map((flake, n) => (
      <div
        key={n}
        className="xm-flake"
        style={{
          left: `${flake.left}%`,
          opacity: flake.opacity,
          animationDuration: `${flake.duration}s`,
          animationDelay: `${flake.delay}s`,
        }}
      >
        <span
          style={
            {
              width: `${flake.size}px`,
              height: `${flake.size}px`,
              "--sway": `${flake.sway}px`,
              animationDuration: `${flake.swayDuration}s`,
            } as React.CSSProperties
          }
        />
      </div>
    ))}
  </>
);

/* ------------------------------------------------------------------ *
 * The corners
 * ------------------------------------------------------------------ */

/**
 * A Christmas tree in the lower-left corner, drawn the way the Grid draws
 * things: three tiers outlined in one evergreen line of light, a trunk, a
 * zigzag of tinsel across each tier, a few lit baubles, and a gold star that
 * pulses on top.
 */
const NeonTree: React.FC = () => (
  <svg className="xm-corner xm-tree" viewBox="0 0 100 130" fill="none" aria-hidden="true">
    <g stroke="#3cff96" strokeWidth={2.2} strokeLinejoin="round" strokeLinecap="round">
      <path d="M50 14 L30 46 H40 L20 78 H32 L10 112 H90 L68 78 H80 L60 46 H70 Z" />
      <path d="M43 112 V126 H57 V112" />
    </g>
    {/* Tinsel: a thinner, colder line zigzagging down across the tiers. */}
    <path
      d="M38 40 L62 36 M30 64 L72 58 M22 96 L80 88"
      stroke="#78e8ff"
      strokeWidth={1.2}
      strokeDasharray="3 3"
      strokeLinecap="round"
    />
    {[
      { cx: 46, cy: 50, c: "#ff3058" },
      { cx: 58, cy: 68, c: "#ffcd3c" },
      { cx: 36, cy: 82, c: "#78e8ff" },
      { cx: 66, cy: 100, c: "#ff3058" },
      { cx: 30, cy: 104, c: "#ffcd3c" },
      { cx: 52, cy: 92, c: "#ec48c8" },
    ].map((bauble) => (
      <circle key={`${bauble.cx}-${bauble.cy}`} cx={bauble.cx} cy={bauble.cy} r={2.8} fill={bauble.c} />
    ))}
    <path
      className="xm-tree-star"
      d="M50 2 L53 10 L61 10 L55 15 L57 23 L50 18 L43 23 L45 15 L39 10 L47 10 Z"
      stroke="#ffcd3c"
      strokeWidth={1.6}
      strokeLinejoin="round"
      fill="rgba(255, 205, 60, 0.35)"
    />
  </svg>
);

/**
 * A snowflake in the lower-right corner, in frost blue: six arms, each with
 * two pairs of branches, and a hexagon at the heart. It turns once a minute —
 * slow enough to read as a thing in the room, not a loading spinner.
 */
const NeonSnowflake: React.FC = () => {
  const arms = [0, 60, 120, 180, 240, 300];
  return (
    <svg
      className="xm-corner xm-snowflake"
      viewBox="-50 -50 100 100"
      fill="none"
      stroke="#9ff0ff"
      strokeWidth={2}
      strokeLinecap="round"
      aria-hidden="true"
    >
      {arms.map((angle) => (
        <g key={angle} transform={`rotate(${angle})`}>
          <line x1={0} y1={0} x2={0} y2={-44} />
          <path d="M0 -18 L-9 -27 M0 -18 L9 -27" />
          <path d="M0 -32 L-7 -39 M0 -32 L7 -39" />
        </g>
      ))}
      <polygon points="0,-9 7.8,-4.5 7.8,4.5 0,9 -7.8,4.5 -7.8,-4.5" strokeWidth={1.6} />
    </svg>
  );
};

/**
 * A bauble on a thread, hanging from the end of the strand. Its thread runs up
 * off the top of the screen, the way the spider's does in Code Red, so it is
 * always attached to something.
 */
const Bauble: React.FC<{ side: "left" | "right"; color: string }> = ({ side, color }) => (
  // The glow is a filter on the whole drawing rather than on the ball: a
  // filter on a shape inside an <svg> is cut off at the drawing's edge, and
  // left a hard-edged box of glow around the bauble.
  <svg
    className={`xm-bauble xm-bauble-${side}`}
    viewBox="0 0 30 80"
    fill="none"
    style={{ filter: `drop-shadow(0 0 4px ${color}) drop-shadow(0 0 9px ${color}99)` }}
    aria-hidden="true"
  >
    <line x1={15} y1={0} x2={15} y2={44} stroke="rgb(var(--slate-500))" strokeWidth={1} />
    <rect x={11} y={42} width={8} height={6} rx={1.5} stroke="#ffcd3c" strokeWidth={1.4} />
    <circle
      cx={15}
      cy={61}
      r={12}
      stroke={color}
      strokeWidth={2}
      fill={`${color}22`}
    />
    {/* A highlight, so it reads as glass. */}
    <path d="M9 56 A8 8 0 0 1 15 51" stroke="rgba(255, 255, 255, 0.7)" strokeWidth={1.4} strokeLinecap="round" />
  </svg>
);

const ChristmasDecor: React.FC = () => {
  const theme = useTheme();
  if (theme !== "christmas") return null;

  return (
    <div className="xm-decor" aria-hidden="true">
      <div className="xm-vignette" />
      <div className="xm-floor" />
      <Snowfall />
      <NeonTree />
      <NeonSnowflake />
      <Bauble side="left" color="#ff3058" />
      <Bauble side="right" color="#78e8ff" />
      <StringLights />
    </div>
  );
};

export default ChristmasDecor;
