"use client";

import { useState } from "react";
import { STATUS_LABEL } from "@/domain/status";
import type { ControlState } from "@/domain/types";
import { clock } from "../format";
import { deploymentRows } from "../presentation";
import { CopyId } from "../ui/CopyButton";
import { RawStatus } from "../ui/RawStatus";
import { Section } from "../ui/Section";
import { TimeAgo } from "../ui/Time";
import styles from "./Deployments.module.css";

const VISIBLE = 4;

/**
 * Railway's record of this service's deployments, exactly as last read: raw
 * status, ID, Railway's creation time, container instances. The only things
 * this app adds are two tags it can prove: which one the headline is about,
 * and which ones Railway created in response to this app's Start.
 */
export function Deployments({ state }: { state: ControlState }) {
  const [all, setAll] = useState(false);
  const rows = deploymentRows(state);
  const shown = all ? rows : rows.slice(0, VISIBLE);
  const simulated = state.mode === "mock";

  return (
    <Section
      id="deployments"
      title="Deployments"
      source={simulated ? "From the Railway simulation's last read, newest first" : "From Railway's last read, newest first"}
      flush
    >
      {rows.length === 0 ? (
        <p className={styles.empty}>{simulated ? "The simulation lists" : "Railway lists"} no deployments for this service.</p>
      ) : (
        <>
          <ul className={styles.list} aria-label="Deployments reported by Railway">
            {shown.map(({ deployment: d, current, startedHere }) => (
              <li key={d.id} className={styles.row} data-current={current || undefined}>
                <span className={styles.status}>
                  <RawStatus status={d.status} />
                  <span className="sr-only">({STATUS_LABEL[d.status]})</span>
                </span>
                <span className={styles.id}>
                  <CopyId value={d.id} label={`deployment ID ${d.id.slice(0, 8)}`} />
                </span>
                <span className={styles.tags}>
                  {current && <span className={styles.tag}>Shown above</span>}
                  {startedHere && <span className={styles.tagMuted}>Started from this app</span>}
                  {d.instances.length > 0 && (
                    <span className={styles.instances} title="Container instances, as Railway reports them">
                      {d.instances.length === 1 ? "1 instance" : `${d.instances.length} instances`}: {[...new Set(d.instances)].join(", ")}
                    </span>
                  )}
                </span>
                <span className={styles.when} title={`Created ${clock(d.createdAt)}, Railway's timestamp`}>
                  <TimeAgo iso={d.createdAt} />
                </span>
              </li>
            ))}
          </ul>
          {rows.length > VISIBLE && (
            <button type="button" className={styles.more} aria-expanded={all} onClick={() => setAll(!all)}>
              {all ? "Show fewer" : `Show ${rows.length - VISIBLE} older`}
            </button>
          )}
        </>
      )}
    </Section>
  );
}
