"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Check, X, ChevronLeft, ChevronRight } from "lucide-react";
import { useJournalStore } from "@/store/useJournalStore";
import { useDailyTargets } from "./useDailyTargets";
import { weekdayTargets, weekTotals, type WeekdayState, type WeekdayTarget } from "@/lib/dailyTarget";
import { weekKeyOfDay } from "@/lib/weekNotes";
import { dayKey } from "@/lib/dayNotes";
import { formatNumber } from "@/lib/utils";

// Lucide's Flame, the app's logo, drawn filled at the tip of the bar.
const FLAME_PATH = "M12 3q1 4 4 6.5t3 5.5a1 1 0 0 1-14 0 5 5 0 0 1 1-3 1 1 0 0 0 5 0c0-2-1.5-3-1.5-5q0-2 2.5-4";

// The bar is marked into this many equal parts (20% each).
const SEGMENTS = 5;

const usd =(n: number) => `${n < 0 ? "-" : ""}$${formatNumber(Math.abs(n))}`;

// One bar that fills up, with a white mark every 20% so how far it has come reads at a glance. While the day
// is not above 0 after going below it, the bar grows to the left of a 0 point by the deepest it went since it was last above 0
// (`depth`, a share of the target): the whole bar is that plus the full target, split at 0 into two bars with
// a small gap between. The left one holds the deepest point and fills red, leftwards from 0, by the loss now;
// the right one is the way to the target. The marks go on every 20% of the target on both sides.
// The Calendar's week cells use it plain and thin: `isPlain` leaves out the marks and the flame.
export function SegmentBar({ share, depth, isShown, isHit, isPlain = false, heightClass = "h-4", trackClass = "bg-line" }: {
  share: number; depth: number; isShown: boolean; isHit: boolean; isPlain?: boolean; heightClass?: string; trackClass?: string;
}) {
  const loss = Math.max(0, -share);
  const total = 1 + depth;
  const at = (value: number) => `${((depth + value) * 100) / total}%`; // where a share of the target sits on the bar
  const marks = isPlain ? [] : [
    ...Array.from({ length: Math.ceil(depth * SEGMENTS) - 1 }, (_, i) => -(i + 1) / SEGMENTS).filter(v => v > -depth),
    ...Array.from({ length: SEGMENTS - 1 }, (_, i) => (i + 1) / SEGMENTS),
  ];
  return (
    <div className="relative">
      <div className={`relative ${heightClass} rounded-full overflow-hidden ${depth > 0 ? "" : trackClass}`} role="progressbar" aria-valuemin={-100} aria-valuemax={100} aria-valuenow={Math.round(share * 100)}>
        {depth > 0 ? (
          <>
            <div className={`absolute inset-y-0 left-0 rounded-full ${trackClass} overflow-hidden`} style={{ width: `calc(${at(0)} - 2px)` }}>
              <div className="absolute inset-y-0 right-0 rounded-full bg-loss transition-[width] duration-1000 ease-out motion-reduce:transition-none" style={{ width: isShown ? `${(loss * 100) / depth}%` : "0%" }} />
            </div>
            <div className={`absolute inset-y-0 right-0 rounded-full ${trackClass}`} style={{ left: `calc(${at(0)} + 2px)` }} />
          </>
        ) : (
          <div className={`h-full rounded-full bg-accent transition-[width] duration-1000 ease-out motion-reduce:transition-none ${isHit ? "shadow-[0_0_8px_color-mix(in_srgb,var(--accent)_60%,transparent)]" : ""}`} style={{ width: `${isShown ? share * 100 : 0}%` }} />
        )}
        {marks.map(v => (
          <span key={v} aria-hidden="true" className="absolute top-1 bottom-1 w-0.5 -translate-x-1/2 rounded-full bg-card" style={{ left: at(v) }} />
        ))}
      </div>
      {/* The app's flame, lit at the tip of the orange fill: a reward shown only while the bar is past its last mark
          (over 80% of the target). It lights once the fill has grown to it, then moves with the tip, and stays at
          the end once the target is reached. Trading the profit back to 80% or below puts it out. */}
      {!isPlain && share > (SEGMENTS - 1) / SEGMENTS && (
        <svg
          viewBox="0 0 24 24"
          aria-hidden="true"
          style={{ left: `${Math.min(share, 1) * 100}%` }}
          className="flame-light absolute top-1/2 w-7 h-7 -translate-x-1/2 -translate-y-[60%] overflow-visible pointer-events-none drop-shadow-[0_1px_2px_color-mix(in_srgb,var(--accent)_45%,transparent)] transition-[left] duration-1000 ease-out motion-reduce:transition-none"
        >
          {/* A white edge under the flame keeps it apart from the orange bar behind it. */}
          <g className="flame-outer" strokeLinejoin="round">
            <path className="fill-white stroke-white" strokeWidth={4.5} d={FLAME_PATH} />
            <path className="fill-accent stroke-accent" strokeWidth={1.5} d={FLAME_PATH} />
          </g>
          <path
            className="flame-inner fill-accent-soft"
            d="M12 20.5a3.2 3.2 0 0 1-3.2-3.2c0-1.8 1.3-2.9 2.1-4.4.3 1 1.1 1.8 2 2.4 1.3.8 2.3 1.6 2.3 3a3.2 3.2 0 0 1-3.2 2.2z"
          />
        </svg>
      )}
    </div>
  );
}

const dayTitle = (date: string, target: number | undefined, pnl: number | undefined, isPrivacyMode: boolean) => {
  const when = new Date(`${date}T00:00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
  if (target === undefined) return when;
  // The day's P&L comes before its target; privacy mode shows neither in dollars.
  const pnlLine = isPrivacyMode ? "" : `
PnL: ${usd(pnl ?? 0)}`;
  if (target <= 0) return `${when}${pnlLine}
No target`;
  return isPrivacyMode
    ? `${when}
Target reached: ${Math.round(((pnl ?? 0) / target) * 100)}%`
    : `${when}${pnlLine}
Target: ${usd(target)}`;
};

// Today's circle, bigger than the other days': a ring that fills clockwise from the top by the day's P&L as a share
// of its target (orange, whole once reached), or, while the day is below 0, anticlockwise by the loss as a share of
// the target (red), on a thick grey track (inside it a thin grey line for how deep the day went, once back above 0),
// with that share as a % inside (privacy mode too: no amounts). It fills
// in once on opening. It stands in for the day's own bar, which the Dashboard no longer shows.
// Its size: 80px where the row has room, smaller on a narrow screen (see todaySizeFor).
const TODAY_SIZE = 80; // px, the most
function TodayRing({ target, pnl, deepPnl, size }: { target?: number; pnl?: number; deepPnl?: number; size: number }) {
  const [isShown, setIsShown] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setIsShown(true));
    return () => cancelAnimationFrame(id);
  }, []);
  const value = pnl ?? 0;
  const share = target && target > 0 ? Math.max(-1, Math.min(1, value / target)) : 0;
  const c = size / 2, stroke = size >= 70 ? 10 : 8, r = c - stroke / 2 - 0.5, length = 2 * Math.PI * r;
  // How deep the day went below 0, as a share of the target (up to a whole one), once it is back above 0: a thin grey
  // line just inside the ring, anticlockwise from the top as a loss is. None while the day is at 0 or below, when
  // the ring itself shows the loss.
  const deep = target && target > 0 && value > 0 ? Math.min(1, Math.max(0, -(deepPnl ?? 0) / target)) : 0;
  const innerStroke = size >= 70 ? 3 : 2, innerR = r - stroke / 2 - 2 - innerStroke / 2, innerLength = 2 * Math.PI * innerR;
  const lossTurn = `rotate(-90 ${c} ${c}) scale(1 -1) translate(0 -${size})`; // from the top, anticlockwise
  const tone = value > 0 ? "text-accent" : value < 0 ? "text-loss" : "text-ink";
  // The figure without a sign (the colour tells a loss from a gain); its % sign is drawn smaller.
  const percent = target ? String(Math.abs(Math.round((value / target) * 100))) : "0";
  // The figure (with its % sign, smaller, to leave the figure more room) never touches a line: it shrinks to fit the room inside the innermost line there is (the grey one when
  // it shows, else the ring), measured across at the text's top and bottom edges, 3px clear of it on each side.
  const textRef = useRef<HTMLSpanElement>(null);
  const [textScale, setTextScale] = useState(1);
  const roomR = deep > 0 ? innerR - innerStroke / 2 : r - stroke / 2;
  useLayoutEffect(() => {
    const el = textRef.current;
    if (!el) return;
    const w = el.offsetWidth, h = el.offsetHeight;
    const room = 2 * Math.sqrt(Math.max(0, roomR * roomR - (h / 2) ** 2)) - 6;
    setTextScale(w > 0 ? Math.min(1, room / w) : 1);
  }, [percent, roomR, size]);
  return (
    <>
      <svg viewBox={`0 0 ${size} ${size}`} className="absolute inset-0 w-full h-full" aria-hidden="true">
        <circle cx={c} cy={c} r={r} fill="none" className="stroke-line" strokeWidth={stroke} />
        {share !== 0 && (
          <circle
            cx={c} cy={c} r={r} fill="none" strokeWidth={stroke} strokeLinecap="round"
            className={`${share > 0 ? "stroke-accent" : "stroke-loss"} transition-[stroke-dashoffset] duration-1000 ease-out motion-reduce:transition-none`}
            strokeDasharray={length}
            strokeDashoffset={isShown ? length * (1 - Math.abs(share)) : length}
            // From the top: clockwise for a gain; mirrored, anticlockwise, for a loss.
            transform={share > 0 ? `rotate(-90 ${c} ${c})` : lossTurn}
          />
        )}
        {deep > 0 && (
          <circle
            cx={c} cy={c} r={innerR} fill="none" strokeWidth={innerStroke} strokeLinecap="round"
            className="stroke-ink-disabled transition-[stroke-dashoffset] duration-1000 ease-out motion-reduce:transition-none"
            strokeDasharray={innerLength}
            strokeDashoffset={isShown ? innerLength * (1 - deep) : innerLength}
            transform={lossTurn}
          />
        )}
      </svg>
      <span ref={textRef} className={`relative ${size >= 70 ? "text-title" : "text-small"} font-black tabular-nums leading-none ${tone}`} style={textScale < 1 ? { transform: `scale(${textScale})` } : undefined}>
        {percent}<span className={`${size >= 70 ? "text-caption" : "text-label"} font-black`}>%</span>
      </span>
    </>
  );
}

// Today's circle as big as leaves at least 12px of line on each side between it and its neighbours, at most 80px
// and at least 48px: the circles' centres are `(width - 24) / (days - 1)` apart (24: half a small circle at each end).
const todaySizeFor = (width: number, days: number) =>
  width > 0 ? Math.round(Math.max(48, Math.min(TODAY_SIZE, 2 * ((width - 24) / Math.max(1, days - 1) - 12 - 8 - 12)))) : TODAY_SIZE;

const weekdayName = (date: string) => new Date(`${date}T00:00:00`).toLocaleDateString("en-US", { weekday: "short" });

// One circle per trading day of the week (Monday to Friday, plus a weekend day that was traded): orange with a tick once the day reached its target, a ring filling up
// by its P&L, bigger, for today (TodayRing), an orange ring with an orange tick for a day traded that ended short of it but not below
// zero, a red ring with a cross for one that ended below zero, an empty grey ring (a shade darker than
// a day to come's) for a day with no trade at all, and an empty grey ring for days to come.
// Pointing at a circle shows its date and, for a day with a target, that target (its % while in privacy mode).
function WeekSteps({ steps, today, todaySize, isPrivacyMode }: { steps: WeekdayTarget[]; today: string; todaySize: number; isPrivacyMode: boolean }) {
  const circle: Record<WeekdayState, string> = {
    hit: "bg-accent text-white",
    today: "", // today is drawn by TodayRing
    missed: "border-4 border-accent text-accent",
    noTrades: "border-4 border-ink-disabled", // a solid grey ring, as days to come, a shade darker
    upcoming: "border-4 border-line",
  };
  const SMALL = 24; // px, the other days' circles
  const sizeOf = (date: string) => (date === today ? todaySize : SMALL);
  const n = steps.length;
  // The circles' centres are spaced evenly, whatever their size, so today's bigger circle sits halfway between
  // its neighbours: the first circle's left edge and the last one's right edge at the row's ends, the centres
  // evenly between. Each line runs between two circles, 4px clear of both.
  const padL = sizeOf(steps[0]?.date ?? "") / 2, padR = sizeOf(steps[n - 1]?.date ?? "") / 2;
  const at = (i: number) => (n > 1 ? (i / (n - 1)) * 100 : 50); // % along the row of centres
  return (
    // As tall as today's circle in any week, so the row (and the Risk per trade box beside it) keeps its height
    // when stepping to last week, which has no today (+ 16: under the circles, for the day names).
    <div className="relative" style={{ height: todaySize + 16 }}>
      <div className="absolute inset-y-0" style={{ left: padL, right: padR }}>
        {steps.map(({ date, state }, i) => {
          if (i === 0) return null;
          const from = sizeOf(steps[i - 1].date) / 2 + 4, to = sizeOf(date) / 2 + 4;
          return (
            // The line into a day is orange once that day has come.
            <div
              key={`line-${date}`}
              className={`absolute h-2 -translate-y-1/2 rounded-full ${state === "upcoming" ? "bg-line" : "bg-accent"}`}
              style={{ top: todaySize / 2, left: `calc(${at(i - 1)}% + ${from}px)`, width: `calc(${at(i) - at(i - 1)}% - ${from + to}px)` }}
            />
          );
        })}
        {steps.map(({ date, state, target, pnl, deepPnl }, i) => {
          const isLoss = state === "missed" && (pnl ?? 0) < 0;
          const isToday = date === today;
          const size = sizeOf(date);
          return (
            <div
              key={date}
              className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-full flex items-center justify-center ${isToday ? "" : isLoss ? "border-4 border-loss text-loss" : circle[state]}`}
              style={{ left: `${at(i)}%`, top: todaySize / 2, width: size, height: size }}
              title={dayTitle(date, target, pnl, isPrivacyMode)}
            >
              {isToday && <TodayRing target={target} pnl={pnl} deepPnl={deepPnl} size={size} />}
              {!isToday && state === "hit" && <Check className="w-3.5 h-3.5" strokeWidth={3} />}
              {/* A day short of its target: an orange tick in an orange ring while it ended at 0 or above (a good day,
                  only not a full one), a red cross in a red ring when it ended below 0. */}
              {state === "missed" && (isLoss ? <X className="w-3 h-3" strokeWidth={3} /> : <Check className="w-3.5 h-3.5" strokeWidth={3} />)}
              <span className={`absolute top-full mt-1 left-1/2 -translate-x-1/2 text-label font-bold ${isToday ? "text-accent" : "text-ink-faint"}`}>
                {weekdayName(date)}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// Today's and the week's P&L against their targets on one line, and under it which days of the week reached their
// target, today's circle bigger with its progress (TodayRing). No title. Hidden while the target is off or the account has no
// balance to take a share of.
export default function DailyTargetBar() {
  const isPrivacyMode = useJournalStore(state => state.isPrivacyMode);
  const { days, pct, today } = useDailyTargets();
  // The week row shows this week, or the one before it (no further back) with the arrows.
  const [isLastWeek, setIsLastWeek] = useState(false);
  const week = useMemo(() => {
    const sunday = new Date(`${weekKeyOfDay(today)}T00:00:00`);
    if (isLastWeek) sunday.setDate(sunday.getDate() - 7);
    return weekdayTargets(days, today, dayKey(sunday));
  }, [days, today, isLastWeek]);
  const day = days.get(today);
  // The circles' row width on screen, for today's circle's size (the same in either week, so the row keeps its height).
  const [stepsBox, setStepsBox] = useState<HTMLDivElement | null>(null);
  const [rowWidth, setRowWidth] = useState(0);
  useEffect(() => {
    if (!stepsBox) return;
    const fit = () => setRowWidth(stepsBox.clientWidth);
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(stepsBox);
    return () => observer.disconnect();
  }, [stepsBox]);
  const todaySize = todaySizeFor(rowWidth, week.length);

  if (!day || !(day.target > 0)) return null;

  const isHit = !!day.hitAt;
  const percentText = `${Math.round((day.pnl / day.target) * 100)}%`;

  // The week's P&L against the sum of its days' targets up to today. Days with no trade at all have no
  // target and are left out: a day off is not a day short of the target.
  const weekSum = weekTotals(week);
  const isWeekHit = weekSum.target > 0 && weekSum.pnl >= weekSum.target;
  const weekPercentText = weekSum.target > 0 ? `${Math.round((weekSum.pnl / weekSum.target) * 100)}%` : "0%";

  const figures = (pnl: number, target: number, hit: boolean, percent: string) =>
    isPrivacyMode ? (
      <span className={hit ? "text-accent" : pnl < 0 ? "text-loss" : "text-ink"}>{percent}</span>
    ) : (
      <>
        <span className={pnl > 0 ? "text-accent" : pnl < 0 ? "text-loss" : "text-ink"}>{usd(pnl)}</span>
        <span className="text-ink-faint"> / {usd(target)}</span>
      </>
    );
  // Today's line, then the week's (the week shown), each named.
  const rows = [
    { label: "Today", content: figures(day.pnl, day.target, isHit, percentText) },
    { label: isLastWeek ? "Last week" : "Week", content: weekSum.days === 0 ? <span className="text-ink-faint">No trades</span> : figures(weekSum.pnl, weekSum.target, isWeekHit, weekPercentText) },
  ];

  return (
    <div className="flex-1 px-5 py-4 md:px-6" title={`Target: ${pct}% of the balance the day started with${isPrivacyMode ? "" : ` (${usd(day.startBalance)})`}`}>
      {/* Today's and the week's figures at either end of a line, the circles under them, with the arrows that step
          between this week and last week at the ends of the circles' line, centred on them. */}
      <div className="flex justify-between gap-x-4">
        {rows.map(({ label, content }) => (
          <p key={label} className="flex items-baseline gap-2 whitespace-nowrap">
            <span className="text-caption font-bold text-ink-faint">{label}</span>
            <span className="text-small font-black tabular-nums">{content}</span>
          </p>
        ))}
      </div>
      <div className="mt-3 flex items-start gap-1.5">
          {([
            { label: "Show last week", Icon: ChevronLeft, isEnabled: !isLastWeek, side: "", go: true },
            { label: "Show this week", Icon: ChevronRight, isEnabled: isLastWeek, side: "order-last", go: false },
          ] as const).map(({ label, Icon, isEnabled, side, go }) => (
            <button
              key={label}
              type="button"
              aria-label={label}
              disabled={!isEnabled}
              onClick={() => setIsLastWeek(go)}
              style={{ marginTop: todaySize / 2 - 12 }}
              className={`${side} h-6 w-5 shrink-0 flex items-center justify-center rounded-tag transition-colors ${
                isEnabled ? "text-ink-faint hover:text-ink hover:bg-surface-2" : "text-ink-disabled cursor-default"
              }`}
            >
              <Icon className="w-4 h-4" strokeWidth={2.5} />
            </button>
          ))}
          <div ref={setStepsBox} className="flex-1 min-w-0">
            <WeekSteps steps={week} today={today} todaySize={todaySize} isPrivacyMode={isPrivacyMode} />
          </div>
      </div>
    </div>
  );
}
