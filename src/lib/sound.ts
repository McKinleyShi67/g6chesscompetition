let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!audioCtx) {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    audioCtx = new Ctx();
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume();
  }
  return audioCtx;
}

function playTone(freq: number, startOffsetSec: number, durationSec: number, type: OscillatorType = 'sine', gainPeak = 0.16) {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime + startOffsetSec;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(now);
  osc.stop(now + durationSec + 0.03);
}

export function playStartChime(): void {
  playTone(587.33, 0, 0.18, 'triangle', 0.14); // D5
  playTone(880.0, 0.14, 0.28, 'triangle', 0.16); // A5
}

export function playFourMinuteWarning(): void {
  // Crisp double referee whistle tone
  playTone(1760, 0, 0.22, 'sine', 0.14);
  playTone(1760, 0.28, 0.28, 'sine', 0.14);
}

export function playTimeUpBell(): void {
  // Three resonant bell chimes
  playTone(659.25, 0, 0.45, 'triangle', 0.18);
  playTone(523.25, 0.32, 0.45, 'triangle', 0.18);
  playTone(392.0, 0.64, 0.8, 'triangle', 0.2);
}
