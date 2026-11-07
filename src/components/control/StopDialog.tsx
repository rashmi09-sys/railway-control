"use client";

import { useEffect, useRef } from "react";
import { Button } from "../ui/Button";
import styles from "./StopDialog.module.css";

interface Props {
  open: boolean;
  serviceName: string;
  deploymentId: string;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * Stop causes downtime, so it's confirmed. Native <dialog> gives focus
 * trapping, Escape to close and an inert page for free. The safe choice
 * ("Keep running") has initial focus.
 */
export function StopDialog({ open, serviceName, deploymentId, onCancel, onConfirm }: Props) {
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
        <p>
          Railway will remove deployment <code>{deploymentId.slice(0, 8)}</code>. The container shuts down and the public URL stops responding.
        </p>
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
