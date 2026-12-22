import React from 'react';
import { Activity } from 'lucide-react';

export const PING_WINDOW_MS = 60_000;

/** Player colours: kept clear of the game's red/green/blue so lines never look like lights. */
export const PLAYER_COLORS = ['#f59e0b', '#22d3ee', '#f472b6', '#a3e635', '#c084fc', '#fb923c', '#2dd4bf', '#fde047'];

export interface PingPoint {
  t: number;
  ms: number;
}

export interface PingSeries {
  uid: string;
  name: string;
  color: string;
  points: PingPoint[];
}

const W = 600;
const H = 190;
const PAD_L = 44;
const PAD_R = 10;
const PAD_T = 8;
const PAD_B = 22;
const GOOD = 150;
const OK = 300;

function niceMax(maxMs: number): number {
  if (maxMs <= OK + 50) return 400;
  return Math.ceil((maxMs * 1.15) / 100) * 100;
}

function tone(ms: number) {
  if (ms < GOOD) return 'text-emerald-400';
  if (ms < OK) return 'text-yellow-300';
  return 'text-red-400';
}

export const PingGraph: React.FC<{ series: PingSeries[]; now: number }> = ({ series, now }) => {
  const allMs = series.flatMap((s) => s.points.map((p) => p.ms));
  const yMax = niceMax(allMs.length ? Math.max(...allMs) : 0);
  const plotW = W - PAD_L - PAD_R;
  const plotH = H - PAD_T - PAD_B;
  const x = (t: number) => PAD_L + plotW * (1 - (now - t) / PING_WINDOW_MS);
  const y = (ms: number) => PAD_T + plotH * (1 - Math.min(ms, yMax) / yMax);
  const ticks = [0, GOOD, OK, ...(yMax > 500 ? [Math.round(yMax / 2 / 100) * 100] : []), yMax]
    .filter((v, i, a) => a.indexOf(v) === i)
    .sort((a, b) => a - b);

  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 space-y-3">
      <div className="flex items-center justify-between">
        <p className="font-bold flex items-center gap-2">
          <Activity className="w-4 h-4 text-amber-400" /> Ping · last 60 s
        </p>
        <span className="text-xs text-slate-500">Round trip phone → screen → phone, every 2 s</span>
      </div>

      {series.length === 0 ? (
        <div className="h-40 flex items-center justify-center text-sm text-slate-500 rounded-xl border border-dashed border-slate-800">
          Ping lines appear here when phones connect
        </div>
      ) : (
        <>
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="Ping over the last 60 seconds for each player">
            {/* Quality bands */}
            <rect x={PAD_L} y={y(yMax)} width={plotW} height={y(OK) - y(yMax)} fill="#ef4444" opacity={0.07} />
            <rect x={PAD_L} y={y(OK)} width={plotW} height={y(GOOD) - y(OK)} fill="#facc15" opacity={0.07} />
            <rect x={PAD_L} y={y(GOOD)} width={plotW} height={y(0) - y(GOOD)} fill="#4ade80" opacity={0.07} />
            {ticks.map((v) => (
              <g key={v}>
                <line x1={PAD_L} x2={W - PAD_R} y1={y(v)} y2={y(v)} stroke="#1e293b" />
                <text x={PAD_L - 6} y={y(v) + 3} textAnchor="end" fontSize={10} fill="#64748b">
                  {v}
                </text>
              </g>
            ))}
            <text x={PAD_L - 6} y={PAD_T - 0} textAnchor="end" fontSize={9} fill="#475569">
              ms
            </text>
            {[-60, -45, -30, -15, 0].map((sec) => (
              <text
                key={sec}
                x={x(now + sec * 1000)}
                y={H - 6}
                textAnchor={sec === -60 ? 'start' : sec === 0 ? 'end' : 'middle'}
                fontSize={10}
                fill="#64748b"
              >
                {sec === 0 ? 'now' : `${sec}s`}
              </text>
            ))}
            {series.map((s) => {
              const pts = s.points.filter((p) => now - p.t <= PING_WINDOW_MS);
              if (!pts.length) return null;
              const last = pts[pts.length - 1];
              return (
                <g key={s.uid}>
                  {pts.length > 1 && (
                    <polyline
                      fill="none"
                      stroke={s.color}
                      strokeWidth={2.2}
                      strokeLinejoin="round"
                      strokeLinecap="round"
                      points={pts.map((p) => `${x(p.t).toFixed(1)},${y(p.ms).toFixed(1)}`).join(' ')}
                    />
                  )}
                  <circle cx={x(last.t)} cy={y(last.ms)} r={3.5} fill={s.color} />
                </g>
              );
            })}
          </svg>

          <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-2">
            {series.map((s) => {
              const ms = s.points.map((p) => p.ms);
              const nowMs = ms.length ? ms[ms.length - 1] : null;
              const avg = ms.length ? Math.round(ms.reduce((a, b) => a + b, 0) / ms.length) : null;
              const max = ms.length ? Math.max(...ms) : null;
              return (
                <div
                  key={s.uid}
                  className="flex items-center gap-2 rounded-xl bg-slate-950/60 border border-slate-800 px-3 py-2 text-xs"
                >
                  <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: s.color }} />
                  <span className="font-semibold text-slate-100 truncate flex-1">{s.name}</span>
                  {nowMs === null ? (
                    <span className="text-slate-500">waiting…</span>
                  ) : (
                    <span className="font-mono text-slate-400 whitespace-nowrap">
                      <b className={tone(nowMs)}>{nowMs}</b> · avg {avg} · max {max}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
};
