"use client";

import { useSyncExternalStore } from 'react';

type Listener = () => void;

const listeners = new Set<Listener>();
let currentNow = 0;
let timerId: ReturnType<typeof setInterval> | null = null;

function startClockIfNeeded() {
  if (timerId !== null || typeof window === 'undefined') return;
  currentNow = Date.now();
  timerId = setInterval(() => {
    currentNow = Date.now();
    listeners.forEach((listener) => listener());
  }, 1000);
}

function stopClockIfIdle() {
  if (listeners.size === 0 && timerId !== null) {
    clearInterval(timerId);
    timerId = null;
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
 * Shared 1-second tick clock across all mounted components so multiple
 * CountdownTimers share one interval instead of creating N separate timers.
 */
export function useSharedNow(): number {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
