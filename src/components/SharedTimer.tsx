import { useEffect, useRef, useState } from 'react';
import { Pause, Play, RotateCcw, Timer } from 'lucide-react';
import type { TimerState } from '../../shared/types';

interface SharedTimerProps {
  timer: TimerState;
  isFacilitator: boolean;
  disabled?: boolean;
  onTimerAction: (action: 'start' | 'pause' | 'reset', durationSec?: number) => void;
}

function playAlertChime() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    [523.25, 659.25, 783.99].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.001, ctx.currentTime + idx * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.15, ctx.currentTime + idx * 0.14 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + idx * 0.14 + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + idx * 0.14);
      osc.stop(ctx.currentTime + idx * 0.14 + 0.36);
    });
  } catch {
    // ignore audio autoplay restrictions
  }
}

export function SharedTimer({
  timer,
  isFacilitator,
  disabled,
  onTimerAction,
}: SharedTimerProps) {
  const [displaySec, setDisplaySec] = useState(timer.remainingSec);
  const [expiredFlash, setExpiredFlash] = useState(false);
  const prevSecRef = useRef(timer.remainingSec);

  useEffect(() => {
    const compute = () => {
      if (timer.running && timer.endAt) {
        return Math.max(0, Math.ceil((timer.endAt - Date.now()) / 1000));
      }
      return timer.remainingSec;
    };

    setDisplaySec(compute());
    if (!timer.running) return;

    const id = window.setInterval(() => {
      const next = compute();
      setDisplaySec(next);
      if (prevSecRef.current > 0 && next === 0) {
        playAlertChime();
        setExpiredFlash(true);
        window.setTimeout(() => setExpiredFlash(false), 4500);
      }
      prevSecRef.current = next;
    }, 250);

    return () => window.clearInterval(id);
  }, [timer.running, timer.endAt, timer.remainingSec]);

  useEffect(() => {
    prevSecRef.current = displaySec;
  }, [displaySec]);

  const mins = Math.floor(displaySec / 60);
  const secs = displaySec % 60;
  const formatted = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

  return (
    <div
      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition-all ${
        expiredFlash
          ? 'border-rose-500 bg-rose-500 text-white animate-pulse'
          : displaySec <= 15 && timer.running
            ? 'border-amber-400 bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-200'
            : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text)]'
      }`}
    >
      <Timer className="w-3.5 h-3.5 opacity-70" />
      <span className="font-mono font-semibold tabular-nums text-sm">{formatted}</span>

      {isFacilitator && !disabled && (
        <div className="flex items-center gap-1 ml-1 pl-1.5 border-l border-[var(--border)]">
          {timer.running ? (
            <button
              type="button"
              onClick={() => onTimerAction('pause')}
              title="Pause timer"
              className="p-1 rounded hover:bg-[var(--surface-2)] cursor-pointer"
            >
              <Pause className="w-3.5 h-3.5" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() =>
                onTimerAction('start', displaySec > 0 ? displaySec : timer.durationSec)
              }
              title="Start timer"
              className="p-1 rounded hover:bg-[var(--surface-2)] cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => onTimerAction('reset', timer.durationSec)}
            title="Reset timer"
            className="p-1 rounded hover:bg-[var(--surface-2)] cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <select
            aria-label="Timer preset"
            value={timer.durationSec}
            onChange={(e) => onTimerAction('reset', Number(e.target.value))}
            className="bg-transparent text-[11px] text-[var(--text-muted)] focus:outline-none cursor-pointer"
          >
            <option value={120}>2m</option>
            <option value={180}>3m</option>
            <option value={300}>5m</option>
            <option value={480}>8m</option>
            <option value={600}>10m</option>
          </select>
        </div>
      )}
    </div>
  );
}
