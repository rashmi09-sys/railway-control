import type { DeploymentStatus } from "@/domain/status";
import { statusTone } from "../presentation";
import styles from "./RawStatus.module.css";

/**
 * Railway's own status enum, verbatim. Shown beside every human label so the
 * owner can match what this app says to what Railway's API reports.
 */
export function RawStatus({ status, title, testId }: { status: DeploymentStatus; title?: string; testId?: string }) {
  return (
    <code className={styles.raw} data-tone={statusTone(status)} title={title} data-testid={testId}>
      {status}
    </code>
  );
}
