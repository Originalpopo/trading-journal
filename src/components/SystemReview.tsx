"use client";

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useJournalStore } from "@/store/useJournalStore";
import { useDailyTargets } from "./useDailyTargets";
import { useTradingDay } from "./useTradingDay";
import { formatNumber } from "@/lib/utils";
import { reviewBlocks, inReviewOrder, nextPhase, systemReview, systemScore, type ScorePart, type SystemReport } from "@/lib/systemReview";
import { cardClass, CardTitle } from "@/components/Card";
import { Select } from "@/components/Field";

// English, as the rest of the box: "2 Nov 2026".
const dateOf = (time: string) =>
  new Date(time.replace(" ", "T")).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

const SCORE_NAMES: Record<ScorePart["key"], string> = {
  expectancy: "Expectancy",
  avgLoss: "Avg loss",
  maxDrawdown: "Max DD",
  consistency: "Consistency",
  discipline: "On plan",
};

// The radar: one spoke per scored part (seven), Expectancy at the top and clockwise in systemScore's order.
// Each point sits at the part's share of its full points, so a full outline is 10/10.
const CX = 170, CY = 150, RADIUS = 110;
const angleOf = (i: number, n: number) => (-90 + i * 360 / n) * Math.PI / 180;
const spoke = (i: number, n: number, share: number) =>
  [CX + RADIUS * share * Math.cos(angleOf(i, n)), CY + RADIUS * share * Math.sin(angleOf(i, n))] as const;
const ring = (shares: number[]) => shares.map((v, i) => spoke(i, shares.length, v).map(n => n.toFixed(1)).join(",")).join(" ");
// The drawing's width in its own units: the radar's 340, with room for the side labels.
const VIEW_W = 460;

// What each part measures and how its points are given, shown on pointing at its label (Thai, as the verdicts).
const SCORE_HINTS: Record<ScorePart["key"], string> = {
  expectancy: "กำไรเฉลี่ยต่อเทรด เป็น R\n0 R หรือต่ำกว่า ได้ 0 · 0.5 R ขึ้นไป ได้เต็ม 3.5",
  avgLoss: "ขาดทุนเฉลี่ยของไม้ที่แพ้ เป็น R: คุม SL ไว้ที่ 1 R ได้แค่ไหน\n−1 R หรือน้อยกว่า ได้เต็ม 1.5 · −1.5 R หรือมากกว่า ได้ 0 · ไม่มีไม้แพ้ ได้เต็ม",
  maxDrawdown: "ทุนลดลงจากจุดสูงสุดลึกที่สุดกี่ R ในช่วงนี้\nคะแนนคิดจาก R รวม ÷ DD นี้: 3 เท่าขึ้นไป ได้เต็ม 1.5 · R รวมไม่กำไร ได้ 0",
  consistency: "R เฉลี่ยต่อเทรด ครึ่งแรก / ครึ่งหลังของช่วงนี้\nแต่ละครึ่ง: 0 R หรือต่ำกว่า ได้ 0 · 0.5 R ขึ้นไป ได้เต็ม · สองครึ่งเฉลี่ยกัน เต็ม 2",
  discipline: "สัดส่วนเทรดที่ทำตามแผน (On Plan)\n100% ได้เต็ม 1.5",
};

// The real figure behind each part, under its name, so a part that has reached full points still tells how far
// past the mark it is.
function realValue(key: ScorePart["key"], rep: SystemReport): string {
  switch (key) {
    case "expectancy": return `${formatNumber(rep.expectancyR)} R`;
    case "avgLoss": return rep.losses ? `${formatNumber(rep.avgLossR)} R` : "No losses";
    case "maxDrawdown": return `${formatNumber(rep.maxDrawdownR)} R`;
    // R per trade in the first half / the second half.
    case "consistency": return `${formatNumber(rep.firstHalfR)} / ${formatNumber(rep.secondHalfR)} R`;
    case "discipline": {
      const all = rep.onPlan.count + rep.offPlan.count;
      return `${formatNumber(all ? rep.onPlan.count / all * 100 : 0)}%`;
    }
  }
}

type View = { x: number; y: number; w: number; h: number };
type Placed = { x: number; y: number; anchor: "start" | "middle" | "end" }[];

// Where each label sits just outside its spoke's tip, and the box the radar and its labels fill, in the drawing's
// units. `s` is one screen pixel in those units (the labels stay 11px on screen), `widths` each label's width on
// screen, px. A label over a tip stands on it (its last line just above), one under a tip hangs from it, one
// beside a tip is centred on it; one to the right grows rightward, one to the left leftward, so none meet.
function placeLabels(n: number, s: number, lines: number, widths: number[]): { at: Placed; top: number; bottom: number; left: number; right: number } {
  const fs = 11 * s, lh = fs * 1.25, gap = 7 * s;
  let top = CY - RADIUS, bottom = CY, left = CX, right = CX;
  const at: Placed = [];
  for (let i = 0; i < n; i++) {
    const c = Math.cos(angleOf(i, n)), sn = Math.sin(angleOf(i, n));
    const [tx, ty] = spoke(i, n, 1);
    bottom = Math.max(bottom, ty);
    left = Math.min(left, tx);
    right = Math.max(right, tx);
    const anchor = Math.abs(c) < 0.25 ? "middle" : c > 0 ? "start" : "end";
    const beside = Math.abs(sn) <= 0.35;
    const x = beside ? tx + Math.sign(c) * gap : tx;
    const y = sn < -0.35 ? ty - gap - 0.25 * fs - (lines - 1) * lh // the first line's baseline
      : sn > 0.35 ? ty + gap + 0.8 * fs
      : ty - (lines - 1) * lh / 2 + 0.35 * fs;
    at.push({ x, y, anchor });
    const w = (widths[i] ?? 60) * s;
    top = Math.min(top, y - 0.8 * fs);
    bottom = Math.max(bottom, y + (lines - 1) * lh + 0.25 * fs);
    left = Math.min(left, anchor === "start" ? x : anchor === "middle" ? x - w / 2 : x - w);
    right = Math.max(right, anchor === "end" ? x : anchor === "middle" ? x + w / 2 : x + w);
  }
  return { at, top, bottom, left: left - 2 * s, right: right + 2 * s };
}

// The small radar (the Dashboard's card) fills the box it is given (`cw` × `ch`, px), as big as its labels let
// it. Those stay 11px whatever the size, so they take more of the drawing the smaller it is, and carry short
// names (SHORT_NAMES). The frame it gives sets `s` again, so it is worked out a few times over.
function fitCompact(n: number, cw: number, ch: number, widths: number[]): { view: View; s: number; at: Placed } {
  let s = 1;
  let placed = placeLabels(n, s, 1, widths);
  for (let k = 0; k < 12; k++) {
    placed = placeLabels(n, s, 1, widths);
    s = Math.max((placed.right - placed.left) / cw, (placed.bottom - placed.top) / ch);
  }
  placed = placeLabels(n, s, 1, widths);
  const w = cw * s, h = ch * s;
  return {
    view: { x: (placed.left + placed.right) / 2 - w / 2, y: (placed.top + placed.bottom) / 2 - h / 2, w, h },
    s,
    at: placed.at,
  };
}
// The small radar's names, short enough to leave it room, still plain (the full name shows on pointing at one).
const SHORT_NAMES: Record<ScorePart["key"], string> = {
  expectancy: "Expectancy",
  avgLoss: "Avg loss",
  maxDrawdown: "Max DD",
  consistency: "Consistency",
  discipline: "On plan",
};
// Until the labels are measured: about their usual widths, px.
const GUESS_WIDTHS = [60, 50, 50, 80, 50];

// `compact`: the Dashboard's form, each label its name only (no figure, no points), framed tight.
function ScoreRadar({ parts, report, earlier, compact = false }: { parts: ScorePart[]; report: SystemReport; earlier: { parts: ScorePart[] } | null; compact?: boolean }) {
  const shares = parts.map(p => Math.min(1, Math.max(0, p.value)));
  const n = parts.length;
  // The radar stretches with the card, and its text would stretch with it; the text size is set against the
  // radar's width on screen instead, so the names stay 11px on any screen.
  const svgRef = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ cw: 0, ch: 0 }); // the drawing's size on screen, px
  const [widths, setWidths] = useState<number[]>(GUESS_WIDTHS); // each label's width on screen, px (compact only)
  const { cw, ch } = size;
  const lines = compact ? 1 : 3;
  const fitted = compact && cw && ch ? fitCompact(n, cw, ch, widths) : null;
  // One screen pixel in the drawing's units, for the text, the hatching and the dots (and, in compact, the lines).
  const px = fitted ? fitted.s : cw ? VIEW_W / cw : 1;
  // The full radar keeps its width (the radar and room for the side labels); its height is as its labels need.
  const full = fitted ? null : placeLabels(n, px, lines, widths);
  const view: View = fitted?.view ?? { x: CX - VIEW_W / 2, y: full!.top - 4 * px, w: VIEW_W, h: full!.bottom - full!.top + 8 * px };
  const at = fitted?.at ?? full!.at;
  const labelSize = 11 * px;
  const lineH = labelSize * 1.25;
  // In compact the lines keep their size on screen; the full radar keeps its drawn size.
  const k = compact ? px : 1;
  const hatchId = `hatch-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const fit = () => { if (svg.clientWidth) setSize({ cw: svg.clientWidth, ch: svg.clientHeight }); };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(svg);
    return () => observer.disconnect();
  }, []);
  // Measure the labels once drawn; set again only when one has really changed, so this settles.
  useLayoutEffect(() => {
    const svg = svgRef.current;
    if (!compact || !svg || !fitted) return;
    const measured = [...svg.querySelectorAll("text")].map(t => t.getBBox().width / px);
    if (measured.length !== widths.length || measured.some((m, i) => Math.abs(m - widths[i]) > 0.5)) setWidths(measured);
  }, [compact, fitted, widths, px, parts, report]);
  return (
    <svg ref={svgRef} viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`} className={compact ? "absolute inset-0 w-full h-full overflow-visible" : "w-full max-w-[595px] overflow-visible"} role="img" aria-label={parts.map(p => `${SCORE_NAMES[p.key]} ${realValue(p.key, report)}, ${formatNumber(p.points)} of ${formatNumber(p.weight)}`).join("; ")}>
      {/* Only the full-score outline, white inside: no inner rings, no spokes. */}
      <polygon points={ring(shares.map(() => 1))} className="stroke-line fill-card" />
      <polygon points={ring(shares)} className="fill-accent-soft" />
      {/* The report compared against, as a faded dashed outline, so a side that grew or shrank shows at a glance. */}
      {/* Its inside hatched as the Active DD area on the Dashboard's chart: thin "/" lines 6px apart, 1px, at the
          hatching's 35%; in light grey, not red, as this is a comparison, not a loss. The outline and its legend
          line are `line`, a step lighter still, so the chosen report stands out. */}
      {earlier && (
        <>
          <defs>
            <pattern id={hatchId} patternUnits="userSpaceOnUse" width={6 * px} height={6 * px}>
              <path d={`M${-px},${px} l${2 * px},${-2 * px} M0,${6 * px} l${6 * px},${-6 * px} M${5 * px},${7 * px} l${2 * px},${-2 * px}`} className="stroke-ink-disabled" strokeWidth={px} strokeOpacity={0.35} />
            </pattern>
          </defs>
          <polygon points={ring(earlier.parts.map(p => Math.min(1, Math.max(0, p.value))))} fill={`url(#${hatchId})`} />
        </>
      )}
      {earlier && (
        <polygon points={ring(earlier.parts.map(p => Math.min(1, Math.max(0, p.value))))} className="fill-none stroke-line" strokeWidth={1.5 * k} strokeDasharray={`${4 * k} ${3 * k}`} strokeLinejoin="round" />
      )}
      {/* The small radar's orange line a step thicker (3px), so its shape reads at a glance on the Dashboard. */}
      <polygon points={ring(shares)} className="fill-none stroke-accent" strokeWidth={(compact ? 3 : 2) * k} strokeLinejoin="round" />
      {shares.map((v, i) => {
        const [x, y] = spoke(i, n, v);
        // The dots the same size on screen in both forms (4px, a 2.5px ring), as on the Dashboard's card.
        return <circle key={i} cx={x} cy={y} r={4 * px} className="fill-card stroke-accent" strokeWidth={2.5 * px} />;
      })}
      {/* Three lines each: the name, the real figure (bold, the one to read), its points. The Dashboard's small
          radar (compact) shows the names only, to be read for its shape (2026-12-13); the figure shows on pointing
          at a name, and the whole report is a tap away. */}
      {parts.map((p, i) => {
        const { x, y, anchor } = at[i];
        return (
          <text key={p.key} x={x} y={y} textAnchor={anchor} fontSize={labelSize} className="cursor-help">
            <title>{compact ? `${SCORE_NAMES[p.key]}: ${realValue(p.key, report)}\n${SCORE_HINTS[p.key]}` : SCORE_HINTS[p.key]}</title>
            <tspan className="fill-ink-muted font-semibold">{(compact ? SHORT_NAMES : SCORE_NAMES)[p.key]}</tspan>
            {!compact && <tspan x={x} dy={lineH} className="fill-ink font-bold tabular-nums">{realValue(p.key, report)}</tspan>}
            {!compact && <tspan x={x} dy={lineH} className="fill-ink-faint tabular-nums">{formatNumber(p.points)} / {formatNumber(p.weight)}</tspan>}
          </text>
        );
      })}
    </svg>
  );
}

// The report on the block `picked` (by its `end`), or "all", or the newest block (the one filling if any) for
// null, with the report it is compared against. Shared by the System Review box and the Dashboard's card.
function useReviewReports(picked: number | "all" | null) {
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
  return { count, next, blocks, phase, report, score, earlier };
}

// The Dashboard's Performance card: the newest block's radar, as the System Review opens on, small; the whole
// card opens the System Review.
export function SystemScoreCard() {
  const { report, score, earlier } = useReviewReports(null);
  return (
    <Link href="/performance#system-review" title="Open the System Review" className={cardClass("flex flex-col h-full transition-colors hover:border-accent-line")}>
      <div className="flex items-center justify-between gap-3">
        <CardTitle className="whitespace-nowrap">Performance</CardTitle>
        {score && (
          <span className="text-small font-black text-accent tabular-nums whitespace-nowrap">
            {formatNumber(score.total)}<span className="font-bold text-ink-faint"> / 10</span>
          </span>
        )}
      </div>
      {report && score ? (
        // No legend of which trades, to leave the card to the radar; the System Review it opens shows them. The
        // radar's size is set by the card's width (its side labels take a fixed 11px), so it also takes 12px of
        // the card's padding on each side.
        // It fills what the card leaves (set by its neighbours in the row), so it never makes the row taller;
        // alone in a row (a phone) it gets 260px.
        <div className="relative flex-1 mt-4 -mx-3 min-h-[260px] xl:min-h-[200px]">
          <ScoreRadar parts={score.parts} report={report} earlier={earlier} compact />
        </div>
      ) : (
        <p className="mt-4 text-small font-semibold text-ink-faint">No trades yet</p>
      )}
    </Link>
  );
}

// The last box of the Performance page: a report on each block of trades (100 each to 1,000, then wider, see
// reviewBlocks; the one still filling too, from its first trade), or on all trades so far,
// over every trade (the Results filters do not apply). It opens on the block still filling.
export default function SystemReview() {
  // A block (by its `end`) or "all", every trade so far. The newest block, the one filling if any, until one is chosen.
  const [picked, setPicked] = useState<number | "all" | null>(null);
  const { count, next, blocks, phase, report, score, earlier } = useReviewReports(picked);

  return (
    <div id="system-review" className={cardClass("scroll-mt-6")}>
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
            <ScoreRadar parts={score.parts} report={report} earlier={earlier} />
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
                  <svg width="18" height="6" aria-hidden><line x1="0" y1="3" x2="18" y2="3" className="stroke-line" strokeWidth={1.5} strokeDasharray="4 3" /></svg>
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
