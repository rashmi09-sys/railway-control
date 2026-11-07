"use client";

import { useEffect, useRef } from "react";
import type { DeploymentSnapshot } from "@/domain/types";
import { clock } from "../format";
import { Button } from "../ui/Button";
import { RawStatus } from "../ui/RawStatus";
import { TimeAgo } from "../ui/Time";
import styles from "./StopDialog.module.css";

interface Props {
  open: boolean;
  serviceName: string;
  deploymentId: string;
  /** Railway's last-read record of the target, so the owner sees exactly what will be removed. */
  deployment: DeploymentSnapshot | null;
  image: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * Stop causes downtime, so it's confirmed. The dialog names the exact
 * deployment (full ID, Railway's status, when it was created): the server
 * refuses if a different one is serving by the time the request arrives.
 * Native <dialog> gives focus trapping, Escape to close and an inert page.
 * The safe choice ("Keep running") has initial focus.
 */
export function StopDialog({ open, serviceName, deploymentId, deployment, image, onCancel, onConfirm }: Props) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog ref={ref} className={styles.dialog} aria-labelledby="stop-title" aria-describedby="stop-body" onClose={onCancel}>
      <h2 id="stop-title" className={styles.title}>
        Stop {serviceName}?
      </h2>
      <div id="stop-body" className={styles.body}>
        <p>Railway will remove this deployment. The container shuts down and the public URL stops responding.</p>
        <div className={styles.target}>
          <div className={styles.targetTop}>
            {deployment && <RawStatus status={deployment.status} />}
            <code className={styles.targetId}>{deploymentId}</code>
          </div>
          <p className={styles.targetMeta}>
            {image && <code>{image}</code>}
            {deployment && (
              <span title={`Created ${clock(deployment.createdAt)}, Railway's timestamp`}>
                created <TimeAgo iso={deployment.createdAt} />
              </span>
            )}
          </p>
        </div>
        <ul className={styles.list}>
          <li>
            <strong>Kept:</strong> the service, its settings, variables and domain.
          </li>
          <li>
            <strong>Undo:</strong> press Start to deploy the same image again.
          </li>
        </ul>
      </div>
      <div className={styles.actions}>
        <Button variant="secondary" onClick={onCancel} autoFocus>
          Keep running
        </Button>
        <Button variant="danger" onClick={onConfirm}>
          Stop container
        </Button>
      </div>
    </dialog>
  );
}
