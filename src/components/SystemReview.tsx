"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useJournalStore } from "@/store/useJournalStore";
import { useDailyTargets } from "./useDailyTargets";
import { useTradingDay } from "./useTradingDay";
import { formatNumber } from "@/lib/utils";
import { reviewBlocks, inReviewOrder, nextPhase, systemReview, systemScore, type ScorePart } from "@/lib/systemReview";
import { cardClass, CardTitle } from "@/components/Card";
import { Select } from "@/components/Field";

// English, as the rest of the box: "2 Nov 2026".
const dateOf = (time: string) =>
  new Date(time.replace(" ", "T")).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

const SCORE_NAMES: Record<ScorePart["key"], string> = {
  expectancy: "Expectancy",
  profitFactor: "Profit factor",
  consistency: "Consistency",
  biggestWin: "Biggest win",
  discipline: "On plan",
};

// The radar: five spokes, one per scored part, Expectancy at the top and clockwise in systemScore's order.
// Each point sits at the part's share of its full points, so a full pentagon is 10/10.
const CX = 170, CY = 150, RADIUS = 110;
const spoke = (i: number, share: number) => {
  const angle = (-90 + i * 72) * Math.PI / 180;
  return [CX + RADIUS * share * Math.cos(angle), CY + RADIUS * share * Math.sin(angle)] as const;
};
const ring = (shares: number[]) => shares.map((v, i) => spoke(i, v).map(n => n.toFixed(1)).join(",")).join(" ");
// Where each name sits, just outside its spoke's tip.
const LABEL_AT: [number, number][] = [[170, 16], [298, 102], [252, 258], [88, 258], [42, 102]];

function ScoreRadar({ parts, earlier }: { parts: ScorePart[]; earlier: { parts: ScorePart[] } | null }) {
  const shares = parts.map(p => Math.min(1, Math.max(0, p.value)));
  // The radar stretches with the card, and its text would stretch with it; the text size is set against the
  // radar's width on screen instead, so the names stay 11px on any screen.
  const svgRef = useRef<SVGSVGElement>(null);
  const [labelSize, setLabelSize] = useState(11);
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const fit = () => { if (svg.clientWidth) setLabelSize(11 * 340 / svg.clientWidth); };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(svg);
    return () => observer.disconnect();
  }, []);
  return (
    <svg ref={svgRef} viewBox="0 0 340 285" className="w-full max-w-[440px]" role="img" aria-label={parts.map(p => `${SCORE_NAMES[p.key]} ${formatNumber(p.points)} of ${formatNumber(p.weight)}`).join(", ")}>
      {/* Only the full-score outline, white inside: no inner rings, no spokes. */}
      <polygon points={ring([1, 1, 1, 1, 1])} className="stroke-line fill-card" />
      <polygon points={ring(shares)} className="fill-accent-soft" />
      {/* The report compared against, as a faded dashed outline, so a side that grew or shrank shows at a glance. */}
      {earlier && (
        <polygon points={ring(earlier.parts.map(p => Math.min(1, Math.max(0, p.value))))} className="fill-none stroke-ink-disabled" strokeWidth={1.5} strokeDasharray="4 3" strokeLinejoin="round" />
      )}
      {/* Its points as the chosen report's circles, in light grey; drawn first so an orange one on the same spot covers it. */}
      {earlier?.parts.map((p, i) => {
        const [x, y] = spoke(i, Math.min(1, Math.max(0, p.value)));
        return <circle key={p.key} cx={x} cy={y} r={5} className="fill-card stroke-ink-disabled" strokeWidth={2.5} />;
      })}
      <polygon points={ring(shares)} className="fill-none stroke-accent" strokeWidth={2} strokeLinejoin="round" />
      {shares.map((v, i) => {
        const [x, y] = spoke(i, v);
        return <circle key={i} cx={x} cy={y} r={5} className="fill-card stroke-accent" strokeWidth={2.5} />;
      })}
      {parts.map((p, i) => (
        <text key={p.key} x={LABEL_AT[i][0]} y={LABEL_AT[i][1]} textAnchor="middle" fontSize={labelSize}>
          <tspan className="fill-ink-muted font-semibold">{SCORE_NAMES[p.key]}</tspan>
          <tspan x={LABEL_AT[i][0]} dy="1.2em" className="fill-ink-faint tabular-nums">{formatNumber(p.points)} / {formatNumber(p.weight)}</tspan>
        </text>
      ))}
    </svg>
  );
}

// The last box of the Performance page: a report on each block of trades (100 each to 1,000, then wider, see
// reviewBlocks; the one still filling too, from its first trade), or on all trades so far,
// over every trade (the Results filters do not apply). It opens on the block still filling.
export default function SystemReview() {
  const { trades } = useJournalStore();
  const { days } = useDailyTargets();
  const { startHour } = useTradingDay();
  const ordered = useMemo(() => inReviewOrder(trades), [trades]);
  const count = ordered.length;
  const next = nextPhase(count);

  // The blocks to choose from, each named by the trade it ends at when full (`end`): the full ones, then the
  // one still filling (201–257 of 201–300, or 1–25 of 1–100 on a new journal), which keeps its place and
  // becomes full at 300.
  const blocks = reviewBlocks(count).map(b => ({ ...b, to: Math.min(b.end, count) }));
  const latest = blocks.filter(b => b.end <= count).at(-1)?.end;
  // A block (by its `end`) or "all", every trade so far. The newest block, the one filling if any, until one is chosen.
  const [picked, setPicked] = useState<number | "all" | null>(null);
  const block = picked === "all" ? null : blocks.find(b => b.end === picked) ?? blocks[blocks.length - 1] ?? null;
  const phase = picked === "all" && count > 0 ? "all" : block?.end;
  // The report covers trades from+1 to `to`; to is 0 with nothing to show.
  const to = phase === "all" ? count : block?.to ?? 0;
  const from = phase === "all" ? 0 : block?.from ?? 0;
  const report = useMemo(() => (to ? systemReview(ordered, to, days, startHour, from) : null), [ordered, from, to, days, startHour]);
  const score = report ? systemScore(report) : null;
  // A second report is drawn faded beneath the chosen one to compare against: a block is set against the block
  // before it (1–100 has none), and All against the latest block.
  const otherTo = !phase ? 0 : phase === "all" ? latest : from;
  const otherFrom = blocks.find(b => b.end === otherTo)?.from;
  const earlier = useMemo(() => {
    const rep = otherTo && otherFrom !== undefined ? systemReview(ordered, otherTo, days, startHour, otherFrom) : null;
    return rep ? { from: rep.from, to: rep.trades, parts: systemScore(rep).parts } : null;
  }, [ordered, otherTo, otherFrom, days, startHour]);

  return (
    <div className={cardClass()}>
      <div className="flex items-center justify-between gap-3">
        <CardTitle className="whitespace-nowrap">System Review</CardTitle>
        <span className="flex items-center gap-2">
          <span className="text-small font-bold text-ink-faint tabular-nums whitespace-nowrap" title={`Next report at ${next.toLocaleString("en-US")} trades`}>
            <span className="text-ink">{count.toLocaleString("en-US")}</span> / {next.toLocaleString("en-US")} trades
          </span>
        </span>
      </div>

      {report && score && (
        <>
          {/* Which report: the phases reached so far, then All. */}
          <div className="mt-4">
            <Select
              size="sm"
              aria-label="Report"
              value={String(phase)}
              onChange={e => setPicked(e.target.value === "all" ? "all" : Number(e.target.value))}
              className="tabular-nums"
            >
              {blocks.map(b => (
                <option key={b.end} value={b.end}>Trades {(b.from + 1).toLocaleString("en-US")}–{b.to.toLocaleString("en-US")}</option>
              ))}
              <option value="all">All (1–{count.toLocaleString("en-US")})</option>
            </Select>
          </div>

          {/* The score's five parts as a radar, the total beside it (below it on a phone). */}
          <div className="mt-4 flex flex-col md:flex-row items-center justify-center gap-4 md:gap-10">
            <ScoreRadar parts={score.parts} earlier={earlier} />
            <div className="text-center md:text-left">
              <p className="text-caption font-bold text-ink uppercase tracking-widest">System Score</p>
              <p className="text-display font-black tabular-nums text-accent">
                {formatNumber(score.total)}<span className="text-body font-bold text-ink-faint"> / 10</span>
              </p>
              <p className="mt-2 text-caption font-semibold text-ink-faint">
                {phase === "all" ? "All" : "Trades"} {report.from}–{report.trades} · {dateOf(report.firstTime)} – {dateOf(report.lastTime)}
              </p>
              {earlier && (
                <p className="mt-1 text-caption font-semibold text-ink-faint flex items-center gap-1.5 justify-center md:justify-start">
                  <svg width="18" height="6" aria-hidden><line x1="0" y1="3" x2="18" y2="3" className="stroke-ink-disabled" strokeWidth={1.5} strokeDasharray="4 3" /></svg>
                  Trades {earlier.from}–{earlier.to}
                </p>
              )}
              {/* The chosen report's own line, solid orange as on the radar. */}
              <p className="mt-1 text-caption font-semibold text-ink-faint flex items-center gap-1.5 justify-center md:justify-start">
                <svg width="18" height="6" aria-hidden><line x1="0" y1="3" x2="18" y2="3" className="stroke-accent" strokeWidth={2} /></svg>
                {phase === "all" ? "All" : "Trades"} {report.from}–{report.trades}
              </p>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
