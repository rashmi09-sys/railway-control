"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Command, ControlState, ErrorView } from "@/domain/types";

export interface ControlClient {
  /** Server state: what Railway reported, as last received. The UI renders this and nothing else. */
  state: ControlState | null;
  /** The last action the user took failed or was refused. Cleared on the next action. */
  actionError: ErrorView | null;
  /** This app's server answered a poll with an error and no state (e.g. misconfiguration). */
  serverError: ErrorView | null;
  /** The action whose request is on the wire, if any. */
  sending: Command["action"] | null;
  /** This app's own server isn't answering (distinct from Railway being unreachable). */
  offline: boolean;
  refreshing: boolean;
  act: (command: Command) => Promise<void>;
  refresh: () => Promise<void>;
  dismissActionError: () => void;
}

/**
 * Only accept a state at least as new as the one we have. Responses can
 * arrive out of order (a slow poll finishing after an action's response);
 * without this check the UI could step backwards.
 */
export function isNewer(next: ControlState, current: ControlState | null): boolean {
  if (!current || next.boot !== current.boot) return true;
  return next.version >= current.version;
}

/** A poll that hasn't answered by now is treated as "this app is unreachable"; the chain moves on. */
export const POLL_TIMEOUT_MS = 15_000;
/** Longer than the server's worst case for a write (read, mutation, read: ~3 × 10s Railway deadlines). */
export const ACTION_TIMEOUT_MS = 45_000;
const OFFLINE_BACKOFF_MS = [5_000, 10_000, 20_000, 40_000, 60_000];

export function useControlState(): ControlClient {
  const [state, setState] = useState<ControlState | null>(null);
  const [actionError, setActionError] = useState<ErrorView | null>(null);
  const [serverError, setServerError] = useState<ErrorView | null>(null);
  const [sending, setSending] = useState<Command["action"] | null>(null);
  const [offline, setOffline] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const router = useRouter();
  const stateRef = useRef<ControlState | null>(null);
  const sendingRef = useRef(false); // synchronous guard: a double-click never sends twice
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const failures = useRef(0);
  const inFlight = useRef<AbortController | null>(null);

  const accept = useCallback((next: ControlState) => {
    if (isNewer(next, stateRef.current)) {
      stateRef.current = next;
      setState(next);
    }
  }, []);

  // Polling is a chain of setTimeouts (never setInterval): the next poll is
  // scheduled only after the previous one settles, at the interval the server
  // suggests. Every request has a deadline, so one stuck request can't stop the chain.
  const poll = useCallback(
    async function poll(fresh = false): Promise<void> {
      if (timer.current) clearTimeout(timer.current);
      if (document.hidden && !fresh) return; // resumed by visibilitychange

      inFlight.current?.abort();
      const ours = new AbortController();
      inFlight.current = ours;
      let nextMs = 20_000;
      try {
        const res = await fetch(`/api/state${fresh ? "?fresh=1" : ""}`, {
          signal: AbortSignal.any([ours.signal, AbortSignal.timeout(POLL_TIMEOUT_MS)]),
          cache: "no-store",
        });
        if (res.status === 401) {
          router.replace("/login");
          return;
        }
        const body = (await res.json()) as ControlState | { error: ErrorView };
        if ("version" in body) {
          accept(body);
          setServerError(null);
          nextMs = body.nextPollMs;
        } else {
          setServerError(body.error);
        }
        failures.current = 0;
        setOffline(false);
      } catch {
        if (ours.signal.aborted) return; // superseded by a newer poll: not a failure
        setOffline(true); // network error, timeout, or a non-JSON answer from a proxy
        nextMs = OFFLINE_BACKOFF_MS[Math.min(failures.current++, OFFLINE_BACKOFF_MS.length - 1)] ?? 60_000;
      } finally {
        if (inFlight.current === ours) inFlight.current = null;
      }
      timer.current = setTimeout(() => void poll(), nextMs);
    },
    [accept, router],
  );

  useEffect(() => {
    void poll(true);
    const onVisible = () => {
      if (!document.hidden) void poll();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      if (timer.current) clearTimeout(timer.current);
      inFlight.current?.abort();
    };
  }, [poll]);

  const act = useCallback(
    async (command: Command) => {
      if (sendingRef.current) return;
      sendingRef.current = true;
      setSending(command.action);
      setActionError(null);
      try {
        const res = await fetch("/api/container", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(command),
          signal: AbortSignal.timeout(ACTION_TIMEOUT_MS),
        });
        if (res.status === 401) {
          router.replace("/login");
          return;
        }
        const body = (await res.json()) as ControlState | { error: ErrorView; state?: ControlState };
        if ("version" in body) {
          accept(body);
        } else {
          setActionError(body.error);
          if (body.state) accept(body.state);
        }
      } catch (err) {
        // We don't know whether our server forwarded the request, or whether
        // Railway applied it. Never resend: the server reconciles, and the next
        // poll shows what actually happened.
        const timedOut = err instanceof DOMException && err.name === "TimeoutError";
        setActionError({
          kind: timedOut ? "timeout" : "network",
          message: timedOut ? "No answer from this app within 45 seconds." : "Lost contact with this app while sending.",
          hint: "The action may or may not have been sent. Showing the latest state instead of retrying.",
        });
      } finally {
        sendingRef.current = false;
        setSending(null);
        void poll(true);
      }
    },
    [accept, poll, router],
  );

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await poll(true);
    } finally {
      setRefreshing(false);
    }
  }, [poll]);

  const dismissActionError = useCallback(() => setActionError(null), []);

  return { state, actionError, serverError, sending, offline, refreshing, act, refresh, dismissActionError };
}
