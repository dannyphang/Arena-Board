import React from 'react';
import { Heart } from 'lucide-react';
import { START_LIVES, type Standing } from '../../games/rgb-led-strip/engine';

/**
 * One strip per player, side by side (up to 8 in a row). Each canvas is handed to
 * registerCanvas, and the game loop draws on it.
 */
export const BattleBoards: React.FC<{
  players: Standing[]; // in seat order, so strips never swap places
  tall: boolean;
  isConnected: (id: string) => boolean;
  registerCanvas: (id: string, canvas: HTMLCanvasElement | null) => void;
}> = ({ players, tall, isConnected, registerCanvas }) => (
  <div
    className="grid gap-2 justify-center"
    style={{ gridTemplateColumns: `repeat(${Math.min(8, Math.max(1, players.length))}, minmax(0, 260px))` }}
  >
    {players.map((p) => (
      <section
        key={p.id}
        aria-label={`${p.name}'s strip`}
        className="min-w-0 rounded-2xl border-2 bg-slate-950/70 p-2"
        style={{ borderColor: p.rank === 1 && p.lives ? p.tint : '#1e293b' }}
      >
        <p className="font-bold truncate text-center" style={{ color: p.tint }}>
          {p.name}
        </p>
        <p className="text-center text-lg font-black tabular-nums leading-tight">{p.score.toLocaleString()}</p>
        <canvas
          ref={(el) => registerCanvas(p.id, el)}
          className="block w-full"
          style={{ height: tall ? 'max(360px, calc(100vh - 300px))' : 380 }}
        />
        <div className="flex flex-wrap items-center justify-between gap-x-2 min-h-5 text-xs text-slate-300">
          <span className="flex gap-0.5" role="img" aria-label={`${p.lives ?? 0} lives`}>
            {Array.from({ length: START_LIVES }, (_, i) => (
              <Heart
                key={i}
                className={`w-3.5 h-3.5 ${i < (p.lives ?? 0) ? 'text-red-500 fill-red-500' : 'text-slate-700'}`}
              />
            ))}
          </span>
          <span className="tabular-nums">{!isConnected(p.id) ? 'left' : p.combo > 1 ? `x${p.combo}` : ''}</span>
        </div>
      </section>
    ))}
  </div>
);
