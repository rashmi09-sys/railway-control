import type { Station } from "@/domain/rail";
import { clock } from "./format";

/**
 * The lifecycle track. Filled stations happened; the dashed one is what
 * Railway should report next and is labelled as expected.
 */
export function Rail({ stations }: { stations: Station[] }) {
  // A single station is a fact, not a lifecycle; the facts list already shows it.
  if (stations.length < 2) return null;
  return (
    <div className="rail-wrap">
      <ol className="rail" aria-label="Observed lifecycle of this deployment">
        {stations.map((s) => (
          <li key={s.key} className={`station station--${s.kind}`}>
            <span className="station__node" aria-hidden="true" />
            <span className="station__label">
              {s.label}
              {s.kind === "expected" && <span className="sr-only"> (expected next, not yet observed)</span>}
              {s.kind === "current" && <span className="sr-only"> (current)</span>}
            </span>
            <span className="station__time">
              {s.at ? <time dateTime={s.at}>{clock(s.at)}</time> : "expected"}
            </span>
          </li>
        ))}
      </ol>
      <p className="rail__note">Times are when this app first saw each status, not when Railway set it.</p>
    </div>
  );
}
