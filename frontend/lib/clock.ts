"use client";

import { useSyncExternalStore } from 'react';

type Listener = () => void;

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';
const CLOCK_SYNC_INTERVAL_MS = 5 * 60 * 1000;

const listeners = new Set<Listener>();
let serverOffsetMs = 0;
let lastSyncMs = 0;
let syncInFlight = false;
let currentNow = 0;
let timerId: ReturnType<typeof setInterval> | null = null;
let syncTimerId: ReturnType<typeof setInterval> | null = null;

export function getServerNowMs(): number {
  return Date.now() + serverOffsetMs;
}

export function getServerClockOffsetMs(): number {
  return serverOffsetMs;
}

/**
 * Calibrates local clock against backend /health/time using NTP-style
 * round-trip midpoint estimation so countdowns stay accurate despite skew.
 */
export async function syncServerClock(force = false): Promise<number> {
  if (typeof window === 'undefined' || syncInFlight) return serverOffsetMs;
  if (!force && lastSyncMs > 0 && Date.now() - lastSyncMs < CLOCK_SYNC_INTERVAL_MS) {
    return serverOffsetMs;
  }

  syncInFlight = true;
  try {
    const t0 = Date.now();
    const res = await fetch(`${API_URL}/health/time`, { cache: 'no-store' });
    const t1 = Date.now();
    if (!res.ok) return serverOffsetMs;

    const data = await res.json();
    const serverEpoch = Number(data?.epochMs);
    if (!Number.isFinite(serverEpoch) || serverEpoch <= 0) return serverOffsetMs;

    const midpoint = (t0 + t1) / 2;
    serverOffsetMs = Math.round(serverEpoch - midpoint);
    lastSyncMs = t1;
    currentNow = t1 + serverOffsetMs;
    listeners.forEach((listener) => listener());
  } catch {
    // Ignore transient network errors and keep previous offset (or 0)
  } finally {
    syncInFlight = false;
  }
  return serverOffsetMs;
}

function startClockIfNeeded() {
  if (timerId !== null || typeof window === 'undefined') return;
  currentNow = getServerNowMs();
  void syncServerClock();
  timerId = setInterval(() => {
    currentNow = getServerNowMs();
    listeners.forEach((listener) => listener());
  }, 1000);
  syncTimerId = setInterval(() => {
    void syncServerClock(true);
  }, CLOCK_SYNC_INTERVAL_MS);
}

function stopClockIfIdle() {
  if (listeners.size === 0 && timerId !== null) {
    clearInterval(timerId);
    timerId = null;
  }
  if (listeners.size === 0 && syncTimerId !== null) {
    clearInterval(syncTimerId);
    syncTimerId = null;
  }
}

function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  startClockIfNeeded();
  return () => {
    listeners.delete(listener);
    stopClockIfIdle();
  };
}

const getSnapshot = () => currentNow;
const getServerSnapshot = () => 0;

/**
 * Shared 1-second server-calibrated tick clock across all mounted components
 * so multiple CountdownTimers share one interval and ignore client clock skew.
 */
export function useSharedNow(): number {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
