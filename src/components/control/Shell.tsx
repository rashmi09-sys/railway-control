import type { ReactNode } from "react";
import styles from "./Shell.module.css";

/**
 * Page frame: mock banner, header, then the content. `frame` draws Railway's
 * bordered workspace (rounded, inset under the header, dot-grid canvas).
 */
export function Shell({
  mock = false,
  top,
  children,
  narrow = false,
  frame = false,
}: {
  mock?: boolean;
  top: ReactNode;
  children: ReactNode;
  narrow?: boolean;
  frame?: boolean;
}) {
  return (
    <div className={styles.page}>
      {mock && (
        <div className={styles.mock} role="note">
          <strong>Mock mode.</strong> Railway is simulated in this process; nothing real is started or stopped.
        </div>
      )}
      {top}
      <main id="main" className={[styles.main, narrow ? styles.narrow : "", frame ? styles.frame : ""].join(" ")}>
        {children}
      </main>
      <footer className={styles.footer}>Independent take-home for Railway&rsquo;s Senior Full-Stack Engineer role. Not an official Railway product.</footer>
    </div>
  );
}
