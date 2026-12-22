/**
 * Groups button presses that land within a short window into one mixed-colour shot,
 * so pressing red and green together fires yellow.
 */
export function createChordBuffer(windowMs: number, onFire: (mask: number) => void) {
  let mask = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  return {
    press(bit: number) {
      mask |= bit;
      if (timer) return;
      timer = setTimeout(() => {
        const fired = mask;
        mask = 0;
        timer = null;
        onFire(fired);
      }, windowMs);
    },
    dispose() {
      if (timer) clearTimeout(timer);
      timer = null;
      mask = 0;
    },
  };
}

export const CHORD_WINDOW_MS = 60;
