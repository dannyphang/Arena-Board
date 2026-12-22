import React from 'react';
import { Trophy } from 'lucide-react';
import type { Standing } from '../../games/rgb-led-strip/engine';

const PODIUM_HEIGHT: Record<number, string> = { 1: 'h-28', 2: 'h-20', 3: 'h-14' };

/** Live standings during a race. */
export const Leaderboard: React.FC<{ players: Standing[]; isConnected: (id: string) => boolean }> = ({
  players,
  isConnected,
}) => (
  <ol aria-label="Leaderboard" className="grid gap-3 grid-cols-[repeat(auto-fit,minmax(170px,1fr))]">
    {players.map((p) => (
      <li
        key={p.id}
        className={`rounded-2xl border-2 bg-slate-900/70 px-4 py-3 ${isConnected(p.id) ? '' : 'opacity-45'}`}
        style={{ borderColor: p.rank === 1 && p.score > 0 ? p.tint : '#1e293b' }}
      >
        <p className="flex items-center gap-2 text-sm">
          <span className="font-black text-slate-400 tabular-nums">{p.rank}</span>
          <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: p.tint }} />
          <span className="font-semibold truncate">{p.name}</span>
          {!isConnected(p.id) && <span className="ml-auto text-xs text-slate-400">left</span>}
        </p>
        <p className="flex items-baseline justify-between mt-1">
          <span className="text-2xl font-black tabular-nums">{p.score.toLocaleString()}</span>
          <span className="text-xs text-slate-400 tabular-nums">{p.combo > 1 ? `combo x${p.combo}` : ''}</span>
        </p>
      </li>
    ))}
  </ol>
);

/** Final standings: top three on steps, everyone else listed below. */
export const Podium: React.FC<{ players: Standing[] }> = ({ players }) => {
  const top = players.slice(0, 3);
  // Classic podium order: 2nd, 1st, 3rd.
  const steps = [top[1], top[0], top[2]].filter(Boolean);
  return (
    <section aria-label="Final standings" className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
      <div className="flex items-end justify-center gap-3">
        {steps.map((p) => (
          <div key={p.id} className="w-36 text-center">
            {p.rank === 1 && <Trophy className="w-6 h-6 mx-auto mb-1 text-amber-400" />}
            <p className="font-bold truncate">{p.name}</p>
            <p className="text-sm text-slate-300 tabular-nums">{p.score.toLocaleString()}</p>
            <div
              className={`mt-2 rounded-t-xl flex items-center justify-center text-3xl font-black text-slate-950 ${PODIUM_HEIGHT[p.rank]}`}
              style={{ background: p.tint }}
            >
              {p.rank}
            </div>
            <p className="text-xs text-slate-400 mt-1.5">
              {p.kills} lights · best x{p.bestCombo}
            </p>
          </div>
        ))}
      </div>
      {players.length > 3 && (
        <ol className="max-w-md mx-auto space-y-1">
          {players.slice(3).map((p) => (
            <li key={p.id} className="flex items-center gap-2 text-sm rounded-lg bg-slate-950/60 px-3 py-1.5">
              <span className="font-black text-slate-400 tabular-nums">{p.rank}</span>
              <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: p.tint }} />
              <span className="font-semibold truncate">{p.name}</span>
              <span className="ml-auto tabular-nums">{p.score.toLocaleString()}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
};

/** "Mei wins!", or a tie between everyone in first place. */
export function winnerText(players: Standing[]): string {
  const winners = players.filter((p) => p.rank === 1);
  const battle = winners[0]?.lives !== undefined;
  if (battle && players.length === 1) return 'Game over';
  if (!winners.length || (!battle && winners[0].score === 0)) return 'Nobody scored';
  if (winners.length === 1) return `${winners[0].name} wins!`;
  return `Tie: ${winners.map((p) => p.name).join(' & ')}`;
}
