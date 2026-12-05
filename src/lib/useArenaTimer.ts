import { useEffect, useRef, useState } from 'react';
import type { TimerState } from '../types/tournament';
import { playFourMinuteWarning, playTimeUpBell } from './sound';

export function computeRemainingSec(timer: TimerState, nowMs: number): number {
  if (!timer.running || timer.startedAtMs === null) {
    return Math.max(0, Math.round(timer.remainingSecAtPause));
  }
  const elapsedSec = (nowMs - timer.startedAtMs) / 1000;
  return Math.max(0, Math.ceil(timer.remainingSecAtPause - elapsedSec));
}

export function formatClock(totalSec: number): string {
  const clamped = Math.max(0, Math.floor(totalSec));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function useArenaTimer(timer: TimerState, playAudio: boolean) {
  const [remainingSec, setRemainingSec] = useState(() => computeRemainingSec(timer, Date.now()));
  const warnedRef = useRef<boolean>(false);
  const expiredRef = useRef<boolean>(false);

  useEffect(() => {
    const syncNow = () => {
      const rem = computeRemainingSec(timer, Date.now());
      setRemainingSec(rem);

      if (timer.running && playAudio && timer.soundEnabled) {
        if (timer.warnAtSec > 0 && rem <= timer.warnAtSec && rem > 0 && !warnedRef.current) {
          warnedRef.current = true;
          playFourMinuteWarning();
        }
        if (rem === 0 && !expiredRef.current) {
          expiredRef.current = true;
          playTimeUpBell();
        }
      }

      if (rem > timer.warnAtSec) {
        warnedRef.current = false;
      }
      if (rem > 0) {
        expiredRef.current = false;
      }
    };

    syncNow();
    if (!timer.running) return;
    const id = window.setInterval(syncNow, 250);
    return () => window.clearInterval(id);
  }, [timer, playAudio]);

  const isWarning = timer.warnAtSec > 0 && remainingSec > 0 && remainingSec <= timer.warnAtSec;
  const isExpired = remainingSec === 0 && timer.durationSec > 0;
  const progressPct =
    timer.durationSec > 0
      ? Math.max(0, Math.min(100, (remainingSec / timer.durationSec) * 100))
      : 0;

  return {
    remainingSec,
    formatted: formatClock(remainingSec),
    isWarning,
    isExpired,
    progressPct,
  };
}
