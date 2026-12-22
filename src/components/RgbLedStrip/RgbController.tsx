import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Circle, Heart, Pause, Play, RotateCw, Square, Triangle, X } from 'lucide-react';
import { B, G, R } from '../../games/rgb-led-strip/engine';
import { CHORD_WINDOW_MS, createChordBuffer } from '../../games/rgb-led-strip/chord';
import {
  MAX_NAME_LENGTH,
  cleanName,
  joinRoom,
  leaveRoom,
  listenRoomState,
  normalizeCode,
  sendCommand,
  sendShot,
  startPinging,
  type PlayerStanding,
  type RoomState,
} from '../../games/rgb-led-strip/room';
import { isFirebaseConfigured } from '../../services/firebase';

const NAME_KEY = 'arenaboard_rgb_name';
const PHONE_BEST_KEY = 'arenaboard_rgb_phone_best';
const PHONE_RACE_BEST_KEY = 'arenaboard_rgb_phone_race_best';
const PHONE_BATTLE_BEST_KEY = 'arenaboard_rgb_phone_battle_best';
const PURPLE = '#46178F';
const DEEP = '#2a0d5c';

const TILES = [
  { bit: R, label: 'RED', Icon: Triangle, face: '#E21B3C', edge: '#9b1028', glow: 'rgba(226,27,60,0.55)' },
  { bit: G, label: 'GREEN', Icon: Square, face: '#26890C', edge: '#175707', glow: 'rgba(38,137,12,0.55)' },
  { bit: B, label: 'BLUE', Icon: Circle, face: '#1368CE', edge: '#0b4590', glow: 'rgba(19,104,206,0.55)' },
];

function defaultName(): string {
  try {
    const saved = localStorage.getItem(NAME_KEY);
    if (saved) return saved;
    const profile = JSON.parse(localStorage.getItem('arenaboard_user_profile') || 'null');
    if (profile?.username) return cleanName(profile.username);
  } catch {
    /* ignore */
  }
  return '';
}

function pingColor(ms: number | null) {
  if (ms === null) return '#a1a1aa';
  if (ms < 150) return '#4ade80';
  if (ms < 300) return '#facc15';
  return '#ef4444';
}

interface Session {
  code: string;
  name: string;
  attempt: number;
}

export const RgbController: React.FC<{ initialCode?: string }> = ({ initialCode }) => {
  const [code, setCode] = useState(initialCode ? normalizeCode(initialCode) : '');
  const [editingCode, setEditingCode] = useState(!initialCode);
  const [name, setName] = useState(defaultName);
  const [session, setSession] = useState<Session | null>(null);
  const [uid, setUid] = useState<string | null>(null); // set once joined
  const joined = uid !== null;
  const [notice, setNotice] = useState<string | null>(null);
  const [room, setRoom] = useState<RoomState | null>(null);
  const [ping, setPing] = useState<number | null>(null);
  const [confirmQuit, setConfirmQuit] = useState(false);
  const [newBest, setNewBest] = useState(false);
  const lastStatus = useRef<RoomState['status'] | null>(null);
  const pausedByMe = useRef(false);

  // No pinch-zoom or pull-to-refresh while holding the phone.
  useEffect(() => {
    const prevent = (e: TouchEvent) => {
      if (e.touches.length > 1) e.preventDefault();
    };
    document.addEventListener('touchmove', prevent, { passive: false });
    document.body.style.overscrollBehavior = 'none';
    return () => {
      document.removeEventListener('touchmove', prevent);
      document.body.style.overscrollBehavior = '';
    };
  }, []);

  // Keep the screen awake while connected.
  useEffect(() => {
    if (!joined || !('wakeLock' in navigator)) return;
    type Lock = { release: () => Promise<void> };
    let lock: Lock | null = null;
    const wl = (navigator as unknown as { wakeLock: { request: (t: 'screen') => Promise<Lock> } }).wakeLock;
    const request = () => {
      wl.request('screen')
        .then((l) => (lock = l))
        .catch(() => {});
    };
    request();
    const onVisible = () => document.visibilityState === 'visible' && request();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      lock?.release().catch(() => {});
    };
  }, [joined]);

  // Join / stay in the room for the current session.
  useEffect(() => {
    if (!session) return;
    if (!isFirebaseConfigured()) {
      setNotice('Firebase is not configured on this site.');
      setSession(null);
      return;
    }
    let cancelled = false;
    let cleanup: (() => void) | null = null;
    const { code: c, name: n } = session;
    joinRoom(c, n)
      .then((myUid) => {
        if (cancelled) return;
        if (!myUid) {
          setNotice(`Room ${c} wasn't found. Check the code on the big screen.`);
          setSession(null);
          return;
        }
        setUid(myUid);
        setNotice(null);
        const stopPing = startPinging(c, setPing);
        const offState = listenRoomState(c, (state) => {
          if (!state) {
            setNotice(`The big screen closed room ${c}.`);
            setSession(null);
            return;
          }
          setRoom(state);
        });
        cleanup = () => {
          stopPing();
          offState();
        };
      })
      .catch((err: Error) => {
        if (cancelled) return;
        setNotice(`Couldn't connect: ${err.message}`);
        setSession(null);
      });
    return () => {
      cancelled = true;
      cleanup?.();
      leaveRoom(c);
      setUid(null);
      setRoom(null);
      setPing(null);
    };
  }, [session]);

  const battle = room?.mode === 'battle';
  const versus = battle || room?.mode === 'race'; // everyone has their own score
  const me = (versus && uid && room?.players?.[uid]) || null;
  const playerCount = Object.keys(room?.players ?? {}).length;

  // Track a per-phone best score, kept separately for each mode.
  useEffect(() => {
    const status = room?.status ?? null;
    if (status === 'over' && lastStatus.current !== 'over' && room) {
      const key = battle ? PHONE_BATTLE_BEST_KEY : versus ? PHONE_RACE_BEST_KEY : PHONE_BEST_KEY;
      const score = versus ? me?.score ?? 0 : room.score;
      const best = Number(localStorage.getItem(key) || 0);
      setNewBest(score > best);
      if (score > best) localStorage.setItem(key, String(score));
    }
    lastStatus.current = status;
  }, [room, battle, versus, me]);

  const join = (e: React.FormEvent) => {
    e.preventDefault();
    const c = normalizeCode(code);
    const n = cleanName(name);
    if (c.length !== 4 || !n) return;
    localStorage.setItem(NAME_KEY, n);
    window.history.replaceState(null, '', `/rgb/c/${c}`);
    setEditingCode(false);
    setNotice(null);
    setSession((s) => ({ code: c, name: n, attempt: (s?.attempt ?? 0) + 1 }));
  };

  const command = (cmd: 'start' | 'pause' | 'resume' | 'quit') =>
    session ? sendCommand(session.code, cmd, session.name) : Promise.resolve();

  // ✕ pauses the game for everyone while you decide.
  const openQuit = () => {
    setConfirmQuit(true);
    if (room?.status === 'playing') {
      pausedByMe.current = true;
      command('pause');
    }
  };

  const stay = () => {
    setConfirmQuit(false);
    if (pausedByMe.current) {
      pausedByMe.current = false;
      command('resume');
    }
  };

  const quit = async () => {
    setConfirmQuit(false);
    pausedByMe.current = false;
    await command('quit');
    if (session) setNotice(`You left room ${session.code}.`);
    setSession(null);
  };

  // ---------- Join form ----------
  if (!session || !uid) {
    const connecting = Boolean(session) && !joined;
    const codeOk = normalizeCode(code).length === 4;
    const nameOk = cleanName(name).length > 0;
    return (
      <Shell bg={PURPLE}>
        <div className="min-h-[100dvh] flex flex-col items-center justify-center gap-5 p-6 landscape:flex-row landscape:gap-10">
          <Logo />
          <form
            onSubmit={join}
            className="w-full max-w-xs bg-white rounded-2xl p-4 space-y-3 text-slate-900 shadow-[0_6px_0_rgba(0,0,0,0.25)]"
          >
            {editingCode ? (
              <input
                value={code}
                onChange={(e) => setCode(normalizeCode(e.target.value))}
                placeholder="Room code"
                aria-label="Room code"
                autoCapitalize="characters"
                autoComplete="off"
                className="w-full text-center text-2xl font-bold tracking-[0.3em] rounded-xl border-2 border-slate-300 py-3 outline-none focus:border-violet-600 placeholder:tracking-normal placeholder:text-slate-400 uppercase"
              />
            ) : (
              <div className="flex items-center justify-between rounded-xl bg-slate-100 px-3 py-2">
                <span className="text-sm text-slate-500">Room</span>
                <span className="font-mono font-bold text-lg tracking-[0.25em]">{code}</span>
                <button type="button" onClick={() => setEditingCode(true)} className="text-xs font-semibold text-violet-700">
                  Change
                </button>
              </div>
            )}
            <input
              value={name}
              onChange={(e) => setName(e.target.value.slice(0, MAX_NAME_LENGTH))}
              placeholder="Your name"
              aria-label="Display name"
              autoComplete="nickname"
              maxLength={MAX_NAME_LENGTH}
              className="w-full text-center text-xl font-bold rounded-xl border-2 border-slate-300 py-3 outline-none focus:border-violet-600 placeholder:text-slate-400"
            />
            <button
              type="submit"
              disabled={!codeOk || !nameOk || connecting}
              className="w-full py-3 rounded-xl bg-slate-900 text-white text-lg font-bold disabled:opacity-40 active:translate-y-0.5 transition"
            >
              {connecting ? 'Joining…' : 'Join'}
            </button>
            {notice && <p className="text-sm font-semibold text-center text-red-600">{notice}</p>}
          </form>
          <p className="text-xs text-white/60 landscape:hidden">Or scan the QR code on the big screen</p>
        </div>
      </Shell>
    );
  }

  const status = room?.status ?? 'ready';
  const playing = status === 'playing';
  const out = me?.lives === 0; // knocked out while the battle goes on
  const combo = versus ? me?.combo : room?.combo;

  return (
    <Shell bg={playing ? DEEP : PURPLE}>
      <div className="h-[100dvh] flex flex-col overflow-hidden">
        <TopBar
          onQuit={openQuit}
          ping={ping}
          center={
            playing ? (
              <div className="flex items-center gap-2">
                {(me || !versus) && <Lives lives={me?.lives ?? room?.lives ?? 3} />}
                <span className="rounded-full bg-white/20 px-3 py-0.5 font-bold text-lg tabular-nums">
                  {versus && !me ? 'Watching' : (me?.score ?? room?.score ?? 0).toLocaleString()}
                </span>
                {me && <ScorePop score={me.score} />}
                <span className="hidden landscape:inline text-sm text-white/80">
                  Lv {room?.level ?? 1}
                  {me && ` · ${ordinal(me.rank)} of ${playerCount}`}
                  {combo ? ` · x${combo}` : ''}
                </span>
              </div>
            ) : (
              <span className="rounded-full bg-white/20 px-3 py-0.5 text-sm font-semibold truncate">
                {session.name} · {session.code}
              </span>
            )
          }
        />

        {playing && (
          <div className="flex justify-between px-4 pb-1 text-sm text-white/80 landscape:hidden">
            <span>Level {room?.level ?? 1}</span>
            {me && (
              <span className="flex items-center gap-1.5 font-bold text-white">
                <span className="w-2.5 h-2.5 rounded-full" style={{ background: me.tint }} />
                {ordinal(me.rank)} of {playerCount}
              </span>
            )}
            <span>{combo ? `Combo x${combo}` : '\u00a0'}</span>
          </div>
        )}

        {playing && versus && (!me || out) ? (
          <Spectating out={out} players={Object.values(room?.players ?? {})} />
        ) : playing ? (
          <FirePad code={session.code} uid={uid} />
        ) : status === 'over' && room ? (
          <GameOver
            room={room}
            me={me}
            playerCount={playerCount}
            newBest={newBest}
            onAgain={() => command('start')}
            onQuit={openQuit}
          />
        ) : (
          <Lobby
            paused={status === 'paused'}
            note={
              room?.pausedBy && room.pausedBy !== session.name
                ? `${room.pausedBy} paused the game`
                : room?.pauseNote && room.pausedBy !== session.name
                  ? room.pauseNote
                  : null
            }
            name={session.name}
            onStart={() => command('start')}
          />
        )}
      </div>

      {confirmQuit && (
        <QuitDialog
          code={session.code}
          paused={pausedByMe.current}
          pausesForAll={Boolean(room?.pauseOnQuit)}
          inGame={status === 'playing' || status === 'paused'}
          onStay={stay}
          onLeave={quit}
        />
      )}
    </Shell>
  );
};

// ---------- Pieces ----------

const Shell: React.FC<{ bg: string; children: React.ReactNode }> = ({ bg, children }) => (
  <div
    className="relative min-h-[100dvh] text-white select-none font-['Fredoka'] transition-colors duration-300"
    style={{ background: bg, WebkitUserSelect: 'none', WebkitTouchCallout: 'none', WebkitTapHighlightColor: 'transparent' }}
    onContextMenu={(e) => e.preventDefault()}
  >
    {children}
  </div>
);

const Logo = () => (
  <div className="flex flex-col items-center gap-2">
    <div className="flex gap-2">
      {TILES.map((t) => (
        <span key={t.bit} className="w-4 h-4 rounded-full" style={{ background: t.face }} />
      ))}
    </div>
    <h1 className="text-3xl font-bold tracking-wide">RGB LED Strip</h1>
  </div>
);

const TopBar: React.FC<{ onQuit: () => void; ping: number | null; center: React.ReactNode }> = ({
  onQuit,
  ping,
  center,
}) => (
  <div className="flex items-center justify-between gap-2 px-3 pt-3 pb-2 landscape:pt-2 landscape:pb-1">
    <button
      onClick={onQuit}
      aria-label="Quit"
      className="shrink-0 w-9 h-9 rounded-full bg-white/20 flex items-center justify-center active:scale-90 transition"
    >
      <X className="w-5 h-5" />
    </button>
    {center}
    <span
      className="shrink-0 flex items-center gap-1.5 rounded-full bg-white/20 px-2.5 py-1 text-xs font-semibold tabular-nums"
      title="Round trip to the big screen"
    >
      <span className="w-2 h-2 rounded-full" style={{ background: pingColor(ping) }} />
      {ping === null ? '– ms' : `${ping} ms`}
    </span>
  </div>
);

const Lives: React.FC<{ lives: number }> = ({ lives }) => (
  <span className="flex gap-0.5">
    {[0, 1, 2].map((i) => (
      <Heart key={i} className={`w-4 h-4 ${i < lives ? 'fill-white text-white' : 'text-white/30'}`} />
    ))}
  </span>
);

const BigButton: React.FC<{ onPress: () => void; children: React.ReactNode; tone?: 'white' | 'ghost' }> = ({
  onPress,
  children,
  tone = 'white',
}) => (
  <button
    onClick={() => {
      onPress();
      navigator.vibrate?.(25);
    }}
    className={`w-full max-w-xs py-3.5 rounded-2xl text-lg font-bold flex items-center justify-center gap-2 transition active:translate-y-1 ${
      tone === 'white'
        ? 'bg-white text-[#46178F] border-b-[6px] border-violet-300 active:border-b-2'
        : 'bg-white/15 text-white'
    }`}
  >
    {children}
  </button>
);

const Lobby: React.FC<{ paused: boolean; note: string | null; name: string; onStart: () => void }> = ({
  paused,
  note,
  name,
  onStart,
}) => (
  <div className="flex-1 flex flex-col items-center justify-center gap-6 p-6 landscape:flex-row landscape:justify-around landscape:gap-4 landscape:py-2">
    <div className="flex flex-col items-center gap-3 text-center landscape:flex-row landscape:text-left">
      <div
        className={`shrink-0 w-20 h-20 landscape:w-14 landscape:h-14 rounded-full flex items-center justify-center ${
          paused ? 'bg-amber-500' : 'bg-[#26890C]'
        }`}
      >
        {paused ? (
          <Pause className="w-10 h-10 landscape:w-7 landscape:h-7" />
        ) : (
          <Check className="w-10 h-10 landscape:w-7 landscape:h-7" strokeWidth={3} />
        )}
      </div>
      <div>
        <p className="text-2xl font-bold">{paused ? 'Game paused' : `You're in, ${name}`}</p>
        <p className="text-white/80">
          {paused
            ? note ?? 'Resume when you are ready'
            : 'Look at the big screen'}
        </p>
      </div>
    </div>
    <BigButton onPress={onStart}>
      <Play className="w-5 h-5 fill-current" /> {paused ? 'Resume' : 'Start game'}
    </BigButton>
  </div>
);

function ordinal(n: number): string {
  const suffix = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th';
  return `${n}${suffix}`;
}

/** Briefly shows how much the player's score just changed. */
const ScorePop: React.FC<{ score: number }> = ({ score }) => {
  const prev = useRef(score);
  const [pop, setPop] = useState<{ diff: number; id: number } | null>(null);
  useEffect(() => {
    const diff = score - prev.current;
    prev.current = score;
    if (!diff) return;
    setPop((p) => ({ diff, id: (p?.id ?? 0) + 1 }));
    const timer = setTimeout(() => setPop(null), 700);
    return () => clearTimeout(timer);
  }, [score]);
  // Fixed width so the bar doesn't shift when a pop appears.
  return (
    <span className="w-11 text-sm font-bold tabular-nums" aria-hidden>
      {pop && (
        <span key={pop.id} className={pop.diff > 0 ? 'text-yellow-300' : 'text-red-300'}>
          {pop.diff > 0 ? `+${pop.diff}` : pop.diff}
        </span>
      )}
    </span>
  );
};

/** Shown to anyone who joins midway, or is knocked out of a battle. */
const Spectating: React.FC<{ out: boolean; players: PlayerStanding[] }> = ({ out, players }) => (
  <div className="flex-1 min-h-0 flex flex-col items-center justify-center gap-5 p-6 landscape:flex-row landscape:gap-10 landscape:py-2">
    <div className="text-center">
      <p className="text-2xl font-bold">{out ? "You're out" : "You're in the next game"}</p>
      <p className="text-white/80">{out ? 'Watch the big screen to see who wins' : 'This one has already started'}</p>
    </div>
    <ol className="w-full max-w-xs space-y-1.5 overflow-y-auto">
      {[...players]
        .sort((a, b) => a.rank - b.rank)
        .map((p, i) => (
          <li key={i} className="flex items-center gap-2 rounded-xl bg-white/15 px-3 py-2">
            <span className="font-bold tabular-nums">{p.rank}</span>
            <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: p.tint }} />
            <span className="truncate">{p.name}</span>
            <span className="ml-auto font-bold tabular-nums">{p.score.toLocaleString()}</span>
          </li>
        ))}
    </ol>
  </div>
);

const GameOver: React.FC<{
  room: RoomState;
  me: PlayerStanding | null; // this phone's result, in a race or battle it took part in
  playerCount: number;
  newBest: boolean;
  onAgain: () => void;
  onQuit: () => void;
}> = ({
  room,
  me,
  playerCount,
  newBest,
  onAgain,
  onQuit,
}) => (
  <div className="flex-1 flex flex-col items-center justify-center gap-6 p-6 landscape:flex-row landscape:justify-around landscape:py-2">
    <div className="flex flex-col items-center gap-2 text-center">
      <p className={me ? 'text-3xl font-bold' : 'text-white/80 text-lg'}>
        {!me
          ? 'Game over'
          : me.rank === 1 && (me.score > 0 || me.lives !== undefined) && playerCount > 1
            ? 'You win!'
            : `${ordinal(me.rank)} of ${playerCount}`}
      </p>
      {(me || room.mode === 'coop') && (
        <p className="text-6xl landscape:text-5xl font-bold tabular-nums">{(me ?? room).score.toLocaleString()}</p>
      )}
      {newBest && <span className="rounded-full bg-yellow-400 text-yellow-950 px-3 py-0.5 text-sm font-bold">New best</span>}
      <div className="flex gap-3 mt-2">
        <div className="rounded-xl bg-white/15 px-4 py-2">
          <p className="text-xl font-bold tabular-nums">{(me ?? room).kills ?? 0}</p>
          <p className="text-xs text-white/75">lights</p>
        </div>
        <div className="rounded-xl bg-white/15 px-4 py-2">
          <p className="text-xl font-bold tabular-nums">x{(me ?? room).bestCombo ?? 0}</p>
          <p className="text-xs text-white/75">best combo</p>
        </div>
      </div>
    </div>
    <div className="w-full max-w-xs flex flex-col items-center gap-3">
      <BigButton onPress={onAgain}>
        <RotateCw className="w-5 h-5" /> Play again
      </BigButton>
      <BigButton onPress={onQuit} tone="ghost">
        Quit
      </BigButton>
    </div>
  </div>
);

const FirePad: React.FC<{ code: string; uid: string }> = ({ code, uid }) => {
  const [pressed, setPressed] = useState(0);
  const chord = useMemo(() => createChordBuffer(CHORD_WINDOW_MS, (mask) => sendShot(code, uid, mask)), [code, uid]);
  useEffect(() => () => chord.dispose(), [chord]);

  return (
    <div className="flex-1 flex flex-col min-h-0" style={{ touchAction: 'none' }}>
      <div className="flex-1 min-h-0 grid grid-rows-3 landscape:grid-rows-1 landscape:grid-cols-3 gap-3 landscape:gap-2.5 p-3 pt-1 landscape:pb-3">
        {TILES.map(({ bit, label, Icon, face, edge, glow }) => {
          const down = (pressed & bit) !== 0;
          const release = () => setPressed((p) => p & ~bit);
          return (
            <button
              key={bit}
              aria-label={`Fire ${label.toLowerCase()}`}
              onPointerDown={(e) => {
                e.preventDefault();
                (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
                chord.press(bit);
                setPressed((p) => p | bit);
                navigator.vibrate?.(12);
              }}
              onPointerUp={release}
              onPointerCancel={release}
              className="rounded-3xl flex flex-col items-center justify-center gap-1 text-white"
              style={{
                background: face,
                borderBottom: `${down ? 3 : 9}px solid ${edge}`,
                transform: down ? 'translateY(6px)' : 'none',
                boxShadow: down ? `0 0 36px 4px ${glow}` : 'none',
                transition: 'transform 60ms, border-bottom-width 60ms, box-shadow 120ms',
                touchAction: 'none',
              }}
            >
              <Icon className="w-12 h-12 landscape:w-10 landscape:h-10 fill-white/90" strokeWidth={2.5} />
              <span className="text-xl font-bold tracking-[0.15em]">{label}</span>
            </button>
          );
        })}
      </div>
      <p className="text-center text-xs text-white/55 pb-2 landscape:hidden">Hold two to mix colours</p>
    </div>
  );
};

const QuitDialog: React.FC<{
  code: string;
  paused: boolean;
  pausesForAll: boolean;
  inGame: boolean;
  onStay: () => void;
  onLeave: () => void;
}> = ({ code, paused, pausesForAll, inGame, onStay, onLeave }) => (
  <div
    className="absolute inset-0 z-20 bg-black/55 flex items-end landscape:items-center justify-center"
    onPointerDown={(e) => e.target === e.currentTarget && onStay()}
  >
    <div className="w-full landscape:w-80 bg-white text-slate-900 rounded-t-3xl landscape:rounded-3xl p-5 space-y-3">
      <p className="text-xl font-bold">Leave the game?</p>
      <p className="text-sm text-slate-600">
        {paused && 'The game is paused for everyone while you decide. '}
        {inGame
          ? pausesForAll
            ? 'If you leave, the game stays paused for the others until someone resumes.'
            : 'If you leave, the game carries on for the others.'
          : `Your phone disconnects from room ${code}.`}
      </p>
      <div className="flex flex-col landscape:flex-row-reverse gap-2 pt-1">
        <button
          onClick={onLeave}
          className="flex-1 py-3 rounded-2xl bg-[#E21B3C] text-white font-bold border-b-4 border-[#9b1028] active:translate-y-0.5"
        >
          Leave
        </button>
        <button onClick={onStay} className="flex-1 py-3 rounded-2xl bg-slate-100 font-bold">
          {paused ? 'Stay and resume' : 'Stay'}
        </button>
      </div>
    </div>
  </div>
);

export default RgbController;
