"use client";

import { useEffect, useState } from "react";
import { formatDiscoveryAge } from "../lib/trenches-card-format";

const subscribers = new Set<(nowMs: number) => void>();
let sharedTimer: ReturnType<typeof setInterval> | null = null;

function startSharedTicker() {
  if (sharedTimer !== null || typeof window === "undefined") return;
  sharedTimer = setInterval(() => {
    if (
      typeof document !== "undefined" &&
      document.visibilityState === "hidden"
    ) {
      return;
    }
    const now = Date.now();
    for (const cb of subscribers) {
      cb(now);
    }
  }, 1_000);
}

function stopSharedTickerIfIdle() {
  if (subscribers.size === 0 && sharedTimer !== null) {
    clearInterval(sharedTimer);
    sharedTimer = null;
  }
}

interface LiveAgeLabelProps {
  timestampMs?: number | null;
  prefix?: string;
  className?: string;
  "data-testid"?: string;
}

/**
 * Isolated real-time 1-second token age counter backed by a single shared
 * interval. Only this leaf span re-renders each second, preventing card
 * flicker or scroll reset while keeping age accurate across tab switches.
 */
export function LiveAgeLabel({
  timestampMs,
  prefix = "",
  className,
  "data-testid": testId,
}: LiveAgeLabelProps) {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const listener = (nextNow: number) => setNowMs(nextNow);
    subscribers.add(listener);
    startSharedTicker();

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        setNowMs(Date.now());
      }
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibilityChange);
    }

    return () => {
      subscribers.delete(listener);
      stopSharedTickerIfIdle();
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibilityChange);
      }
    };
  }, []);

  return (
    <span data-testid={testId} className={className}>
      {prefix}
      {formatDiscoveryAge(timestampMs, nowMs)}
    </span>
  );
}
