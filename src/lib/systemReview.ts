// The system review on the Performance page: a report on each block of trades (see reviewBlocks), each read
// once its trades exist, so a full block's report stays the same as more trades come in.
// Kept free of app imports so it can be unit-tested with `node --test`.
import { classifyTrade, summarizeTrades, isOnPlan, type StatTrade } from './stats.ts';
import { addMoney } from './money.ts';
import { dayKeyOfTime, type DayStart } from './dayNotes.ts';
import type { DayTarget } from './dailyTarget.ts';

// The blocks the trades are read in, without end: 100 trades each up to 1,000, then the size doubles with each
// tier, five blocks a tier: 200 each to 2,000, 400 each to 4,000, 800 each to 8,000, …
// `from` is the trade before the block's first (0 for 1–100), `end` its last trade.
export interface ReviewBlock { from: number; end: number }

// The blocks that have begun with `count` trades: every full one, and the one still filling if any.
export function reviewBlocks(count: number): ReviewBlock[] {
  const blocks: ReviewBlock[] = [];
  let from = 0, size = 100, tierEnd = 1000;
  while (from < count) {
    const end = from + size;
    blocks.push({ from, end });
    from = end;
    if (end >= tierEnd) { size *= 2; tierEnd *= 2; }
  }
  return blocks;
}

// How many trades an hour, or how many days that traded on after the target, before a verdict is given.
export const HOUR_MIN_TRADES = 20;
export const AFTER_TARGET_MIN_DAYS = 15;

export interface ReviewTrade extends StatTrade {
  time: string; // close time
  entryTime?: string;
  checklists?: string[];
  isOnPlan?: boolean;
}

export interface RGroup {
  count: number;
  netR: number;
  avgR: number; // 0 with no trades
}

export interface TimeBlock extends RGroup {
  label: string;
  from: number; // hour, inclusive
  to: number; // hour, exclusive
}

export interface SystemReport {
  from: number; // the first trade's number, counted from 1
  trades: number; // the last trade's number
  firstTime: string;
  lastTime: string;
  // 1. The result
  wins: number;
  losses: number;
  bes: number;
  winRate: number; // 0..1, break-evens left out
  avgWinR: number;
  avgLossR: number; // below 0
  expectancyR: number;
  profitFactor: number;
  netR: number;
  netPnl: number;
  // 2. The same in the first and second half
  firstHalfR: number; // R per trade
  secondHalfR: number;
  // 3. How much rests on the biggest win
  largestWinR: number;
  netRWithoutLargest: number;
  // 4. The longest run of losses
  maxLossStreak: number; // trades; a break-even does not end it
  // 4b. The deepest fall in R from a high, counting from 0 at the block's start
  maxDrawdownR: number; // 0 or above
  // 5. Time of day, by entry time (Bangkok clock)
  blocks: TimeBlock[];
  hours: RGroup[]; // 24, by the hour
  // 6. Trading on after the daily target; null when no target was set
  afterTarget: { daysReached: number; daysTradedOn: number; trades: number; netR: number; pnl: number } | null;
  // 7. On plan against off plan
  onPlan: RGroup;
  offPlan: RGroup;
}

const msOf = (time: string | undefined) => (time ? new Date(time.replace(' ', 'T')).getTime() : NaN);

const group = (rs: number[]): RGroup => {
  const netR = rs.reduce((a, b) => a + b, 0);
  return { count: rs.length, netR, avgR: rs.length ? netR / rs.length : 0 };
};

// The four parts of a Bangkok day, so a trend shows before single hours have enough trades.
const BLOCKS = [
  { label: 'Night', from: 0, to: 5 },
  { label: 'Morning', from: 5, to: 12 },
  { label: 'Afternoon', from: 12, to: 18 },
  { label: 'Evening', from: 18, to: 24 },
];

// The trades in order of closing, oldest first: the order "the first N trades" counts in.
export const inReviewOrder = <T extends ReviewTrade>(trades: T[]): T[] =>
  trades.filter(t => !Number.isNaN(msOf(t.time))).sort((a, b) => msOf(a.time) - msOf(b.time));

// The report on trades `from`+1 to `n` of `ordered` (see inReviewOrder), or null while there are fewer.
// `from` is 0 for a report from the first trade. `targetDays` and `startHour` place each trade on its
// trading day for the after-target figures.
export function systemReview(ordered: ReviewTrade[], n: number, targetDays: Map<string, DayTarget> | null, startHour: DayStart, from = 0): SystemReport | null {
  if (from < 0 || n <= from || ordered.length < n) return null;
  const trades = ordered.slice(from, n);
  const s = summarizeTrades(trades);
  const rOf = (t: ReviewTrade) => t.rr || 0;

  const winRs: number[] = [], lossRs: number[] = [];
  for (const t of trades) {
    const outcome = classifyTrade(t);
    if (outcome === 'win') winRs.push(rOf(t));
    else if (outcome === 'loss') lossRs.push(rOf(t));
  }
  const netR = trades.reduce((a, t) => a + rOf(t), 0);
  const half = Math.floor(trades.length / 2);
  const largestWinR = winRs.length ? Math.max(...winRs) : 0;
  // The running R total from 0 at the block's first trade; its deepest fall below an earlier high.
  let runR = 0, peakR = 0, maxDrawdownR = 0;
  for (const t of trades) {
    runR += rOf(t);
    peakR = Math.max(peakR, runR);
    maxDrawdownR = Math.max(maxDrawdownR, peakR - runR);
  }

  // Time of day by entry time, as the Hour of Day chart.
  const byHour: number[][] = Array.from({ length: 24 }, () => []);
  for (const t of trades) {
    const at = new Date((t.entryTime || t.time).replace(' ', 'T'));
    if (!Number.isNaN(at.getTime())) byHour[at.getHours()].push(rOf(t));
  }
  const hours = byHour.map(group);
  const blocks = BLOCKS.map(b => ({ ...b, ...group(byHour.slice(b.from, b.to).flat()) }));

  // After the target: a trade entered after its day's target was reached. The trades end with the
  // n-th one closed, so a day counts as reached only if it got there by then.
  let afterTarget: SystemReport['afterTarget'] = null;
  if (targetDays && targetDays.size > 0) {
    const lastMs = msOf(trades[trades.length - 1].time);
    const days = new Set<string>();
    const reached = new Set<string>();
    const tradedOn = new Set<string>();
    let afterCount = 0, afterR = 0, afterPnl = 0;
    for (const t of trades) {
      const day = dayKeyOfTime(t.time, startHour);
      if (!day) continue;
      days.add(day);
      const target = targetDays.get(day);
      const hitMs = msOf(target?.hitAt);
      if (Number.isNaN(hitMs) || hitMs > lastMs) continue;
      reached.add(day);
      if (msOf(t.entryTime || t.time) > hitMs) {
        tradedOn.add(day);
        afterCount++;
        afterR += rOf(t);
        afterPnl = addMoney(afterPnl, t.profit || 0);
      }
    }
    const anyTarget = [...days].some(d => (targetDays.get(d)?.target ?? 0) > 0);
    if (anyTarget) afterTarget = { daysReached: reached.size, daysTradedOn: tradedOn.size, trades: afterCount, netR: afterR, pnl: afterPnl };
  }

  return {
    from: from + 1,
    trades: n,
    firstTime: trades[0].time,
    lastTime: trades[trades.length - 1].time,
    wins: s.wins,
    losses: s.losses,
    bes: s.bes,
    winRate: s.winRate,
    avgWinR: group(winRs).avgR,
    avgLossR: group(lossRs).avgR,
    expectancyR: s.expectancyR,
    profitFactor: s.profitFactor,
    netR,
    netPnl: s.netProfit,
    firstHalfR: group(trades.slice(0, half).map(rOf)).avgR,
    secondHalfR: group(trades.slice(half).map(rOf)).avgR,
    largestWinR,
    netRWithoutLargest: netR - largestWinR,
    maxLossStreak: s.maxConsLossCount,
    maxDrawdownR,
    blocks,
    hours,
    afterTarget,
    onPlan: group(trades.filter(t => isOnPlan(t)).map(rOf)),
    offPlan: group(trades.filter(t => !isOnPlan(t)).map(rOf)),
  };
}

// The trade the block now filling ends at: the next report's trade count.
export const nextPhase = (count: number): number => reviewBlocks(count + 1).at(-1)!.end;

// The system's score out of 10, from the five checks that can be scored; the losing run, time of day and
// after-target checks guide how to trade rather than say how good the system is, so they are left out. Profit
// factor (the same thing as expectancy, said another way) and the weight of the biggest win (which a system of few,
// big wins always scores low on) were dropped on 2026-12-10; both figures stay in the report.
// Each part scores 0 to 1 and is weighted:
//   Expectancy      35%  R per trade: 0 R or less scores 0, 0.5 R or more scores 1, straight line between.
//   Avg loss        15%  the average loss in R: -1 R or smaller scores 1, -1.5 R or bigger scores 0, straight
//                        line between; no losses scores 1. Whether stops are kept at 1 R.
//   Max DD          15%  net R / the deepest fall in R (recovery factor): 0 or less scores 0, 3 or more scores 1,
//                        straight line between; a net above 0 with no fall scores 1.
//   Consistency     20%  each half of the report's trades scored as Expectancy is (its R per trade: 0 R or less
//                        scores 0, 0.5 R or more 1, straight line between), the two averaged. Until 2026-12-13 it
//                        was only 0, 0.5 or 1 (halves above 0), too coarse to show a half getting better or worse.
//   Discipline      15%  the share of the report's trades on plan.
export interface ScorePart {
  key: 'expectancy' | 'avgLoss' | 'maxDrawdown' | 'consistency' | 'discipline';
  weight: number; // out of 10
  value: number; // 0..1
  points: number; // weight × value
}

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : v > 0 ? 1 : 0);

export function systemScore(rep: SystemReport): { total: number; parts: ScorePart[] } {
  const halves = (clamp01(rep.firstHalfR / 0.5) + clamp01(rep.secondHalfR / 0.5)) / 2;
  const raw: [ScorePart['key'], number, number][] = [
    ['expectancy', 3.5, clamp01(rep.expectancyR / 0.5)],
    ['avgLoss', 1.5, rep.losses > 0 ? clamp01((rep.avgLossR + 1.5) / 0.5) : 1],
    ['maxDrawdown', 1.5, rep.netR <= 0 ? 0 : rep.maxDrawdownR > 0 ? clamp01(rep.netR / rep.maxDrawdownR / 3) : 1],
    ['consistency', 2, halves],
    ['discipline', 1.5, rep.onPlan.count + rep.offPlan.count > 0 ? rep.onPlan.count / (rep.onPlan.count + rep.offPlan.count) : 0],
  ];
  const parts = raw.map(([key, weight, value]) => ({ key, weight, value, points: weight * value }));
  return { total: parts.reduce((a, p) => a + p.points, 0), parts };
}
