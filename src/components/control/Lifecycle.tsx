import type { Station } from "@/domain/rail";
import { clock, duration } from "../format";
import { CopyId } from "../ui/CopyButton";
import { Elapsed } from "../ui/Time";
import styles from "./Lifecycle.module.css";

/**
 * One deployment's stages as this app observed them: a horizontal track on
 * wide screens, a vertical one on phones. The first stage shows a clock time,
 * later ones how long after it they were seen. The dashed stage is what
 * Railway should report next, and says it hasn't been seen.
 */
export function Lifecycle({ stations, deploymentId }: { stations: Station[]; deploymentId: string | null }) {
  // A single step is a fact, not a lifecycle; the panel already shows it.
  if (stations.length < 2) return null;
  const anchor = stations[0]?.at ? Date.parse(stations[0].at) : 0;

  return (
    <section className={styles.wrap} aria-labelledby="lifecycle-title">
      <div className={styles.head}>
        <h2 id="lifecycle-title" className={styles.title}>
          Progress
        </h2>
        <span className={styles.deployment}>
          {deploymentId ? (
            <>
              Deployment <CopyId value={deploymentId} label="deployment ID" />
            </>
          ) : (
            <span className={styles.muted}>Not listed by Railway yet</span>
          )}
        </span>
      </div>
      <ol className={styles.rail} aria-label="Observed lifecycle of this deployment">
        {stations.map((s, i) => (
          <li key={s.key} className={styles.step} data-kind={s.kind}>
            <span className={styles.node} aria-hidden="true">
              {s.kind === "observed" && (
                <svg width="10" height="10" viewBox="0 0 10 10">
                  <path d="M2 5.2 4.1 7.2 8 3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              )}
              {s.kind === "failed" && (
                <svg width="10" height="10" viewBox="0 0 10 10">
                  <path d="M3 3l4 4M7 3 3 7" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                </svg>
              )}
            </span>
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
                  · for <Elapsed since={s.at} />
                </span>
              )}
            </span>
          </li>
        ))}
      </ol>
      <p className={styles.note}>Times are when this app saw each stage. It checks every few seconds, so very short stages may not appear.</p>
    </section>
  );
}
