import type { ReactNode } from "react";

// One bar split into separate pieces by share, with a small gap between them, as the Timeframe bars split at 0.
// A piece with nothing in it is left out (the others fill the bar); a tiny one stays a round dot.
export default function PieceBar({ pieces, heightClass, className = '' }: {
  pieces: { key: string; share: number; color: string; label?: ReactNode }[];
  heightClass: string;
  className?: string;
}) {
  const shown = pieces.filter(x => x.share > 0);
  return (
    <div className={`w-full ${heightClass} flex gap-1 ${className}`}>
      {shown.length === 0 && <div className="h-full w-full rounded-full bg-surface-2" />}
      {shown.map(x => (
        <div key={x.key} className={`h-full rounded-full flex items-center justify-center ${x.color} transition-all duration-500`}
          style={{ flexGrow: x.share, flexBasis: 0, minWidth: 'var(--piece-min)' }}>
          {x.label}
        </div>
      ))}
    </div>
  );
}

// The longest run of losses against the longest run of wins, in trades: Loss on the left, Win on the right,
// each piece as long as its share of the two. Used by Performance's Streaks and the Dashboard's Reward to Risk.
export function StreakBar({ maxLoss, maxWin }: { maxLoss: number; maxWin: number }) {
  const total = maxLoss + maxWin || 1;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex justify-between text-label font-bold text-ink-muted">
        <span>Loss Streaks</span>
        <span>Win Streaks</span>
      </div>
      <PieceBar heightClass="h-6 [--piece-min:1.5rem]" className="my-0.5 text-caption font-bold text-white" pieces={[
        { key: 'loss', share: (maxLoss / total) * 100, color: 'bg-loss', label: maxLoss },
        { key: 'win', share: (maxWin / total) * 100, color: 'bg-accent', label: maxWin },
      ]} />
    </div>
  );
}
