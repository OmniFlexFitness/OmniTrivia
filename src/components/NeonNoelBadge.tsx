import React from "react";
import { useTheme } from "../services/theme";

/**
 * The "NEON NOEL" tag a screen wears while the Christmas theme is on: a string
 * light that steps through red, green and gold, and the words on a candy-cane
 * stripe edged in frost. Code Red's badge's counterpart (see CodeRedBadge), and
 * placed beside it everywhere: each renders nothing outside its own theme, so a
 * screen can place both once and forget about them.
 */
const NeonNoelBadge: React.FC<{
  /** What follows "NEON NOEL" — the screen's own line, if it has one. */
  label?: string;
  size?: "sm" | "md" | "lg";
  className?: string;
}> = ({ label = "Holiday Edition", size = "md", className = "" }) => {
  const theme = useTheme();
  if (theme !== "christmas") return null;

  // A step smaller than Code Red's at each size: Orbitron is far wider than
  // Creepster, and the badge has to fit beside a heading on a phone.
  const text = size === "lg" ? "text-lg md:text-xl" : size === "sm" ? "text-[10px]" : "text-xs";
  return (
    <span className={`xm-badge ${text} ${className}`}>
      <span className="xm-beacon" aria-hidden="true" />
      <span>NEON NOEL</span>
      {label && (
        <>
          <span aria-hidden="true">·</span>
          <span>{label}</span>
        </>
      )}
      <span aria-hidden="true">🎄</span>
    </span>
  );
};

export default NeonNoelBadge;
