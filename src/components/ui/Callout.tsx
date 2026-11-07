import type { ReactNode } from "react";
import styles from "./Callout.module.css";

/** A message that needs attention: an error, a pause, or a decision for the owner. */
export function Callout({
  tone,
  title,
  children,
  action,
  role = "status",
}: {
  tone: "err" | "warn" | "pending";
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  role?: "status" | "alert" | "group";
}) {
  return (
    <div
      className={[styles.callout, styles[tone]].join(" ")}
      role={role}
      aria-label={role === "group" ? title : undefined}
      data-sentence={!children && !action ? true : undefined}
    >
      <div className={styles.body}>
        <p className={styles.title}>{title}</p>
        {children && <div className={styles.text}>{children}</div>}
      </div>
      {action && <div className={styles.action}>{action}</div>}
    </div>
  );
}
