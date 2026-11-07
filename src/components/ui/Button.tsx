import type { ButtonHTMLAttributes, ReactNode } from "react";
import styles from "./Button.module.css";

type Variant = "primary" | "secondary" | "danger" | "ghost";

interface Props extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "disabled"> {
  variant?: Variant;
  /**
   * Unavailable buttons stay focusable (`aria-disabled`, not `disabled`), so
   * keyboard and screen-reader users can reach them and hear why via
   * `aria-describedby`. Activation is ignored.
   */
  unavailable?: boolean;
  /** Short-lived "the request is on the wire" state; shows a spinner and blocks activation. */
  busy?: boolean;
  children: ReactNode;
}

export function Button({ variant = "secondary", unavailable = false, busy = false, onClick, className, children, ...rest }: Props) {
  const blocked = unavailable || busy;
  return (
    <button
      type="button"
      {...rest}
      className={[styles.button, styles[variant], className].filter(Boolean).join(" ")}
      aria-disabled={blocked || undefined}
      aria-busy={busy || undefined}
      data-unavailable={unavailable || undefined}
      onClick={(e) => {
        if (blocked) {
          e.preventDefault();
          return;
        }
        onClick?.(e);
      }}
    >
      {busy && <span className={styles.spinner} aria-hidden="true" />}
      {unavailable && !busy && (
        <svg className={styles.mark} width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
          <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.6" />
          <path d="M3.8 12.2l8.4-8.4" stroke="currentColor" strokeWidth="1.6" />
        </svg>
      )}
      {children}
    </button>
  );
}

/** A link styled as a button, e.g. "Open in Railway". External links open in a new tab. */
export function LinkButton({ href, children, external = false }: { href: string; children: ReactNode; external?: boolean }) {
  return (
    <a className={[styles.button, styles.secondary].join(" ")} href={href} {...(external ? { target: "_blank", rel: "noreferrer" } : {})}>
      {children}
      {external && (
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" className={styles.external}>
          <path d="M4.5 2.5h5v5M9.5 2.5 3 9" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      )}
      {external && <span className="sr-only"> (opens in a new tab)</span>}
    </a>
  );
}
