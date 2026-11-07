import type { TargetService } from "@/domain/types";
import { LinkButton } from "../ui/Button";
import styles from "./ServiceHeader.module.css";

/**
 * Which service this page controls, before anything else: its name, the image
 * it deploys, and its public domain. The page's one link out is to Railway.
 */
export function ServiceHeader({ service, live }: { service: TargetService; live: boolean }) {
  return (
    <header className={styles.head}>
      <span className={styles.icon} aria-hidden="true">
        <svg width="20" height="20" viewBox="0 0 20 20">
          <rect x="3" y="3.5" width="14" height="13" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
          <path d="M3 8h14" stroke="currentColor" strokeWidth="1.4" />
          <circle cx="5.8" cy="5.8" r="0.9" fill="currentColor" />
          <circle cx="8.3" cy="5.8" r="0.9" fill="currentColor" />
        </svg>
      </span>
      <div className={styles.identity}>
        <p className={styles.name}>{service.serviceName}</p>
        <p className={styles.meta}>
          <span className={styles.image} title="Image source configured on the service">
            {service.image ?? "Not an image source"}
          </span>
          {service.domain && (
            <>
              <span className={styles.dot} aria-hidden="true">
                ·
              </span>
              {live ? (
                <a className={styles.domain} href={`https://${service.domain}`} target="_blank" rel="noreferrer">
                  {service.domain}
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              ) : (
                <span className={styles.domainMuted}>{service.domain}</span>
              )}
            </>
          )}
        </p>
      </div>
      <div className={styles.link}>
        {live ? (
          <LinkButton href={service.dashboardUrl} external>
            Open in Railway
          </LinkButton>
        ) : (
          <span className={styles.mockNote}>No dashboard in mock mode</span>
        )}
      </div>
    </header>
  );
}
