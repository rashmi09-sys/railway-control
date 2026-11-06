"use client";

import { useEffect, useRef } from "react";
import { shortId } from "./format";

interface Props {
  open: boolean;
  serviceName: string;
  deploymentId: string;
  onCancel: () => void;
  onConfirm: () => void;
}

/** Native <dialog>: focus trapping, Escape to close and inertness come from the browser. */
export function StopDialog({ open, serviceName, deploymentId, onCancel, onConfirm }: Props) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog ref={ref} className="dialog" aria-labelledby="stop-title" aria-describedby="stop-body" onClose={onCancel}>
      <h2 id="stop-title" className="dialog__title">Stop {serviceName}?</h2>
      <div id="stop-body" className="dialog__body">
        <p>
          This removes deployment <code>{shortId(deploymentId)}</code>. The container shuts down and its public URL stops
          responding until you start it again.
        </p>
        <p>The service, its settings and variables are kept. Nothing is deleted.</p>
      </div>
      <div className="dialog__actions">
        <button type="button" className="btn btn--quiet" onClick={onCancel} autoFocus>
          Keep running
        </button>
        <button type="button" className="btn btn--danger" onClick={onConfirm}>
          Stop container
        </button>
      </div>
    </dialog>
  );
}
