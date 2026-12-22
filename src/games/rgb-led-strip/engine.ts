// RGB LED Strip: a one-dimensional colour shooter.
// Enemies travel down a strip of LEDs toward the player at position 0.
// The player fires coloured shots (red, green, blue, or a mix) back up the strip.
//
// Colours are 3-bit masks: R=1, G=2, B=4. Mixes combine bits (yellow = R|G = 3).
// A shot only damages an enemy if every channel in the shot is in the enemy:
//   - same colour        -> enemy destroyed
//   - a subset (R on Y)  -> that channel is stripped (yellow becomes green)
//   - anything else      -> wrong colour: shot fizzles, enemy lurches closer
//
// Modes:
//   coop  one shared score and combo
//   race  everyone shoots the same chain, but score, combo and cooldown are per player.
//         Lives are shared; when they run out the highest score wins.
//   battle  every player defends their own strip with their own lives. Combos send extra
//         lights to a random rival, and the last player standing wins.

export const STRIP_LENGTH = 60;
export const START_LIVES = 3;
export const SHOT_SPEED = 45; // LEDs per second
export const SHOT_COOLDOWN = 0.12; // seconds between shots
const WRONG_SHOT_PUSH = 2; // LEDs an enemy lurches forward after a wrong shot
const WRONG_SHOT_PENALTY = 5;
const STRIP_POINTS = 2;
// Battle
export const ATTACK_COMBO = 5; // every 5 in a row sends an attack
export const ATTACK_LIGHTS = 2;
const ATTACK_WARNING = 2.5; // seconds between the warning and the lights landing
const SURGE_SPEED = 10; // LEDs per second the chain lurches when an attack lands
const BATTLE_LEVEL_SECONDS = 12;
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

export type GameMode = 'coop' | 'race' | 'battle';

export interface PlayerInfo {
  id: string;
  name: string;
  tint: string; // CSS colour identifying the player
}

export interface RacePlayer extends PlayerInfo {
  score: number;
  combo: number;
  bestCombo: number;
  kills: number;
  lastShotAt: number;
  lastHitAt: number; // last time one of their shots changed the chain
}

export interface Shot {
  id: number;
  pos: number;
  color: ColorMask;
  firedAt: number;
  owner?: string;
}

export interface Effect {
  pos: number;
  color: ColorMask;
  age: number;
  kind: 'burst' | 'fizzle' | 'strip';
  tint?: string; // race: colour of the player who caused it
  points?: number; // race: score change to float above the strip
}

export type GameEvent = 'attack' | 'shoot' | 'kill' | 'strip' | 'wrong' | 'breach' | 'levelup' | 'gameover';

export interface Attack {
  lights: number;
  landsAt: number; // battle time
}

/** One player's strip in a battle. */
export interface Board extends PlayerInfo {
  game: GameState;
  incoming: Attack[];
  outAt: number | null; // battle time they lost their last life
  drawn: number; // how many lights they have taken from the shared colour sequence
}

export interface GameState {
  mode: GameMode;
  players: RacePlayer[]; // race only
  boards: Board[]; // battle only
  colors: ColorMask[]; // battle only: every strip gets the same colours in the same order
  surge: number; // LEDs the chain still has to lurch forward after an attack
  extraLights: number; // attack lights waiting to enter the strip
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

export function createGame(mode: GameMode = 'coop'): GameState {
  return {
    mode,
    players: [],
    boards: [],
    colors: [],
    surge: 0,
    extraLights: 0,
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

export function startGame(mode: GameMode = 'coop', roster: PlayerInfo[] = []): GameState {
  const state = createGame(mode);
  state.status = 'playing';
  for (const info of roster) addPlayer(state, info);
  return state;
}

/** Adds a player to a race or battle. Does nothing in co-op or if they are already in. */
export function addPlayer(state: GameState, info: PlayerInfo): void {
  if (state.mode === 'battle') {
    if (state.boards.some((b) => b.id === info.id)) return;
    const game = createGame('battle');
    game.status = 'playing';
    state.boards.push({ ...info, game, incoming: [], outAt: null, drawn: 0 });
    return;
  }
  if (state.mode !== 'race' || state.players.some((p) => p.id === info.id)) return;
  state.players.push({
    ...info,
    score: 0,
    combo: 0,
    bestCombo: 0,
    kills: 0,
    lastShotAt: -Infinity,
    lastHitAt: -Infinity,
  });
}

export interface Standing extends PlayerInfo {
  rank: number;
  score: number;
  combo: number;
  bestCombo: number;
  kills: number;
  lives?: number; // battle only; 0 = out
}

/** Race and battle standings, best first. Equal players share a rank. Empty in co-op. */
export function standings(state: GameState): Standing[] {
  const battle = state.mode === 'battle';
  const rows = battle
    ? state.boards.map((b) => ({ info: b, stats: b.game, keys: [b.outAt ?? Infinity, b.game.lives, b.game.score] }))
    : state.players.map((p) => ({ info: p, stats: p, keys: [p.score] }));
  const compare = (a: { keys: number[] }, b: { keys: number[] }) => {
    const i = a.keys.findIndex((k, n) => k !== b.keys[n]);
    return i < 0 ? 0 : b.keys[i] > a.keys[i] ? 1 : -1;
  };
  rows.sort(compare);
  return rows.map(({ info, stats, keys }) => ({
    id: info.id,
    name: info.name,
    tint: info.tint,
    rank: 1 + rows.filter((o) => compare({ keys }, o) > 0).length,
    score: stats.score,
    combo: stats.combo,
    bestCombo: stats.bestCombo,
    kills: stats.kills,
    ...(battle ? { lives: (stats as GameState).lives } : {}),
  }));
}

export function enemySpeed(level: number): number {
  return Math.min(6, 1.6 + (level - 1) * 0.3);
}

const RACE_SPEED_PER_EXTRA_PLAYER = 0.15;

/** A race moves faster with more shooters. Races and battles have no speed cap, so they always end. */
function chainSpeed(state: GameState): number {
  if (state.mode === 'coop') return enemySpeed(state.level);
  const extra = Math.max(0, state.players.length - 1);
  return (1.6 + (state.level - 1) * 0.3) * (1 + extra * RACE_SPEED_PER_EXTRA_PLAYER);
}

function spawnInterval(level: number, speed: number): number {
  // Spawn roughly as fast as the chain moves one gap, keeping it tightly packed.
  return Math.max(MIN_GAP / speed, 0.8 - (level - 1) * 0.05);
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

/**
 * Fires a shot. Returns events (empty if the shot is on cooldown or the game isn't running).
 * In a race or battle, owner must be one of the players; anyone else is a spectator.
 */
export function fire(state: GameState, color: ColorMask, owner?: string): GameEvent[] {
  if (state.status !== 'playing' || !Number.isInteger(color) || color < 1 || color > 7) return [];
  if (state.boards.length) {
    const board = state.boards.find((b) => b.id === owner);
    return board ? fire(board.game, color) : [];
  }
  const shooter = state.mode === 'race' ? state.players.find((p) => p.id === owner) : state;
  if (!shooter || state.time - shooter.lastShotAt < SHOT_COOLDOWN) return [];
  shooter.lastShotAt = state.time;
  state.shots.push({ id: state.nextId++, pos: 0, color, firedAt: state.time, owner });
  return ['shoot'];
}

/** Advances the game by dt seconds and returns what happened. */
export function tick(state: GameState, dt: number): GameEvent[] {
  return state.mode === 'battle' ? tickBattle(state, dt) : tickStrip(state, dt, () => pickColor(state.level));
}

function tickBattle(state: GameState, dt: number): GameEvent[] {
  if (state.status !== 'playing') return [];
  const events: GameEvent[] = [];
  state.time += dt;
  const level = 1 + Math.floor(state.time / BATTLE_LEVEL_SECONDS);
  if (level > state.level) {
    state.level = level;
    events.push('levelup');
  }

  const attackers: Board[] = [];
  for (const board of state.boards) {
    if (board.outAt !== null) continue;
    const { game } = board;
    game.level = state.level;
    for (const attack of board.incoming.filter((a) => a.landsAt <= state.time)) {
      game.extraLights += attack.lights;
      game.surge += attack.lights * MIN_GAP;
    }
    board.incoming = board.incoming.filter((a) => a.landsAt > state.time);

    for (const event of tickStrip(game, dt, () => {
      while (state.colors.length <= board.drawn) state.colors.push(pickColor(state.level));
      return state.colors[board.drawn++];
    })) {
      if (event === 'attack') attackers.push(board);
      else if (event !== 'gameover') events.push(event);
    }
    if (game.status === 'over') board.outAt = state.time;
  }

  // Sent after every strip has moved, so nobody gains from their place in the list.
  for (const attacker of attackers) {
    const rivals = state.boards.filter((b) => b !== attacker && b.outAt === null);
    if (!rivals.length) continue;
    const target = rivals[Math.floor(Math.random() * rivals.length)];
    target.incoming.push({ lights: ATTACK_LIGHTS, landsAt: state.time + ATTACK_WARNING });
    events.push('attack');
  }

  state.kills = state.boards.reduce((sum, b) => sum + b.game.kills, 0);
  const alive = state.boards.filter((b) => b.outAt === null).length;
  if (alive === 0 || (alive === 1 && state.boards.length > 1)) {
    state.status = 'over';
    events.push('gameover');
  }
  return events;
}

function tickStrip(state: GameState, dt: number, nextColor: () => ColorMask): GameEvent[] {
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
  if ((state.spawnTimer <= 0 || state.extraLights > 0) && !spawnBlocked) {
    state.enemies.push({ id: state.nextId++, pos: STRIP_LENGTH - 1, color: nextColor() });
    if (state.extraLights > 0) state.extraLights--;
    else state.spawnTimer = spawnInterval(state.level, chainSpeed(state)) * (0.9 + Math.random() * 0.2);
  }

  // Move
  const surge = Math.min(state.surge, SURGE_SPEED * dt);
  state.surge -= surge;
  const step = chainSpeed(state) * dt + surge;
  for (const e of state.enemies) e.pos -= step;
  for (const s of state.shots) s.pos += SHOT_SPEED * dt;

  // Collide: the lead shot meets the front-most enemy first.
  state.enemies.sort((a, b) => a.pos - b.pos);
  state.shots.sort((a, b) => b.pos - a.pos);
  const spentShots = new Set<number>();
  for (const shot of state.shots) {
    const front = state.enemies[0];
    if (!front || shot.pos < front.pos) continue;
    spentShots.add(shot.id);

    // Whoever fired scores: the player in a race, the shared game in co-op.
    const player = state.players.find((p) => p.id === shot.owner);
    const scorer = player ?? state;
    const tint = player?.tint;

    if ((shot.color & ~front.color) !== 0) {
      // A rival changed the chain while this shot was in flight, so the miss isn't its owner's fault.
      if (player && state.players.some((p) => p !== player && p.lastHitAt >= shot.firedAt)) {
        state.effects.push({ pos: front.pos, color: shot.color, age: 0, kind: 'fizzle' });
        continue;
      }
      // Wrong colour
      front.pos = Math.max(0.5, front.pos - WRONG_SHOT_PUSH);
      const lost = Math.min(scorer.score, WRONG_SHOT_PENALTY);
      scorer.score -= lost;
      scorer.combo = 0;
      state.effects.push({ pos: front.pos, color: shot.color, age: 0, kind: 'fizzle', tint, points: -lost });
      events.push('wrong');
      continue;
    }

    if (player) player.lastHitAt = state.time;
    front.color &= ~shot.color;
    if (front.color === 0) {
      state.enemies.shift();
      state.kills++;
      if (player) player.kills++;
      scorer.combo++;
      scorer.bestCombo = Math.max(scorer.bestCombo, scorer.combo);
      const points = 10 * state.level * comboMultiplier(scorer.combo);
      scorer.score += points;
      state.effects.push({ pos: front.pos, color: shot.color, age: 0, kind: 'burst', tint, points });
      events.push('kill');
      if (state.mode === 'battle' && state.combo % ATTACK_COMBO === 0) events.push('attack');
      const newLevel = 1 + Math.floor(state.kills / KILLS_PER_LEVEL);
      // Battle levels follow the clock, so every strip speeds up together.
      if (state.mode !== 'battle' && newLevel > state.level) {
        state.level = newLevel;
        events.push('levelup');
      }
    } else {
      scorer.score += STRIP_POINTS;
      state.effects.push({ pos: front.pos, color: shot.color, age: 0, kind: 'strip', tint, points: STRIP_POINTS });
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
