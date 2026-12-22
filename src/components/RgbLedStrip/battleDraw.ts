import { COLOR_HEX, STRIP_LENGTH, type Board } from '../../games/rgb-led-strip/engine';

/** Matches a canvas's pixels to its on-screen size and returns a cleared context in CSS pixels. */
export function prepareCanvas(canvas: HTMLCanvasElement) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const c = canvas.getContext('2d');
  if (!c) return null;
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, w, h);
  return { c, w, h };
}

/**
 * Cannon seen from above, centred on (x, y) and about 40px long.
 * angle 0 points right, -PI/2 points up. recoil runs from 1 (just fired) to 0.
 */
export function drawCannon(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  color: string,
  recoil: number,
) {
  c.save();
  c.translate(x, y);
  c.rotate(angle);
  // Wheels
  c.fillStyle = '#475569';
  c.beginPath();
  c.roundRect(-13, -14, 18, 6, 3);
  c.roundRect(-13, 8, 18, 6, 3);
  c.fill();
  // Axle
  c.fillRect(-6, -9, 4, 18);
  // Barrel: rounded breech tapering to a wider muzzle ring. It kicks back when fired.
  c.translate(-recoil * 5, 0);
  c.fillStyle = color;
  c.beginPath();
  c.arc(-8, 0, 8, Math.PI / 2, -Math.PI / 2);
  c.lineTo(16, -5);
  c.lineTo(16, 5);
  c.closePath();
  c.fill();
  c.beginPath();
  c.roundRect(14, -7, 6, 14, 2);
  c.fill();
  c.fillStyle = 'rgba(2, 6, 23, 0.35)';
  c.fillRect(-3, -7, 2.5, 14);
  c.restore();
}

/** 1 right after a shot, fading to 0. */
export function recoilOf(time: number, lastShotAt: number): number {
  return Math.max(0, 1 - (time - lastShotAt) / 0.15);
}

/** Draws one battle strip: lights fall from the top toward the cannon at the bottom. */
export function drawBoard(canvas: HTMLCanvasElement, board: Board) {
  const p = prepareCanvas(canvas);
  if (!p) return;
  const { c, w, h } = p;
  const { game } = board;
  const out = board.outAt !== null;
  const x = w / 2;
  const top = 14;
  const base = h - 56; // where position 0 sits, just above the cannon
  const step = (base - top) / (STRIP_LENGTH - 1);
  const r = Math.max(2.5, Math.min(step * 0.6, 8));
  const yOf = (pos: number) => base - pos * step;
  const half = r * 2.4;

  c.globalAlpha = out ? 0.3 : 1;
  c.fillStyle = '#0a0c12';
  c.strokeStyle = '#1e2433';
  c.beginPath();
  c.roundRect(x - half, top - r * 1.6, half * 2, base - top + r * 3.2, r * 2);
  c.fill();
  c.stroke();

  const danger = c.createLinearGradient(0, base + r, 0, yOf(10));
  danger.addColorStop(0, game.breachFlash > 0 ? 'rgba(255,40,40,0.6)' : 'rgba(255,40,40,0.18)');
  danger.addColorStop(1, 'rgba(255,40,40,0)');
  c.fillStyle = danger;
  c.fillRect(x - half, yOf(10), half * 2, base + r - yOf(10));

  const bead = (pos: number, color: number, radius: number) => {
    c.shadowColor = COLOR_HEX[color];
    c.shadowBlur = radius * 2.5;
    c.fillStyle = COLOR_HEX[color];
    c.beginPath();
    c.arc(x, yOf(pos), radius, 0, Math.PI * 2);
    c.fill();
    c.shadowBlur = 0;
  };
  for (const shot of game.shots) bead(shot.pos, shot.color, r * 0.7);
  for (const e of game.enemies) if (e.pos >= 0) bead(e.pos, e.color, r);

  for (const fx of game.effects) {
    const t = fx.age / 0.45;
    const y = yOf(fx.pos);
    c.globalAlpha = (out ? 0.3 : 1) * (1 - t);
    if (fx.kind !== 'fizzle') {
      c.strokeStyle = COLOR_HEX[fx.color];
      c.lineWidth = 2;
      c.beginPath();
      c.arc(x, y, r + t * r * (fx.kind === 'burst' ? 4 : 2), 0, Math.PI * 2);
      c.stroke();
    }
    if (fx.points) {
      c.fillStyle = fx.points > 0 ? board.tint : '#f87171';
      c.font = '700 14px Fredoka, sans-serif';
      c.textAlign = 'right';
      c.fillText(fx.points > 0 ? `+${fx.points}` : `${fx.points}`, x - half - 5, y + 5 - t * 14);
    }
  }
  c.globalAlpha = out ? 0.3 : 1;
  c.lineWidth = 1;

  // Attack warning: one red bar per light on its way, stacked beside the cannon end.
  if (!out) {
    const lights = board.incoming.reduce((sum, a) => sum + a.lights, 0);
    c.fillStyle = '#ff4d4d';
    for (let i = 0; i < lights; i++) {
      c.beginPath();
      c.roundRect(x + half + 6, base - 10 - i * 14, 7, 10, 2);
      c.fill();
    }
  }

  drawCannon(c, x, h - 22, -Math.PI / 2, game.breachFlash > 0 ? '#ff3b3b' : board.tint, recoilOf(game.time, game.lastShotAt));
  c.globalAlpha = 1;
  if (out) {
    c.fillStyle = '#f1f5f9';
    c.font = '700 22px Fredoka, sans-serif';
    c.textAlign = 'center';
    c.fillText('Out', x, h / 2);
  }
}
