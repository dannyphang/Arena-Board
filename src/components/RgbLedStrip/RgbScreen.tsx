import React, { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { ArrowLeft, Heart, Maximize2, Minimize2, Settings, Smartphone, Volume2, VolumeX, Zap } from 'lucide-react';
import {
  B,
  COLOR_HEX,
  G,
  R,
  STRIP_LENGTH,
  addPlayer,
  createGame,
  fire,
  standings,
  startGame,
  tick,
  type GameEvent,
  type GameMode,
  type GameState,
  type Standing,
} from '../../games/rgb-led-strip/engine';
import { CHORD_WINDOW_MS, createChordBuffer } from '../../games/rgb-led-strip/chord';
import { playEvents, unlockAudio } from '../../games/rgb-led-strip/sfx';
import {
  closeRoom,
  createRoom,
  answerPings,
  listenControllers,
  type ControllerCommand,
  type ControllerInfo,
  listenInputs,
  publishState,
  type RoomState,
} from '../../games/rgb-led-strip/room';
import { isFirebaseConfigured } from '../../services/firebase';
import { BattleBoards } from './BattleBoards';
import { drawBoard, drawCannon, prepareCanvas, recoilOf } from './battleDraw';
import { Leaderboard, Podium, winnerText } from './RaceBoard';
import { PING_WINDOW_MS, PLAYER_COLORS, PingGraph, type PingSeries } from './PingGraph';

interface Hud {
  status: GameState['status'];
  score: number;
  lives: number;
  level: number;
  combo: number;
  bestCombo: number;
  kills: number;
  mode: GameMode;
  players: Standing[];
  playersKey: string; // changes whenever the standings do
}

const KEY_TO_COLOR: Record<string, number> = {
  j: R, a: R, '1': R, arrowleft: R,
  k: G, s: G, '2': G, arrowdown: G,
  l: B, d: B, '3': B, arrowright: B,
};

const MODE_KEY = 'arenaboard_rgb_mode';
const SCREEN_PLAYER = { id: 'screen', name: 'Big screen', tint: '#e2e8f0' }; // keyboard and on-screen buttons

const MODES: Array<{ id: GameMode; label: string; hint: string }> = [
  { id: 'coop', label: 'Team', hint: 'Everyone shares one score and one combo.' },
  {
    id: 'race',
    label: 'Score Race',
    hint: 'Same chain, separate scores. Whoever destroys a light gets its points. When the shared lives run out, the top score wins.',
  },
  {
    id: 'battle',
    label: 'Battle',
    hint: 'Everyone defends their own strip. Every 5 in a row sends 2 lights to a random rival. Last player standing wins.',
  },
];

const savedMode = (): GameMode => MODES.find((m) => m.id === localStorage.getItem(MODE_KEY))?.id ?? 'coop';

// In a battle, joining late with a fresh strip would be an advantage.
const BATTLE_JOIN_SECONDS = 10;

const BEST_KEY = 'arenaboard_rgb_best';
const PAUSE_ON_QUIT_KEY = 'arenaboard_rgb_pause_on_quit';

function hudOf(s: GameState): Hud {
  const players = standings(s);
  return {
    mode: s.mode,
    players,
    playersKey: players.map((p) => `${p.id}:${p.rank}:${p.score}:${p.combo}:${p.kills}:${p.lives}`).join('|'),
    status: s.status,
    score: s.score,
    lives: s.lives,
    level: s.level,
    combo: s.combo,
    bestCombo: s.bestCombo,
    kills: s.kills,
  };
}

function sameHud(a: Hud, b: Hud) {
  return (
    a.status === b.status &&
    a.mode === b.mode &&
    a.playersKey === b.playersKey &&
    a.score === b.score &&
    a.lives === b.lives &&
    a.level === b.level &&
    a.combo === b.combo &&
    a.kills === b.kills
  );
}

function drawStrip(canvas: HTMLCanvasElement, state: GameState) {
  const prepared = prepareCanvas(canvas);
  if (!prepared) return;
  const { c, w: cssW, h: cssH } = prepared;

  const padX = 56;
  const midY = cssH / 2;
  const span = cssW - padX - 24;
  const step = span / (STRIP_LENGTH - 1);
  const r = Math.max(3, Math.min(step * 0.36, 9));
  const xOf = (pos: number) => padX + pos * step;

  // Strip body
  c.fillStyle = '#0a0c12';
  c.strokeStyle = '#1e2433';
  c.lineWidth = 1;
  c.beginPath();
  c.roundRect(padX - step, midY - r * 2.4, span + step * 2, r * 4.8, r * 2);
  c.fill();
  c.stroke();

  // Danger zone tint near the base
  const danger = c.createLinearGradient(padX - step, 0, xOf(8), 0);
  danger.addColorStop(0, state.breachFlash > 0 ? 'rgba(255,40,40,0.55)' : 'rgba(255,40,40,0.14)');
  danger.addColorStop(1, 'rgba(255,40,40,0)');
  c.fillStyle = danger;
  c.fillRect(padX - step, midY - r * 2.4, xOf(8) - padX + step, r * 4.8);

  // Lights are drawn at their exact (fractional) position so they glide smoothly.
  const bead = (pos: number, color: number, radius: number, glow: number) => {
    c.shadowColor = COLOR_HEX[color];
    c.shadowBlur = glow;
    c.fillStyle = COLOR_HEX[color];
    c.beginPath();
    c.arc(xOf(pos), midY, radius, 0, Math.PI * 2);
    c.fill();
    c.shadowBlur = 0;
  };

  for (const sh of state.shots) {
    // Short fading trail behind each shot
    const trail = c.createLinearGradient(xOf(Math.max(0, sh.pos - 3)), 0, xOf(sh.pos), 0);
    trail.addColorStop(0, 'rgba(0,0,0,0)');
    const tint = state.players.find((p) => p.id === sh.owner)?.tint; // race: trail shows who fired
    trail.addColorStop(1, tint ?? COLOR_HEX[sh.color]);
    c.globalAlpha = 0.55;
    c.fillStyle = trail;
    c.fillRect(xOf(Math.max(0, sh.pos - 3)), midY - r * 0.35, xOf(sh.pos) - xOf(Math.max(0, sh.pos - 3)), r * 0.7);
    c.globalAlpha = 1;
    bead(sh.pos, sh.color, r * 0.7, r * 2.5);
    if (tint) {
      c.strokeStyle = tint;
      c.lineWidth = 1.5;
      c.beginPath();
      c.arc(xOf(sh.pos), midY, r * 1.15, 0, Math.PI * 2);
      c.stroke();
    }
  }
  for (const e of state.enemies) bead(e.pos, e.color, r * 1.05, r * 3.5);

  // Effects
  for (const fx of state.effects) {
    const t = fx.age / 0.45;
    const x = xOf(fx.pos);
    c.globalAlpha = 1 - t;
    if (fx.kind === 'burst') {
      c.strokeStyle = fx.tint ?? COLOR_HEX[fx.color];
      c.lineWidth = 2;
      c.beginPath();
      c.arc(x, midY, r + t * r * 6, 0, Math.PI * 2);
      c.stroke();
    } else if (fx.kind === 'strip') {
      c.strokeStyle = fx.tint ?? COLOR_HEX[fx.color];
      c.lineWidth = 1.5;
      c.beginPath();
      c.arc(x, midY, r + t * r * 3, 0, Math.PI * 2);
      c.stroke();
    } else {
      c.fillStyle = '#9ca3af';
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2 + fx.age * 4;
        c.fillRect(x + Math.cos(a) * t * r * 4, midY + Math.sin(a) * t * r * 4, 2, 2);
      }
    }
    if (fx.tint && fx.points) {
      c.fillStyle = fx.tint;
      c.font = "700 16px Fredoka, sans-serif";
      c.textAlign = 'center';
      c.fillText(fx.points > 0 ? `+${fx.points}` : `${fx.points}`, x, midY - r * 3 - t * 22);
    }
    c.globalAlpha = 1;
  }

  const lastShotAt = Math.max(state.lastShotAt, ...state.players.map((p) => p.lastShotAt));
  drawCannon(c, 24, midY, 0, state.breachFlash > 0 ? '#ff3b3b' : '#e2e8f0', recoilOf(state.time, lastShotAt));
}

export const RgbScreen: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const boardCanvases = useRef(new Map<string, HTMLCanvasElement>());
  const registerCanvas = useCallback((id: string, el: HTMLCanvasElement | null) => {
    if (el) boardCanvases.current.set(id, el);
    else boardCanvases.current.delete(id);
  }, []);
  const [gameOnly, setGameOnly] = useState(false);
  const gameRef = useRef<GameState>(null!);
  if (!gameRef.current) gameRef.current = createGame(savedMode());
  const mutedRef = useRef(false);
  const [hud, setHud] = useState<Hud>(() => hudOf(gameRef.current));
  const [muted, setMuted] = useState(false);
  const [best, setBest] = useState<number>(() => Number(localStorage.getItem(BEST_KEY) || 0));
  const [code, setCode] = useState<string | null>(null);
  const [roomError, setRoomError] = useState<string | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [controllers, setControllers] = useState<ControllerInfo[]>([]);
  const [pauseOnQuit, setPauseOnQuit] = useState(() => localStorage.getItem(PAUSE_ON_QUIT_KEY) === 'true');
  const pauseOnQuitRef = useRef(pauseOnQuit);
  const [pausedBy, setPausedBy] = useState<string | null>(null);
  const [pauseNote, setPauseNote] = useState<string | null>(null);

  const togglePauseOnQuit = () => {
    const next = !pauseOnQuitRef.current;
    pauseOnQuitRef.current = next;
    setPauseOnQuit(next);
    localStorage.setItem(PAUSE_ON_QUIT_KEY, String(next));
  };

  // Stable colour per player, shared by the players list and the ping graph.
  const playerColors = useRef(new Map<string, string>());
  const colorFor = (uid: string) => {
    let c = playerColors.current.get(uid);
    if (!c) {
      c = PLAYER_COLORS[playerColors.current.size % PLAYER_COLORS.length];
      playerColors.current.set(uid, c);
    }
    return c;
  };

  // Ping history: sample every phone's latest ping every 2 s, keep 60 s.
  const controllersRef = useRef<ControllerInfo[]>([]);
  controllersRef.current = controllers;
  const historyRef = useRef(new Map<string, PingSeries>());
  const [history, setHistory] = useState<{ now: number; series: PingSeries[] }>({ now: Date.now(), series: [] });
  useEffect(() => {
    const sample = () => {
      const now = Date.now();
      const map = historyRef.current;
      for (const ctl of controllersRef.current) {
        let series = map.get(ctl.uid);
        if (!series) {
          series = { uid: ctl.uid, name: ctl.name, color: colorFor(ctl.uid), points: [] };
          map.set(ctl.uid, series);
        }
        series.name = ctl.name;
        if (ctl.ping !== null) series.points.push({ t: now, ms: ctl.ping });
      }
      for (const [uid, series] of map) {
        series.points = series.points.filter((p) => now - p.t <= PING_WINDOW_MS);
        const connected = controllersRef.current.some((c) => c.uid === uid);
        if (!connected && series.points.length === 0) map.delete(uid);
      }
      setHistory({ now, series: [...map.values()].map((s) => ({ ...s, points: [...s.points] })) });
    };
    sample();
    const id = setInterval(sample, 2000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const emit = useCallback((events: GameEvent[]) => {
    playEvents(events, mutedRef.current);
  }, []);

  const shoot = useCallback(
    (mask: number, owner: string = SCREEN_PLAYER.id) => {
      const g = gameRef.current;
      // Playing on this computer joins the race or battle with the first shot.
      if (owner === SCREEN_PLAYER.id && g.status === 'playing' && (g.mode !== 'battle' || g.time < BATTLE_JOIN_SECONDS)) {
        addPlayer(g, SCREEN_PLAYER);
      }
      emit(fire(g, mask, owner));
    },
    [emit],
  );

  const start = useCallback(() => {
    const g = gameRef.current;
    if (g.status === 'playing') return;
    unlockAudio();
    setPausedBy(null);
    setPauseNote(null);
    if (g.status === 'paused') g.status = 'playing';
    else {
      const roster = controllersRef.current.map((p) => ({ id: p.uid, name: p.name, tint: colorFor(p.uid) }));
      if (!roster.length) roster.push(SCREEN_PLAYER);
      gameRef.current = startGame(g.mode, roster);
    }
  }, []);

  const inGame = hud.status === 'playing' || hud.status === 'paused';
  const chooseMode = (mode: GameMode) => {
    const { status } = gameRef.current;
    if (status === 'playing' || status === 'paused') return;
    localStorage.setItem(MODE_KEY, mode);
    gameRef.current = createGame(mode);
  };

  const handleCommand = useCallback(
    (cmd: ControllerCommand, name: string) => {
      const g = gameRef.current;
      switch (cmd) {
        case 'start':
          start();
          break;
        case 'pause':
          if (g.status === 'playing') {
            g.status = 'paused';
            setPausedBy(name);
            setPauseNote(`${name} is deciding whether to quit`);
          }
          break;
        case 'resume':
          if (g.status === 'paused') start();
          break;
        case 'quit': {
          if (g.status !== 'playing' && g.status !== 'paused') break;
          // The quitter is still listed until their phone disconnects.
          const othersLeft = controllersRef.current.length - 1 > 0;
          if (pauseOnQuitRef.current || !othersLeft) {
            g.status = 'paused';
            setPausedBy(null);
            setPauseNote(`${name} left the game. Press Resume to keep playing.`);
          } else if (g.status === 'paused') {
            start(); // setting off: the remaining players carry on
          }
          break;
        }
      }
    },
    [start],
  );

  // Pause when the last phone leaves mid-game (keyboard-only games never pause).
  const prevControllerCount = useRef(0);
  useEffect(() => {
    const prev = prevControllerCount.current;
    prevControllerCount.current = controllers.length;
    if (prev > 0 && controllers.length === 0 && gameRef.current.status === 'playing') {
      gameRef.current.status = 'paused';
    }
  }, [controllers.length]);

  // Game loop
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let lastHud = hudOf(gameRef.current);
    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const events = tick(gameRef.current, dt);
      if (events.length) emit(events);
      if (canvasRef.current) drawStrip(canvasRef.current, gameRef.current);
      for (const board of gameRef.current.boards) {
        const canvas = boardCanvases.current.get(board.id);
        if (canvas) drawBoard(canvas, board);
      }
      const next = hudOf(gameRef.current);
      if (!sameHud(next, lastHud)) {
        lastHud = next;
        setHud(next);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [emit]);

  // Save best score on game over
  useEffect(() => {
    if (hud.mode === 'coop' && hud.status === 'over' && hud.score > best) {
      setBest(hud.score);
      localStorage.setItem(BEST_KEY, String(hud.score));
    }
  }, [hud.mode, hud.status, hud.score, best]);

  // Keyboard controls (chorded: press two keys together for a mixed colour)
  useEffect(() => {
    const chord = createChordBuffer(CHORD_WINDOW_MS, (mask) => shoot(mask));
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat) return;
      const key = e.key.toLowerCase();
      if (key === ' ' || key === 'enter') {
        e.preventDefault();
        start();
        return;
      }
      const bit = KEY_TO_COLOR[key];
      if (bit) {
        e.preventDefault();
        chord.press(bit);
      }
    };
    const unlock = () => unlockAudio();
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', unlock);
    return () => {
      chord.dispose();
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', unlock);
    };
  }, [shoot, start]);

  // Firebase room
  useEffect(() => {
    if (!isFirebaseConfigured()) {
      setRoomError('Firebase is not configured, so phone controllers are off. Keyboard play still works.');
      return;
    }
    let cancelled = false;
    let roomCode: string | null = null;
    const unsubs: Array<() => void> = [];
    createRoom()
      .then((c) => {
        if (cancelled) {
          closeRoom(c).catch(() => {});
          return;
        }
        roomCode = c;
        setCode(c);
        unsubs.push(
          listenInputs(c, (input) => {
            if (input.kind === 'command') handleCommand(input.cmd, input.name);
            else if (input.uid !== SCREEN_PLAYER.id) shoot(input.color, input.uid);
          }),
        );
        unsubs.push(listenControllers(c, setControllers));
        unsubs.push(answerPings(c));
      })
      .catch((err: Error) => {
        console.error('RGB room error', err);
        setRoomError(`Could not open a room: ${err.message}`);
      });
    return () => {
      cancelled = true;
      unsubs.forEach((u) => u());
      if (roomCode) closeRoom(roomCode).catch(() => {});
    };
  }, [shoot, handleCommand]);

  // Publish score/lives to phones (throttled)
  const lastPublish = useRef(0);
  const pendingPublish = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!code) return;
    const state: RoomState = {
      status: hud.status,
      score: hud.score,
      lives: hud.lives,
      level: hud.level,
      combo: hud.combo,
      kills: hud.kills,
      bestCombo: hud.bestCombo,
      mode: hud.mode,
      players: hud.players.length
        ? Object.fromEntries(
            hud.players.map(({ id, name, tint, rank, score, combo, bestCombo, kills, lives }) => [
              id,
              { name, tint, rank, score, combo, bestCombo, kills, ...(lives === undefined ? {} : { lives }) },
            ]),
          )
        : null,
      pausedBy: hud.status === 'paused' ? pausedBy : null,
      pauseNote: hud.status === 'paused' ? pauseNote : null,
      pauseOnQuit,
    };
    const send = () => {
      lastPublish.current = Date.now();
      pendingPublish.current = null;
      publishState(code, state).catch(() => {});
    };
    if (pendingPublish.current) clearTimeout(pendingPublish.current);
    const wait = 250 - (Date.now() - lastPublish.current);
    if (wait <= 0) send();
    else pendingPublish.current = setTimeout(send, wait);
  }, [code, hud.status, hud.score, hud.lives, hud.level, hud.combo, hud.kills, hud.bestCombo, hud.mode, hud.playersKey, pausedBy, pauseNote, pauseOnQuit]);

  const controllerUrl = code ? `${window.location.origin}/rgb/c/${code}` : '';
  const isLocalhost = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);

  useEffect(() => {
    if (!controllerUrl) return;
    QRCode.toDataURL(controllerUrl, { margin: 1, width: 240, color: { dark: '#0f172a', light: '#ffffff' } })
      .then(setQr)
      .catch(() => setQr(null));
  }, [controllerUrl]);

  const toggleMute = () => {
    mutedRef.current = !mutedRef.current;
    setMuted(mutedRef.current);
  };

  const race = hud.mode === 'race';
  const battle = hud.mode === 'battle';
  const versus = race || battle;
  const isConnected = (id: string) => id === SCREEN_PLAYER.id || controllers.some((c) => c.uid === id);
  // Strips keep their seat while the standings change.
  const seats = battle
    ? gameRef.current.boards.flatMap((b) => hud.players.find((p) => p.id === b.id) ?? [])
    : [];
  const buttons = [
    { bit: R, label: 'R', key: 'J', className: 'bg-red-500 shadow-red-500/50' },
    { bit: G, label: 'G', key: 'K', className: 'bg-green-500 shadow-green-500/50' },
    { bit: B, label: 'B', key: 'L', className: 'bg-blue-500 shadow-blue-500/50' },
  ];

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className={`${gameOnly ? '' : 'max-w-6xl'} mx-auto px-4 sm:px-6 py-4 flex items-center justify-between`}>
        <a href="/" className="flex items-center gap-2 text-sm text-slate-400 hover:text-amber-300 transition">
          <ArrowLeft className="w-4 h-4" /> Arena Board
        </a>
        <h1 className="text-2xl font-black font-['Fredoka'] tracking-wide">
          <span className="text-red-500">R</span>
          <span className="text-green-400">G</span>
          <span className="text-blue-500">B</span> LED Strip
        </h1>
        <div className="flex items-center gap-2">
        <button
          onClick={(e) => {
            setGameOnly((v) => !v);
            e.currentTarget.blur(); // so Space still starts the game
          }}
          aria-pressed={gameOnly}
          className="flex items-center gap-2 px-3 h-9 rounded-xl border border-slate-800 text-sm font-semibold text-slate-300 hover:text-white"
        >
          {gameOnly ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          {gameOnly ? 'Show info' : 'Game only'}
        </button>
        <button
          onClick={toggleMute}
          className="p-2 rounded-xl border border-slate-800 text-slate-400 hover:text-slate-100"
          aria-label={muted ? 'Unmute' : 'Mute'}
        >
          {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
        </button>
        </div>
      </header>

      <main className={`${gameOnly ? '' : 'max-w-6xl'} mx-auto px-4 sm:px-6 pb-10 space-y-6`}>
        {/* HUD */}
        <div className={`grid grid-cols-2 ${battle ? 'sm:grid-cols-4' : 'sm:grid-cols-5'} gap-3`}>
          {versus ? (
            <>
              <Stat label="Mode" value={<span className="font-['Fredoka'] text-base">{battle ? 'Battle' : 'Score Race'}</span>} />
              <Stat label="Level" value={hud.level} />
              {battle && inGame ? (
                <Stat
                  label="Still in"
                  value={`${hud.players.filter((p) => p.lives).length}/${hud.players.length}`}
                />
              ) : (
                <Stat label="Players" value={hud.status === 'ready' ? controllers.length : hud.players.length} />
              )}
              <Stat label="Lights" value={hud.kills} />
            </>
          ) : (
            <>
              <Stat label="Score" value={hud.score} />
              <Stat label="Level" value={hud.level} />
              <Stat label="Combo" value={hud.combo ? `x${hud.combo}` : '–'} />
              <Stat label="Best" value={best} />
            </>
          )}
          {!battle && (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 px-4 py-3 flex items-center justify-between col-span-2 sm:col-span-1">
            <span className="text-[11px] uppercase tracking-wider text-slate-500 font-bold">Lives</span>
            <span className="flex gap-1">
              {Array.from({ length: 3 }, (_, i) => (
                <Heart
                  key={i}
                  className={`w-5 h-5 ${i < hud.lives ? 'text-red-500 fill-red-500' : 'text-slate-700'}`}
                />
              ))}
            </span>
          </div>
          )}
        </div>

        {/* Strip */}
        <div className="relative rounded-3xl border border-slate-800 bg-gradient-to-b from-slate-900 to-slate-950 p-2">
          {!battle ? (
            <canvas ref={canvasRef} className={`w-full block ${gameOnly ? 'h-72' : 'h-36'}`} />
          ) : seats.length ? (
            <BattleBoards players={seats} tall={gameOnly} isConnected={isConnected} registerCanvas={registerCanvas} />
          ) : (
            <div className="h-72" />
          )}
          {hud.status !== 'playing' && (
            <div className="absolute inset-0 rounded-3xl bg-slate-950/75 backdrop-blur-sm flex flex-col items-center justify-center gap-3 text-center px-4">
              {hud.status === 'over' ? (
                <>
                  <p className="text-3xl font-black font-['Fredoka']">{versus ? winnerText(hud.players) : 'Game over'}</p>
                  <p className={`text-slate-300 text-sm ${versus ? 'hidden' : ''}`}>
                    Score <b className="text-amber-300">{hud.score}</b> · {hud.kills} lights destroyed · best combo x
                    {hud.bestCombo}
                  </p>
                </>
              ) : hud.status === 'paused' ? (
                <>
                  <p className="text-3xl font-black font-['Fredoka']">Paused</p>
                  <p className="text-slate-300 text-sm">
                    {pauseNote ??
                      (controllers.length
                        ? 'Press Resume on your phone'
                        : 'The phone disconnected. Reconnect to keep playing.')}
                  </p>
                </>
              ) : (
                <p className="text-3xl font-black font-['Fredoka']">{battle ? 'Last one standing wins' : race ? 'Race for the top score' : 'Defend the strip'}</p>
              )}
              <button
                onClick={start}
                className="px-6 py-2.5 rounded-2xl bg-amber-400 text-slate-950 font-extrabold hover:bg-amber-300 transition"
              >
                {hud.status === 'over' ? 'Play again' : hud.status === 'paused' ? 'Resume' : 'Start'}
              </button>
              <p className="text-xs text-slate-400">Space on the keyboard, or Start on your phone</p>
            </div>
          )}
        </div>

        {race && inGame && (
          <Leaderboard
            players={hud.players}
            isConnected={isConnected}
          />
        )}
        {versus && hud.status === 'over' && hud.players.length > 1 && <Podium players={hud.players} />}

        {!gameOnly && (
        <div className="grid md:grid-cols-[1fr_320px] gap-6">
          {/* On-screen buttons + rules */}
          <div className="space-y-5">
            <div className="flex items-center justify-center gap-6">
              {buttons.map((b) => (
                <button
                  key={b.label}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    shoot(b.bit);
                  }}
                  className={`w-20 h-20 rounded-full ${b.className} shadow-lg text-white font-black text-xl active:scale-95 transition border-4 border-white/20`}
                >
                  {b.label}
                  <span className="block text-[10px] font-semibold opacity-80">{b.key}</span>
                </button>
              ))}
            </div>

            <PingGraph series={history.series} now={history.now} />

            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 text-sm text-slate-300 space-y-2">
              <p className="font-bold text-slate-100 flex items-center gap-2">
                <Zap className="w-4 h-4 text-amber-400" /> How to play
              </p>
              <ul className="list-disc pl-5 space-y-1">
                <li>Coloured lights race down the strip toward your base on the left.</li>
                <li>Shoot the matching colour to destroy them. Let one reach your base and you lose a life.</li>
                <li>
                  Mixed lights (<span className="text-yellow-300">yellow</span>,{' '}
                  <span className="text-fuchsia-400">magenta</span>, <span className="text-cyan-300">cyan</span>,{' '}
                  white) appear from level 3. Press two buttons together to fire the mix, or shoot one channel at a time
                  to strip it away.
                </li>
                {battle && (
                  <li>
                    Battle: every strip gets the same colours in the same order. Destroy 5 in a row to send 2 extra lights
                    to a random rival. Red bars beside your strip warn you {'\u2013'} the lights land 2.5 seconds later and
                    push your chain closer. To play on this computer too, fire within the first 10 seconds.
                  </li>
                )}
                {race && (
                  <li>
                    Score Race: your score and combo are your own. If a rival destroys the light you aimed at first, your
                    late shot costs nothing. Anyone joining mid-race plays in the next one.
                  </li>
                )}
                <li>Wrong colour costs points and pushes the light closer, so don't just mash.</li>
                <li>Keyboard: J / K / L (or A / S / D) to shoot, Space to start.</li>
              </ul>
            </div>
          </div>

          {/* Phone controller panel */}
          <div className="space-y-6">
          <aside className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
            <p className="font-bold flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-amber-400" /> Phone controller
            </p>
            {roomError ? (
              <p className="text-sm text-red-300">{roomError}</p>
            ) : !code ? (
              <p className="text-sm text-slate-400">Opening a room…</p>
            ) : (
              <>
                <div className="flex justify-center">
                  {qr ? (
                    <img src={qr} alt="QR code for the phone controller" className="w-48 h-48 rounded-xl bg-white p-1" />
                  ) : (
                    <div className="w-48 h-48 rounded-xl bg-slate-800" />
                  )}
                </div>
                <div className="text-center">
                  <p className="text-[11px] uppercase tracking-wider text-slate-500 font-bold">Room code</p>
                  <p className="text-4xl font-black tracking-[0.3em] font-mono">{code}</p>
                </div>
                <p className="text-xs text-slate-400 text-center break-all">
                  Scan the code, or open <span className="text-slate-200">{window.location.origin}/rgb/c</span> and
                  enter the room code.
                </p>
                {controllers.length ? (
                  <ul className="space-y-1.5">
                    {controllers.map((ctl, i) => (
                      <li
                        key={ctl.uid}
                        className="flex items-center justify-between rounded-xl bg-slate-950/60 border border-slate-800 px-3 py-2 text-sm"
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: colorFor(ctl.uid) }} />
                          <span className="font-semibold text-slate-100 truncate">{ctl.name}</span>
                        </span>
                        <PingBadge ms={ctl.ping} />
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-center font-semibold text-slate-500">Waiting for a phone…</p>
                )}
                {isLocalhost && (
                  <p className="text-xs text-amber-300/90 bg-amber-500/10 border border-amber-500/20 rounded-lg p-2">
                    Your phone can't open "localhost". Open this page on the computer using its network address
                    (e.g. http://192.168.x.x:3000/rgb) so the QR code points somewhere your phone can reach.
                  </p>
                )}
              </>
            )}
          </aside>

          {/* Settings (big screen only) */}
          <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-3">
            <p className="font-bold flex items-center gap-2">
              <Settings className="w-4 h-4 text-amber-400" /> Settings
            </p>
            <div className="space-y-1.5">
              <p className="text-sm font-semibold">Game mode</p>
              <div role="radiogroup" aria-label="Game mode" className="grid grid-cols-3 gap-1 rounded-xl bg-slate-950 p-1">
                {MODES.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    role="radio"
                    aria-checked={hud.mode === m.id}
                    disabled={inGame}
                    onClick={(e) => {
                      chooseMode(m.id);
                      e.currentTarget.blur(); // so Space starts the game
                    }}
                    className={`rounded-lg py-2 text-sm font-bold transition disabled:cursor-not-allowed ${
                      hud.mode === m.id ? 'bg-amber-400 text-slate-950' : 'text-slate-300 hover:text-white disabled:opacity-40'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
              <p className="text-xs text-slate-400">
                {inGame ? 'You can change the mode after this game.' : MODES.find((m) => m.id === hud.mode)?.hint}
              </p>
            </div>
            <label className="flex items-start gap-3 cursor-pointer">
              <span className="flex-1">
                <span className="block text-sm font-semibold text-slate-100">Pause game when anyone quits</span>
                <span className="block text-xs text-slate-400 mt-0.5">
                  {pauseOnQuit
                    ? 'On: when a player leaves, the game stays paused for everyone until someone presses Resume.'
                    : 'Off: when a player leaves, the game carries on for the others.'}{' '}
                  Tapping ✕ always pauses while that player decides, and the game never ends because someone quit.
                </span>
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={pauseOnQuit}
                aria-label="Pause game when anyone quits"
                onClick={togglePauseOnQuit}
                className={`relative shrink-0 w-11 h-6 rounded-full transition ${pauseOnQuit ? 'bg-amber-400' : 'bg-slate-700'}`}
              >
                <span
                  className={`absolute top-0.5 w-5 h-5 rounded-full bg-white transition-all ${pauseOnQuit ? 'left-[22px]' : 'left-0.5'}`}
                />
              </button>
            </label>
          </section>
          </div>
        </div>
        )}
      </main>
    </div>
  );
};

export function pingTone(ms: number | null): string {
  if (ms === null) return 'bg-slate-500';
  if (ms < 150) return 'bg-emerald-400';
  if (ms < 300) return 'bg-yellow-400';
  return 'bg-red-500';
}

const PingBadge: React.FC<{ ms: number | null }> = ({ ms }) => (
  <span className="flex items-center gap-1.5 font-mono text-xs text-slate-300" title="Round trip phone → screen → phone">
    <span className={`w-2 h-2 rounded-full ${pingTone(ms)}`} />
    {ms === null ? '– ms' : `${ms} ms`}
  </span>
);

const Stat: React.FC<{ label: string; value: React.ReactNode }> = ({ label, value }) => (
  <div className="rounded-2xl border border-slate-800 bg-slate-900/70 px-4 py-3 flex items-center justify-between">
    <span className="text-[11px] uppercase tracking-wider text-slate-500 font-bold">{label}</span>
    <span className="text-xl font-black font-mono">{value}</span>
  </div>
);

export default RgbScreen;
