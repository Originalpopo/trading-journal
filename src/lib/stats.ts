// Shared trade statistics. Every page classifies trades and computes summary metrics here,
// so a rule change (e.g. the BE threshold) only has to be made once.
// Kept free of app imports so it can be unit-tested with `node --test`.
import { addMoney, subMoney } from './money.ts';
import { valueAt, type SettingChange } from './settingHistory.ts';

export type TradeOutcome = 'win' | 'loss' | 'be';

export interface StatTrade {
  profit?: number;
  risk?: number | string;
  rr?: number;
  resultType?: string;
}

// For a trade that doesn't say how it was closed: a result within ±0.4R of zero is break-even.
// The default; Settings can change it (setBeThreshold), and the store sets it before trades are derived.
export const BE_RR_THRESHOLD = 0.4;
let beThreshold = BE_RR_THRESHOLD;
export const getBeThreshold = () => beThreshold;
export const setBeThreshold = (value: number | undefined) => {
  beThreshold = value !== undefined && value >= 0 ? value : BE_RR_THRESHOLD;
};

// Every change of the threshold (Settings), so a trade is judged by the one in force when it closed and
// changing it never relabels an older trade. The store sets it before trades are derived.
let beHistory: SettingChange[] = [];
export const setBeThresholdHistory = (history: SettingChange[] | undefined) => { beHistory = history ?? []; };
// The threshold in force at a moment (ms); the current one with no history or for an unreadable time.
export const beThresholdAt = (at: number) => valueAt(beHistory, at, beThreshold);

export const parseRisk = (risk: number | string | undefined): number => parseFloat(String(risk || 0)) || 0;

function classifyBySize(pnl: number, risk: number, threshold = beThreshold): TradeOutcome {
  if (risk > 0 ? Math.abs(pnl / risk) <= threshold : pnl === 0) return 'be';
  return pnl > 0 ? 'win' : 'loss';
}

const LABEL_OUTCOMES: Record<string, TradeOutcome> = { TP: 'win', SL: 'loss', BE: 'be' };

// Trades loaded by the app carry a resultType worked out from how they were closed (see risk.ts),
// and that is the outcome. Anything else is judged by the size of its result.
export function classifyTrade(t: StatTrade): TradeOutcome {
  return LABEL_OUTCOMES[t.resultType || ''] ?? classifyBySize(t.profit || 0, parseRisk(t.risk));
}

const OUTCOME_LABELS: Record<TradeOutcome, 'TP' | 'SL' | 'BE'> = { win: 'TP', loss: 'SL', be: 'BE' };

export const outcomeLabel = (outcome: TradeOutcome) => OUTCOME_LABELS[outcome];

// TP/SL/BE by the size of the result alone, for a trade that doesn't say how it was closed.
// `threshold`: the BE range in force when it closed (beThresholdAt), else the current one.
export const deriveResultType = (profit: number, risk: number, threshold = beThreshold) => outcomeLabel(classifyBySize(profit, risk, threshold));

// Whether a trade followed the plan. Older trades mark it only through isOnPlan, and a trade
// that says nothing counts as on plan.
export const isOnPlan = (t: { checklists?: string[]; isOnPlan?: boolean }): boolean =>
  !!t.checklists?.includes('On Plan') || t.isOnPlan !== false;

export function calcStandardDeviation(values: number[], mean: number): number {
  if (values.length === 0) return 0;
  const avgSquareDiff = values.reduce((sum, val) => sum + (val - mean) * (val - mean), 0) / values.length;
  return Math.sqrt(avgSquareDiff);
}

export const calcProfitFactor = (grossProfit: number, grossLoss: number) =>
  grossLoss === 0 ? grossProfit : grossProfit / grossLoss;

// 1 = worst (PF < 0.5) ... 5 = best (PF >= 2); 3 when there are no trades yet.
export function healthTierFromProfitFactor(profitFactor: number, totalTrades: number): number {
  if (totalTrades === 0) return 3;
  if (profitFactor >= 2.0) return 5;
  if (profitFactor >= 1.2) return 4;
  if (profitFactor >= 0.8) return 3;
  if (profitFactor >= 0.5) return 2;
  return 1;
}

// Net profit as a percentage of everything ever deposited. Withdrawals are not subtracted,
// so taking profit out of the account does not inflate (or zero) the growth figure.
export const calcAccountGrowth = (netProfit: number, totalDeposit: number) =>
  totalDeposit > 0 ? (netProfit / totalDeposit) * 100 : 0;

// Time-weighted return, in %: the account's growth from trading alone. The timeline is cut at every deposit
// and withdrawal, each stretch's growth is measured on the balance it started with, and the stretches are
// chained. Money moved in or out is neither profit nor loss, so it never changes the figure, past or present.
// Events must be in chronological order.
export function calcTimeWeightedReturn(events: TimelineEvent[]): number {
  let balance = 0, stretchStart = 0, growth = 1;
  for (const evt of events) {
    if (evt.type === 'funding') {
      if (stretchStart > 0) growth *= balance / stretchStart;
      balance = subMoney(addMoney(balance, evt.deposit), evt.withdraw);
      stretchStart = balance;
    } else {
      balance = addMoney(balance, evt.profit);
    }
  }
  if (stretchStart > 0) growth *= balance / stretchStart;
  return (growth - 1) * 100;
}

export type TimelineEvent =
  | { type: 'trade'; profit?: number; rr?: number; time?: number }
  | { type: 'funding'; deposit?: number; withdraw?: number; time?: number };

export interface Drawdown {
  max: number; // largest drop from a peak, in the series' own unit ($ or R)
  maxPercent: number; // deepest drop as a percentage; not necessarily the same drop as `max`
  active: number; // how far the series is below its latest peak now
  activePercent: number;
  activeMax: number; // deepest point of the drawdown still under way; 0 again once a new peak is reached
  activeMaxPercent: number;
  previousMax: number; // deepest point of the last drawdown that was fully recovered; 0 if there is none yet
  previousMaxPercent: number;
  tradesBelowPeak: number; // trades taken since the latest peak
  peakTime?: number; // when the latest peak was reached
  maxPercentAmount: number; // the drop, in the series' own unit, of the deepest-% drawdown: the same drop as `maxPercent`
  // The longest stretch below a peak that has ended (back to the peak again): most trades, then most time.
  // 0 trades when no stretch has ended yet. The one still under way is not in it (its length is open).
  longestTrades: number;
  longestMs: number; // from its peak to the event that got back to it; 0 when the times are unknown
}

// Tracks the drop from the running peak of a series. `base` is what the percentage is
// measured against, captured whenever the series is at its peak.
function createDrawdownTracker() {
  let peak = 0, peakBase = 0, peakTime: number | undefined, last = 0;
  let max = 0, maxPercent = 0, maxPercentAmount = 0, activeMax = 0, tradesBelowPeak = 0;
  let previousMax = 0, previousMaxPercent = 0;
  let longestTrades = 0, longestMs = 0;
  const dropTo = (value: number) => Math.round((peak - value) * 100) / 100;
  const percentOf = (dd: number) => (peakBase > 0 ? (dd / peakBase) * 100 : 0);
  return {
    update(value: number, base: number, time: number | undefined, isTrade: boolean) {
      last = value;
      if (value >= peak) {
        if (activeMax > 0) { previousMax = activeMax; previousMaxPercent = percentOf(activeMax); }
        if (tradesBelowPeak > 0) {
          const ms = time !== undefined && peakTime !== undefined ? Math.max(0, time - peakTime) : 0;
          if (tradesBelowPeak > longestTrades || (tradesBelowPeak === longestTrades && ms > longestMs)) {
            longestTrades = tradesBelowPeak; longestMs = ms;
          }
        }
        peak = value; peakBase = base; peakTime = time; tradesBelowPeak = 0; activeMax = 0;
      }
      else if (isTrade) tradesBelowPeak++;
      const dd = dropTo(value);
      max = Math.max(max, dd);
      activeMax = Math.max(activeMax, dd);
      if (percentOf(dd) > maxPercent) { maxPercent = percentOf(dd); maxPercentAmount = dd; }
    },
    result(): Drawdown {
      const active = dropTo(last);
      return {
        max, maxPercent, active, activePercent: percentOf(active),
        activeMax, activeMaxPercent: percentOf(activeMax), previousMax, previousMaxPercent, tradesBelowPeak, peakTime,
        maxPercentAmount, longestTrades, longestMs,
      };
    },
  };
}

// Drawdown of the trading result alone: deposits and withdrawals neither cause nor heal it.
// Events must be in chronological order.
// - usd: cumulative P&L in dollars; its percentages are of the account balance at the P&L peak
// - r:   cumulative R, which stays comparable whatever the account size
export function computePnlDrawdown(events: TimelineEvent[]) {
  const usd = createDrawdownTracker();
  const r = createDrawdownTracker();
  let runningBalance = 0, cumulativePnL = 0, cumulativeR = 0;

  for (const evt of events) {
    const isTrade = evt.type === 'trade';
    if (evt.type === 'funding') {
      runningBalance = subMoney(addMoney(runningBalance, evt.deposit), evt.withdraw);
    } else {
      const pnl = evt.profit || 0;
      runningBalance = addMoney(runningBalance, pnl);
      cumulativePnL = addMoney(cumulativePnL, pnl);
      // Rounded so that a sum of R values can return exactly to its earlier peak.
      cumulativeR = Math.round((cumulativeR + (evt.rr || 0)) * 1e6) / 1e6;
    }
    usd.update(cumulativePnL, runningBalance, evt.time, isTrade);
    r.update(cumulativeR, 0, evt.time, isTrade);
  }

  return { usd: usd.result(), r: r.result() };
}

export interface TradeSummary {
  totalTrades: number;
  wins: number;
  losses: number;
  bes: number;
  netProfit: number;
  grossProfit: number;
  grossLoss: number;
  sumBE: number;
  largestProfit: number;
  largestLoss: number;
  largestBE: number;
  avgWin: number;
  avgLoss: number;
  avgBE: number;
  winRate: number; // 0..1, BE trades excluded
  profitFactor: number;
  expectedPayoff: number;
  expectancyR: number; // average result of a trade, in R
  stdDev: number;
  sharpeRatio: number;
  netRR: number;
  avgTPRR: number;
  maxTPRR: number;
  avgSLRR: number;
  maxSLRR: number;
  maxConsWinCount: number;
  maxConsLossCount: number;
  maxConsWinAmt: number;
  maxConsLossAmt: number;
  countAtMaxWinAmt: number;
  countAtMaxLossAmt: number;
  avgConsWin: number;
  avgConsLoss: number;
}

// Trades must be in chronological order (oldest first) for the streak figures to be meaningful.
// BE trades do not break a winning or losing streak.
export function summarizeTrades(trades: StatTrade[]): TradeSummary {
  let wins = 0, losses = 0, bes = 0;
  // Gross profit and loss take in every trade, break-evens too, so that their difference is the
  // net profit. The averages below are of winning and losing trades only.
  let netProfit = 0, grossProfit = 0, grossLoss = 0, sumBE = 0;
  let sumWins = 0, sumLosses = 0;
  let largestProfit = 0, largestLoss = 0, largestBE = 0;
  let netRR = 0;
  let tpRRSum = 0, tpRRCount = 0, maxTPRR = 0;
  let slRRSum = 0, slRRCount = 0, maxSLRR = 0;

  let currentWinCount = 0, currentLossCount = 0;
  let currentWinAmt = 0, currentLossAmt = 0;
  let maxConsWinCount = 0, maxConsLossCount = 0;
  let maxConsWinAmt = 0, maxConsLossAmt = 0;
  let countAtMaxWinAmt = 0, countAtMaxLossAmt = 0;
  let winStreaks = 0, sumOfWinStreaks = 0;
  let lossStreaks = 0, sumOfLossStreaks = 0;

  const profits: number[] = [];

  for (const t of trades) {
    const pnl = t.profit || 0;
    const rr = t.rr || 0;
    netProfit = addMoney(netProfit, pnl);
    if (pnl > 0) grossProfit = addMoney(grossProfit, pnl);
    else grossLoss = addMoney(grossLoss, -pnl);
    netRR += rr;
    profits.push(pnl);

    const outcome = classifyTrade(t);

    if (outcome === 'be') {
      bes++;
      sumBE = addMoney(sumBE, pnl);
      if (Math.abs(pnl) > Math.abs(largestBE)) largestBE = pnl;
    } else if (outcome === 'win') {
      wins++;
      sumWins = addMoney(sumWins, pnl);
      if (pnl > largestProfit) largestProfit = pnl;
      if (rr > 0) {
        tpRRSum += rr;
        tpRRCount++;
        if (rr > maxTPRR) maxTPRR = rr;
      }

      currentWinCount++;
      currentWinAmt = addMoney(currentWinAmt, pnl);
      if (currentLossCount > 0) {
        lossStreaks++;
        sumOfLossStreaks += currentLossCount;
        currentLossCount = 0;
        currentLossAmt = 0;
      }
      if (currentWinCount > maxConsWinCount) maxConsWinCount = currentWinCount;
      if (currentWinAmt > maxConsWinAmt) {
        maxConsWinAmt = currentWinAmt;
        countAtMaxWinAmt = currentWinCount;
      }
    } else {
      losses++;
      sumLosses = addMoney(sumLosses, -pnl);
      if (pnl < largestLoss) largestLoss = pnl;
      if (rr < 0) {
        slRRSum += rr;
        slRRCount++;
        if (rr < maxSLRR) maxSLRR = rr;
      }

      currentLossCount++;
      currentLossAmt = addMoney(currentLossAmt, Math.abs(pnl));
      if (currentWinCount > 0) {
        winStreaks++;
        sumOfWinStreaks += currentWinCount;
        currentWinCount = 0;
        currentWinAmt = 0;
      }
      if (currentLossCount > maxConsLossCount) maxConsLossCount = currentLossCount;
      if (currentLossAmt > maxConsLossAmt) {
        maxConsLossAmt = currentLossAmt;
        countAtMaxLossAmt = currentLossCount;
      }
    }
  }

  if (currentWinCount > 0) { winStreaks++; sumOfWinStreaks += currentWinCount; }
  if (currentLossCount > 0) { lossStreaks++; sumOfLossStreaks += currentLossCount; }

  const totalTrades = trades.length;
  const expectedPayoff = totalTrades > 0 ? netProfit / totalTrades : 0;
  const avgLoss = losses > 0 ? sumLosses / losses : 0;
  const stdDev = calcStandardDeviation(profits, expectedPayoff);

  return {
    totalTrades, wins, losses, bes,
    netProfit, grossProfit, grossLoss, sumBE,
    largestProfit, largestLoss, largestBE,
    avgWin: wins > 0 ? sumWins / wins : 0,
    avgLoss,
    avgBE: bes > 0 ? sumBE / bes : 0,
    winRate: (wins + losses) > 0 ? wins / (wins + losses) : 0,
    profitFactor: calcProfitFactor(grossProfit, grossLoss),
    expectedPayoff,
    expectancyR: totalTrades > 0 ? netRR / totalTrades : 0,
    stdDev,
    sharpeRatio: stdDev !== 0 ? expectedPayoff / stdDev : 0,
    netRR,
    avgTPRR: tpRRCount > 0 ? tpRRSum / tpRRCount : 0,
    maxTPRR,
    avgSLRR: slRRCount > 0 ? slRRSum / slRRCount : 0,
    maxSLRR,
    maxConsWinCount, maxConsLossCount,
    maxConsWinAmt, maxConsLossAmt,
    countAtMaxWinAmt, countAtMaxLossAmt,
    // To one decimal: a whole number hid the difference between runs of 1.0 and 1.4 trades.
    avgConsWin: winStreaks > 0 ? Math.round((sumOfWinStreaks / winStreaks) * 10) / 10 : 0,
    avgConsLoss: lossStreaks > 0 ? Math.round((sumOfLossStreaks / lossStreaks) * 10) / 10 : 0,
  };
}
