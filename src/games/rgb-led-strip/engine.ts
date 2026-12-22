// RGB LED Strip: a one-dimensional colour shooter.
// Enemies travel down a strip of LEDs toward the player at position 0.
// The player fires coloured shots (red, green, blue, or a mix) back up the strip.
//
// Colours are 3-bit masks: R=1, G=2, B=4. Mixes combine bits (yellow = R|G = 3).
// A shot only damages an enemy if every channel in the shot is in the enemy:
//   - same colour        -> enemy destroyed
//   - a subset (R on Y)  -> that channel is stripped (yellow becomes green)
//   - anything else      -> wrong colour: shot fizzles, enemy lurches closer

export const STRIP_LENGTH = 60;
export const START_LIVES = 3;
export const SHOT_SPEED = 45; // LEDs per second
export const SHOT_COOLDOWN = 0.12; // seconds between shots
const WRONG_SHOT_PUSH = 2; // LEDs an enemy lurches forward after a wrong shot
const WRONG_SHOT_PENALTY = 5;
const KILLS_PER_LEVEL = 15;
// Zuma-style pacing: a slow, dense chain of lights creeping toward the base.
const MIN_GAP = 1.3; // LEDs between neighbouring lights, so the chain reads as separate beads

export const R = 1;
export const G = 2;
export const B = 4;
export type ColorMask = number; // 1..7

export const COLOR_HEX: Record<number, string> = {
  1: '#ff2a2a',
  2: '#1dff5a',
  3: '#ffd41f',
  4: '#2b6dff',
  5: '#ff3cf0',
  6: '#1fe6ff',
  7: '#ffffff',
};

export const COLOR_NAME: Record<number, string> = {
  1: 'Red',
  2: 'Green',
  3: 'Yellow',
  4: 'Blue',
  5: 'Magenta',
  6: 'Cyan',
  7: 'White',
};

export interface Enemy {
  id: number;
  pos: number;
  color: ColorMask;
}

export interface Shot {
  id: number;
  pos: number;
  color: ColorMask;
}

export interface Effect {
  pos: number;
  color: ColorMask;
  age: number;
  kind: 'burst' | 'fizzle' | 'strip';
}

export type GameEvent = 'shoot' | 'kill' | 'strip' | 'wrong' | 'breach' | 'levelup' | 'gameover';

export interface GameState {
  status: 'ready' | 'playing' | 'paused' | 'over';
  enemies: Enemy[];
  shots: Shot[];
  effects: Effect[];
  score: number;
  lives: number;
  kills: number;
  combo: number;
  bestCombo: number;
  level: number;
  time: number;
  spawnTimer: number;
  lastShotAt: number;
  breachFlash: number;
  nextId: number;
}

export function createGame(): GameState {
  return {
    status: 'ready',
    enemies: [],
    shots: [],
    effects: [],
    score: 0,
    lives: START_LIVES,
    kills: 0,
    combo: 0,
    bestCombo: 0,
    level: 1,
    time: 0,
    spawnTimer: 1,
    lastShotAt: -Infinity,
    breachFlash: 0,
    nextId: 1,
  };
}

export function startGame(): GameState {
  return { ...createGame(), status: 'playing' };
}

export function enemySpeed(level: number): number {
  return Math.min(6, 1.6 + (level - 1) * 0.3);
}

function spawnInterval(level: number): number {
  // Spawn roughly as fast as the chain moves one gap, keeping it tightly packed.
  return Math.max(MIN_GAP / enemySpeed(level), 0.8 - (level - 1) * 0.05);
}

function comboMultiplier(combo: number): number {
  return Math.min(5, 1 + Math.floor(combo / 5));
}

function pickColor(level: number): ColorMask {
  const primaries = [R, G, B];
  const mixes = [R | G, R | B, G | B];
  const roll = Math.random();
  if (level >= 7 && roll < 0.1) return R | G | B;
  const mixChance = level >= 5 ? 0.45 : level >= 3 ? 0.3 : 0;
  if (Math.random() < mixChance) return mixes[Math.floor(Math.random() * mixes.length)];
  return primaries[Math.floor(Math.random() * primaries.length)];
}

/** Fires a shot. Returns events (empty if the shot is on cooldown or the game isn't running). */
export function fire(state: GameState, color: ColorMask): GameEvent[] {
  if (state.status !== 'playing' || color < 1 || color > 7) return [];
  if (state.time - state.lastShotAt < SHOT_COOLDOWN) return [];
  state.lastShotAt = state.time;
  state.shots.push({ id: state.nextId++, pos: 0, color });
  return ['shoot'];
}

/** Advances the game by dt seconds and returns what happened. */
export function tick(state: GameState, dt: number): GameEvent[] {
  const events: GameEvent[] = [];
  for (const fx of state.effects) fx.age += dt;
  state.effects = state.effects.filter((fx) => fx.age < 0.45);
  state.breachFlash = Math.max(0, state.breachFlash - dt);
  if (state.status !== 'playing') return events;

  state.time += dt;

  // Spawn
  state.spawnTimer -= dt;
  const last = state.enemies[state.enemies.length - 1];
  const spawnBlocked = last && last.pos > STRIP_LENGTH - 1 - MIN_GAP;
  if (state.spawnTimer <= 0 && !spawnBlocked) {
    state.enemies.push({ id: state.nextId++, pos: STRIP_LENGTH - 1, color: pickColor(state.level) });
    const base = spawnInterval(state.level);
    state.spawnTimer = base * (0.9 + Math.random() * 0.2);
  }

  // Move
  const speed = enemySpeed(state.level);
  for (const e of state.enemies) e.pos -= speed * dt;
  for (const s of state.shots) s.pos += SHOT_SPEED * dt;

  // Collide: the lead shot meets the front-most enemy first.
  state.enemies.sort((a, b) => a.pos - b.pos);
  state.shots.sort((a, b) => b.pos - a.pos);
  const spentShots = new Set<number>();
  for (const shot of state.shots) {
    const front = state.enemies[0];
    if (!front || shot.pos < front.pos) continue;
    spentShots.add(shot.id);

    if ((shot.color & ~front.color) !== 0) {
      // Wrong colour
      front.pos = Math.max(0.5, front.pos - WRONG_SHOT_PUSH);
      state.score = Math.max(0, state.score - WRONG_SHOT_PENALTY);
      state.combo = 0;
      state.effects.push({ pos: front.pos, color: shot.color, age: 0, kind: 'fizzle' });
      events.push('wrong');
      continue;
    }

    front.color &= ~shot.color;
    if (front.color === 0) {
      state.enemies.shift();
      state.kills++;
      state.combo++;
      state.bestCombo = Math.max(state.bestCombo, state.combo);
      state.score += 10 * state.level * comboMultiplier(state.combo);
      state.effects.push({ pos: front.pos, color: shot.color, age: 0, kind: 'burst' });
      events.push('kill');
      const newLevel = 1 + Math.floor(state.kills / KILLS_PER_LEVEL);
      if (newLevel > state.level) {
        state.level = newLevel;
        events.push('levelup');
      }
    } else {
      state.score += 2;
      state.effects.push({ pos: front.pos, color: shot.color, age: 0, kind: 'strip' });
      events.push('strip');
    }
  }
  state.shots = state.shots.filter((s) => !spentShots.has(s.id) && s.pos < STRIP_LENGTH);

  // Breach
  while (state.enemies.length && state.enemies[0].pos <= 0) {
    state.enemies.shift();
    state.lives--;
    state.combo = 0;
    state.breachFlash = 0.5;
    events.push('breach');
    if (state.lives <= 0) {
      state.status = 'over';
      events.push('gameover');
      break;
    }
  }

  return events;
}

/** Colour mask of each LED, for drawing. 0 = off. Enemies win over shots on the same LED. */
export function renderStrip(state: GameState): number[] {
  const leds = new Array<number>(STRIP_LENGTH).fill(0);
  for (const s of state.shots) {
    const i = Math.round(s.pos);
    if (i >= 0 && i < STRIP_LENGTH) leds[i] = s.color;
  }
  for (const e of state.enemies) {
    const i = Math.round(e.pos);
    if (i >= 0 && i < STRIP_LENGTH) leds[i] = e.color;
  }
  return leds;
}
