"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { TargetService } from "@/domain/types";
import type { Freshness } from "../presentation";
import { StatusPill } from "../ui/StatusPill";
import { TimeAgo } from "../ui/Time";
import styles from "./TopBar.module.css";

/** Always answers two questions: which Railway service is this, and is what I'm seeing current? */
export function TopBar({ service, fresh, signedIn = true }: { service?: TargetService | null; fresh?: Freshness; signedIn?: boolean }) {
  return (
    <header className={styles.bar}>
      <div className={styles.inner}>
        <Brand />
        {service && (
          <nav className={styles.crumbs} aria-label="Connected Railway service">
            <span title={`Project ${service.projectId}`}>{service.projectName ?? service.projectId.slice(0, 8)}</span>
            <Sep />
            <span className={styles.env} title={`Environment ${service.environmentId}`}>
              {service.environmentName ?? service.environmentId.slice(0, 8)}
            </span>
            <Sep />
            <span className={styles.service} title={`Service ${service.serviceId}`}>
              {service.serviceName}
            </span>
          </nav>
        )}
        <div className={styles.right}>
          {fresh && (
            <span className={styles.fresh}>
              {/* Only the label is announced; the ticking time would be noise. */}
              <span aria-live="polite" title={fresh.detail}>
                <StatusPill tone={fresh.tone} label={fresh.label} size="sm" />
                <span className="sr-only">: {fresh.detail}</span>
              </span>
              {fresh.since && (
                <span className={styles.since}>
                  read <TimeAgo iso={fresh.since} />
                </span>
              )}
            </span>
          )}
          {signedIn && (
            <>
              <span className={styles.divider} aria-hidden="true" />
              <SignOut />
            </>
          )}
        </div>
      </div>
    </header>
  );
}

export function Brand() {
  return (
    <Link className={styles.brand} href="/">
      <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
        {/* Two rails and a sleeper. An original mark, not Railway's logo. */}
        <rect x="0.5" y="0.5" width="23" height="23" rx="6" fill="var(--raised)" stroke="var(--border)" />
        <rect x="6" y="6" width="12" height="2.2" rx="1" fill="var(--accent-text)" />
        <rect x="6" y="15.8" width="12" height="2.2" rx="1" fill="var(--accent-text)" />
        <rect x="10.9" y="8.2" width="2.2" height="7.6" fill="var(--text-3)" />
      </svg>
      <span>Railway Control</span>
    </Link>
  );
}

function Sep() {
  return (
    <span className={styles.sep} aria-hidden="true">
      /
    </span>
  );
}

function SignOut() {
  const router = useRouter();
  return (
    <button
      type="button"
      className={styles.signout}
      onClick={async () => {
        await fetch("/api/session", { method: "DELETE" });
        router.replace("/login");
        router.refresh();
      }}
    >
      Sign out
    </button>
  );
}
