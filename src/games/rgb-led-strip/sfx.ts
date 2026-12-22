// Tiny synth sound effects for RGB LED Strip (no audio files needed).
import type { GameEvent } from './engine';

let ctx: AudioContext | null = null;

function audio(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!ctx) {
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    ctx = new Ctor();
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}

function tone(freq: number, duration: number, type: OscillatorType, gain = 0.08, slideTo?: number) {
  const ac = audio();
  if (!ac) return;
  const osc = ac.createOscillator();
  const g = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, ac.currentTime);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, ac.currentTime + duration);
  g.gain.setValueAtTime(gain, ac.currentTime);
  g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + duration);
  osc.connect(g).connect(ac.destination);
  osc.start();
  osc.stop(ac.currentTime + duration);
}

export function unlockAudio() {
  audio();
}

export function playEvents(events: GameEvent[], muted: boolean) {
  if (muted) return;
  for (const e of events) {
    switch (e) {
      case 'shoot':
        tone(880, 0.06, 'square', 0.03, 1400);
        break;
      case 'kill':
        tone(520, 0.12, 'triangle', 0.09, 1200);
        break;
      case 'strip':
        tone(660, 0.07, 'triangle', 0.06);
        break;
      case 'attack':
        tone(220, 0.25, 'square', 0.05, 880);
        break;
      case 'wrong':
        tone(160, 0.15, 'sawtooth', 0.05, 90);
        break;
      case 'breach':
        tone(120, 0.35, 'sawtooth', 0.1, 50);
        break;
      case 'levelup':
        tone(660, 0.1, 'square', 0.05);
        setTimeout(() => tone(990, 0.15, 'square', 0.05), 90);
        break;
      case 'gameover':
        tone(300, 0.6, 'triangle', 0.1, 60);
        break;
    }
  }
}
