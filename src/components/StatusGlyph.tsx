import type { Phase } from "@/domain/types";

/**
 * Shape carries meaning as well as color, so state is readable without color vision:
 * filled disc = running, rotating arc = in transition, hollow square = stopped,
 * cross = failed/crashed, crescent = sleeping.
 */
export function StatusGlyph({ phase, size = 22 }: { phase: Phase; size?: number }) {
  const tone = TONE[phase];
  return (
    <svg className={`glyph glyph--${tone}`} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      {phase === "running" && <circle cx="12" cy="12" r="7" fill="currentColor" />}
      {(phase === "starting" || phase === "stopping" || phase === "reconciling") && (
        <g className="glyph__spin">
          <circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2.5" />
          <path d="M12 4a8 8 0 0 1 8 8" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
        </g>
      )}
      {phase === "stopped" && <rect x="6" y="6" width="12" height="12" rx="2" fill="none" stroke="currentColor" strokeWidth="2.5" />}
      {(phase === "failed" || phase === "crashed") && (
        <path d="M7 7l10 10M17 7L7 17" stroke="currentColor" strokeWidth="2.75" strokeLinecap="round" />
      )}
      {phase === "sleeping" && <path d="M15.5 4.5a8 8 0 1 0 4 11 6.5 6.5 0 0 1-4-11z" fill="currentColor" />}
    </svg>
  );
}

export const TONE: Record<Phase, "go" | "wait" | "halt" | "idle"> = {
  running: "go",
  sleeping: "idle",
  starting: "wait",
  stopping: "wait",
  reconciling: "wait",
  stopped: "idle",
  failed: "halt",
  crashed: "halt",
};
