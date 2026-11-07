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
          {signedIn && <SignOut />}
        </div>
      </div>
    </header>
  );
}

export function Brand() {
  return (
    <Link className={styles.brand} href="/">
      <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
        {/* Two rails and a sleeper. An original mark, not Railway's logo. */}
        <rect x="3" y="3" width="14" height="2.5" rx="1" fill="var(--accent-text)" />
        <rect x="3" y="14.5" width="14" height="2.5" rx="1" fill="var(--accent-text)" />
        <rect x="8.75" y="5.5" width="2.5" height="9" fill="var(--text-3)" />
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
