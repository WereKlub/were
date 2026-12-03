"use client";

import { useEffect, useState } from "react";

/** Current time in ms, refreshed every `intervalMs` so sales windows open/close without a reload. */
export function useNow(intervalMs: number = 60_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}
