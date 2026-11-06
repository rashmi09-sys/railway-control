"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ActionKind, ControlState, ErrorView } from "@/domain/types";

type Command = { action: "start" } | { action: "stop"; deploymentId: string };

export interface ControlClient {
  state: ControlState | null;
  /** Error from the most recent action the user took (not from polling). */
  actionError: ErrorView | null;
  /** The action whose request is on the wire, if any. */
  sending: ActionKind | null;
  /** This app's own server could not be reached (distinct from Railway errors). */
  offline: boolean;
  refreshing: boolean;
  act: (command: Command) => Promise<void>;
  refresh: () => Promise<void>;
  dismissError: () => void;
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

const OFFLINE_BACKOFF_MS = [5_000, 10_000, 20_000, 40_000, 60_000];

export function useControlState(): ControlClient {
  const [state, setState] = useState<ControlState | null>(null);
  const [actionError, setActionError] = useState<ErrorView | null>(null);
  const [sending, setSending] = useState<ActionKind | null>(null);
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

  // Polling is a chain of setTimeouts (never setInterval), so the next poll is
  // scheduled only after the previous one finished, at the interval the server suggests.
  const poll = useCallback(
    async function poll(fresh = false): Promise<void> {
      if (timer.current) clearTimeout(timer.current);
      if (document.hidden && !fresh) return; // resumed by visibilitychange

      inFlight.current?.abort();
      const ctrl = new AbortController();
      inFlight.current = ctrl;
      let nextMs = 20_000;
      try {
        const res = await fetch(`/api/state${fresh ? "?fresh=1" : ""}`, { signal: ctrl.signal, cache: "no-store" });
        if (res.status === 401) {
          router.replace("/login");
          return;
        }
        const body = (await res.json()) as ControlState | { error: ErrorView };
        if ("error" in body && !("version" in body)) {
          setActionError(body.error);
        } else {
          accept(body as ControlState);
          nextMs = (body as ControlState).nextPollMs;
        }
        failures.current = 0;
        setOffline(false);
      } catch {
        if (ctrl.signal.aborted) return;
        setOffline(true);
        nextMs = OFFLINE_BACKOFF_MS[Math.min(failures.current++, OFFLINE_BACKOFF_MS.length - 1)] ?? 60_000;
      } finally {
        if (inFlight.current === ctrl) inFlight.current = null;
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
      } catch {
        // We don't know whether our server forwarded the request. Don't resend;
        // the next poll shows what the server (and Railway) actually did.
        setActionError({
          kind: "network",
          message: "Lost contact with this app while sending.",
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

  return { state, actionError, sending, offline, refreshing, act, refresh, dismissError: () => setActionError(null) };
}
