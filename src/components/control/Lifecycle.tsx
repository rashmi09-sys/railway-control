import type { Station } from "@/domain/rail";
import { clock, duration } from "../format";
import { CopyId } from "../ui/CopyButton";
import { Elapsed } from "../ui/Time";
import styles from "./Lifecycle.module.css";

/**
 * One deployment's lifecycle as this app observed it. The first step shows a
 * clock time; later steps show how long after it they were seen. The dashed
 * step is what Railway should report next, and is labelled as not yet seen.
 */
export function Lifecycle({ stations, deploymentId }: { stations: Station[]; deploymentId: string | null }) {
  // A single step is a fact, not a lifecycle; the details row already shows it.
  if (stations.length < 2) return null;
  const anchor = stations[0]?.at ? Date.parse(stations[0].at) : 0;

  return (
    <section className={styles.wrap} aria-labelledby="lifecycle-title">
      <div className={styles.head}>
        <h2 id="lifecycle-title" className={styles.title}>
          Lifecycle
        </h2>
        {deploymentId ? <CopyId value={deploymentId} label="deployment ID" /> : <span className={styles.muted}>new deployment</span>}
      </div>
      <ol className={styles.rail} aria-label="Observed lifecycle of this deployment">
        {stations.map((s, i) => (
          <li key={s.key} className={styles.step} data-kind={s.kind}>
            <span className={styles.node} aria-hidden="true" />
            <span className={styles.label}>
              {s.label}
              {s.kind === "expected" && <span className="sr-only"> (expected next, not yet observed)</span>}
              {s.kind === "current" && <span className="sr-only"> (current)</span>}
            </span>
            <span className={styles.time}>
              {s.at === null ? (
                "not yet seen"
              ) : i === 0 ? (
                <time dateTime={s.at}>{clock(s.at)}</time>
              ) : (
                <time dateTime={s.at} title={clock(s.at)}>
                  +{duration(Date.parse(s.at) - anchor)}
                </time>
              )}
              {s.kind === "current" && s.at && (
                <span className={styles.for}>
                  {" "}
                  for <Elapsed since={s.at} />
                </span>
              )}
            </span>
          </li>
        ))}
      </ol>
      <p className={styles.note}>Times are when this app saw each step. It checks every few seconds, so very short steps may not appear.</p>
    </section>
  );
}
