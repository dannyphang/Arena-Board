// Firebase Realtime Database protocol between the game screen and phone controllers.
//
// rgbRooms/{code}
//   createdAt     server timestamp
//   state         { status, score, lives, level, mode, players? }   written by the screen, shown on phones
//   controllers   { [uid]: { name, ping } }         presence, display name and last ping; removed on disconnect
//   ping / pong   { [uid]: id }                     phone writes ping, screen echoes it to pong (RTT)
//   inputs        { [pushId]: { u, c } or { cmd, n } }  written by phones, consumed + deleted by the screen
//
// The screen removes the whole room when it disconnects.

import {
  get,
  onChildAdded,
  onChildChanged,
  onDisconnect,
  onValue,
  push,
  ref,
  remove,
  serverTimestamp,
  set,
} from 'firebase/database';
import { ensureAuth, getDb } from '../../services/firebase';
import type { GameMode } from './engine';

/** One player's standing in a race or battle, as shown on phones. */
export interface PlayerStanding {
  name: string;
  tint: string;
  rank: number;
  score: number;
  combo: number;
  bestCombo: number;
  kills: number;
  lives?: number; // battle only; 0 = out
}

export interface RoomState {
  status: 'ready' | 'playing' | 'paused' | 'over';
  score: number;
  lives: number;
  level: number;
  combo?: number;
  kills?: number;
  bestCombo?: number;
  mode?: GameMode;
  /** Race or battle standings by phone uid. Someone who joined midway isn't listed until the next game. */
  players?: Record<string, PlayerStanding> | null;
  /** Name of the player whose ✕ paused the game, if any. */
  pausedBy?: string | null;
  /** Why the game is paused, shown on phones (e.g. "Mei left the game"). */
  pauseNote?: string | null;
  /** Screen setting: a player leaving keeps the game paused for everyone. */
  pauseOnQuit?: boolean;
}

export type ControllerCommand = 'start' | 'pause' | 'resume' | 'quit';

export type ControllerInput =
  | { kind: 'shot'; color: number; uid: string }
  | { kind: 'command'; cmd: ControllerCommand; name: string };

const COMMANDS: ControllerCommand[] = ['start', 'pause', 'resume', 'quit'];

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I or O

function randomCode(): string {
  let code = '';
  for (let i = 0; i < 4; i++) code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  return code;
}

export const MAX_NAME_LENGTH = 16;

export function cleanName(name: string): string {
  return name.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_LENGTH);
}

export function normalizeCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
}

const roomPath = (code: string) => `rgbRooms/${code}`;

// ---------- Screen side ----------

export async function createRoom(): Promise<string> {
  await ensureAuth();
  const db = getDb();
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = randomCode();
    const roomRef = ref(db, roomPath(code));
    if ((await get(roomRef)).exists()) continue;
    await onDisconnect(roomRef).remove();
    await set(roomRef, {
      createdAt: serverTimestamp(),
      state: { status: 'ready', score: 0, lives: 3, level: 1 } satisfies RoomState,
    });
    return code;
  }
  throw new Error('Could not find a free room code. Try again.');
}

export function closeRoom(code: string): Promise<void> {
  return remove(ref(getDb(), roomPath(code)));
}

export function publishState(code: string, state: RoomState): Promise<void> {
  return set(ref(getDb(), `${roomPath(code)}/state`), state);
}

/** Calls onInput for each controller input, deleting it once read. Returns an unsubscribe function. */
export function listenInputs(code: string, onInput: (input: ControllerInput) => void): () => void {
  return onChildAdded(ref(getDb(), `${roomPath(code)}/inputs`), (snap) => {
    const val = snap.val() as { c?: number; u?: string; cmd?: string; n?: string } | null;
    remove(snap.ref).catch(() => {});
    if (!val) return;
    if (val.cmd && (COMMANDS as string[]).includes(val.cmd)) {
      onInput({ kind: 'command', cmd: val.cmd as ControllerCommand, name: cleanName(val.n ?? '') || 'A player' });
    } else if (typeof val.c === 'number') onInput({ kind: 'shot', color: val.c, uid: String(val.u ?? '') });
  });
}

export interface ControllerInfo {
  uid: string;
  name: string;
  /** Round-trip ms phone -> screen -> phone, or null before the first measurement. */
  ping: number | null;
}

export function listenControllers(code: string, onList: (list: ControllerInfo[]) => void): () => void {
  return onValue(ref(getDb(), `${roomPath(code)}/controllers`), (snap) => {
    const val = (snap.val() ?? {}) as Record<string, { ping?: number; name?: string } | true>;
    onList(
      Object.entries(val).map(([uid, info], i) => ({
        uid,
        name: (typeof info === 'object' && info.name && cleanName(info.name)) || `Player ${i + 1}`,
        ping: typeof info === 'object' && typeof info.ping === 'number' && info.ping >= 0 ? info.ping : null,
      })),
    );
  });
}

/** Echoes each phone's ping id back to it so the phone can time the round trip. */
export function answerPings(code: string): () => void {
  const db = getDb();
  const echo = (snap: { key: string | null; val: () => unknown }) => {
    if (!snap.key) return;
    set(ref(db, `${roomPath(code)}/pong/${snap.key}`), snap.val()).catch(() => {});
  };
  const pingRef = ref(db, `${roomPath(code)}/ping`);
  const offAdded = onChildAdded(pingRef, echo);
  const offChanged = onChildChanged(pingRef, echo);
  return () => {
    offAdded();
    offChanged();
  };
}

// ---------- Controller side ----------

/** Joins a room as a controller. Resolves to this phone's uid, or null if the room doesn't exist. */
export async function joinRoom(code: string, name: string): Promise<string | null> {
  const user = await ensureAuth();
  const db = getDb();
  if (!(await get(ref(db, `${roomPath(code)}/createdAt`))).exists()) return null;
  const presenceRef = ref(db, `${roomPath(code)}/controllers/${user.uid}`);
  await onDisconnect(presenceRef).remove();
  await onDisconnect(ref(db, `${roomPath(code)}/ping/${user.uid}`)).remove();
  await onDisconnect(ref(db, `${roomPath(code)}/pong/${user.uid}`)).remove();
  await set(presenceRef, { name: cleanName(name) || 'Player', ping: -1 });
  return user.uid;
}

export function leaveRoom(code: string): void {
  ensureAuth()
    .then((user) => {
      const db = getDb();
      return Promise.all(
        ['controllers', 'ping', 'pong'].map((k) => remove(ref(db, `${roomPath(code)}/${k}/${user.uid}`))),
      );
    })
    .catch(() => {});
}

/**
 * Measures the round trip phone -> Firebase -> screen -> Firebase -> phone every intervalMs.
 * Reports each result and stores it in the phone's presence entry so the screen can show it.
 */
export function startPinging(code: string, onPing: (ms: number) => void, intervalMs = 2000): () => void {
  let stopped = false;
  let seq = 0;
  let sentAt = 0;
  let pendingId = -1;
  let offPong: (() => void) | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;

  ensureAuth()
    .then((user) => {
      if (stopped) return;
      const db = getDb();
      const base = roomPath(code);
      offPong = onValue(ref(db, `${base}/pong/${user.uid}`), (snap) => {
        if (snap.val() !== pendingId || pendingId < 0) return;
        const ms = Math.round(performance.now() - sentAt);
        pendingId = -1;
        onPing(ms);
        set(ref(db, `${base}/controllers/${user.uid}/ping`), ms).catch(() => {});
      });
      const send = () => {
        pendingId = ++seq;
        sentAt = performance.now();
        set(ref(db, `${base}/ping/${user.uid}`), pendingId).catch(() => {});
      };
      send();
      timer = setInterval(send, intervalMs);
    })
    .catch(() => {});

  return () => {
    stopped = true;
    offPong?.();
    if (timer) clearInterval(timer);
  };
}

export function sendShot(code: string, uid: string, color: number): void {
  push(ref(getDb(), `${roomPath(code)}/inputs`), { c: color, u: uid }).catch(() => {});
}

export function sendCommand(code: string, cmd: ControllerCommand, name: string): Promise<void> {
  return push(ref(getDb(), `${roomPath(code)}/inputs`), { cmd, n: cleanName(name) })
    .then(() => {})
    .catch(() => {});
}

export function listenRoomState(code: string, onState: (state: RoomState | null) => void): () => void {
  return onValue(ref(getDb(), `${roomPath(code)}/state`), (snap) => onState(snap.val()));
}
