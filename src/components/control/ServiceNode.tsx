import type { ControlState, PhaseView } from "@/domain/types";
import { isInFlight, phaseLabel, phaseTone } from "../presentation";
import { Elapsed } from "../ui/Time";
import styles from "./ServiceNode.module.css";

/**
 * The service as a node on the canvas, the way Railway draws it: icon, name,
 * one status line. Purely a visual summary of the panel beside it, so it is
 * hidden from assistive technology (the panel says the same, in full).
 */
export function ServiceNode({ state, view }: { state: ControlState; view: PhaseView }) {
  const svc = state.observation!.service;
  const tone = phaseTone(view.phase);
  const since = state.pending?.requestedAt ?? null;
  return (
    <div className={styles.node} data-tone={tone} aria-hidden="true">
      <div className={styles.head}>
        <ServiceIcon size={24} />
        <span className={styles.name}>{svc.serviceName}</span>
      </div>
      <div className={styles.status}>
        <span className={styles.dot} data-pulse={isInFlight(view.phase) || undefined} />
        <span>
          {phaseLabel(view.phase)}
          {isInFlight(view.phase) && since && (
            <span className={styles.elapsed}>
              {" "}
              (<Elapsed since={since} />)
            </span>
          )}
        </span>
      </div>
    </div>
  );
}

/** A container glyph. Our own icon, not one of Railway's. */
export function ServiceIcon({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className={styles.icon}>
      <path d="M12 2.8 20.2 7.4v9.2L12 21.2 3.8 16.6V7.4L12 2.8Z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M3.8 7.4 12 12l8.2-4.6M12 12v9.2" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  );
}
