import type { Station } from "@/domain/rail";
import { clock, duration, shortId } from "./format";

interface Props {
  stations: Station[];
  deploymentId: string | null;
  now: number;
}

/**
 * The lifecycle of one deployment as this app observed it. The first step is
 * anchored to a clock time; later steps show how long after it they were seen.
 * The dashed step is what Railway should report next and is labelled as expected.
 */
export function Rail({ stations, deploymentId, now }: Props) {
  // A single station is a fact, not a lifecycle; the facts list already shows it.
  if (stations.length < 2) return null;
  const anchor = stations[0]?.at ? Date.parse(stations[0].at) : now;

  return (
    <figure className="rail-wrap">
      <figcaption className="rail__caption">
        {deploymentId ? (
          <>
            Deployment <code>{shortId(deploymentId)}</code>
          </>
        ) : (
          "New deployment"
        )}
      </figcaption>
      <ol className="rail" aria-label="Observed lifecycle of this deployment">
        {stations.map((s, i) => (
          <li key={s.key} className={`station station--${s.kind}`}>
            <span className="station__node" aria-hidden="true" />
            <span className="station__label">
              {s.label}
              {s.kind === "expected" && <span className="sr-only"> (expected next, not yet observed)</span>}
              {s.kind === "current" && <span className="sr-only"> (current)</span>}
            </span>
            <span className="station__time">
              {s.at === null ? (
                "Not yet seen"
              ) : i === 0 ? (
                <time dateTime={s.at}>{clock(s.at)}</time>
              ) : (
                <time dateTime={s.at} title={clock(s.at)}>
                  +{duration(Date.parse(s.at) - anchor)}
                </time>
              )}
            </span>
            {s.kind === "current" && s.at && <span className="station__for">{duration(now - Date.parse(s.at))} so far</span>}
          </li>
        ))}
      </ol>
      <p className="rail__note">
        Times are when this app saw each step; it checks every few seconds, so very short steps may not appear.
      </p>
    </figure>
  );
}
