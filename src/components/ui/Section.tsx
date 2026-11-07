import type { ReactNode } from "react";
import styles from "./Section.module.css";

/**
 * Every panel on the workspace has the same frame: a titled card with an
 * optional line saying where its data comes from. Naming the source on every
 * panel is the point: Railway's record and this app's record are never mixed.
 */
export function Section({
  id,
  title,
  source,
  action,
  children,
  flush = false,
}: {
  id: string;
  title: string;
  source?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  /** Content draws its own rows edge to edge (lists). */
  flush?: boolean;
}) {
  return (
    <section className={styles.card} aria-labelledby={`${id}-title`}>
      <header className={styles.head}>
        <h2 id={`${id}-title`} className={styles.title}>
          {title}
        </h2>
        {source && <p className={styles.source}>{source}</p>}
        {action && <div className={styles.action}>{action}</div>}
      </header>
      <div className={flush ? styles.flush : styles.body}>{children}</div>
    </section>
  );
}
