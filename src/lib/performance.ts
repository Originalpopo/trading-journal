// Everything the Performance page shows, computed from the trades and funding of the chosen
// filters. Kept free of app imports so it can be unit-tested with `node --test`.
import { classifyTrade, summarizeTrades, computePnlDrawdown, calcTimeWeightedReturn, isOnPlan, type StatTrade, type TimelineEvent } from './stats.ts';
import { addMoney, subMoney } from './money.ts';
import { formatDurationDetailed, calculateDurationInSeconds } from './utils.ts';
import { themeColor } from './themeColors.ts';
import { dayKey, tradingDayOf, tradingDayStartMs, DEFAULT_DAY_START_HOUR, type DayStart } from './dayNotes.ts';
import { weekKeyOfDay } from './weekNotes.ts';

export interface PerfTrade extends StatTrade {
  time: string;
  symbol?: string;
  side?: string;
  tf?: string;
  checklists?: string[];
  isOnPlan?: boolean;
  entryTime?: string;
  exitTime?: string;
  duration?: number;
}

export interface PerfFunding {
  time: string;
  deposit: number;
  withdraw: number;
}

export interface PerformanceFilters {
  selectedPeriod: string; // a year, 'ALL', or a recent stretch (RECENT_PERIODS)
  now?: number; // ms, for the recent stretches (default: now)
  dayStart?: DayStart; // when trading days start, for Today / Last day / Last week (default: DEFAULT_DAY_START_HOUR)
  selectedTfs: string[]; // empty = every timeframe
  selectedPlan: string; // 'ALL' | 'On Plan' | 'Off Plan'
  selectedMetric: string; // 'COUNT' | 'RR' | 'AVG_R' (R per trade) | 'PNL' | 'GAIN'
  // Whether a trade kept to the Risk per Trade set when it was entered (risk.ts riskKeptAt); counted when given.
  riskKept?: (t: PerfTrade) => 'within' | 'over' | 'unchecked';
}

export interface SideStats { trades: number; win: number; loss: number; pnl: number; rr: number; rrCount: number }
export type SideMatrix = Record<'BUY' | 'SELL', SideStats>;

// 'outside': a trade the TF or Plan filter leaves out. It still moves the real balance (so the balance every
// figure starts from is the account's own), but like money moved in or out it is neither a result nor a loss.
type PerfEvent =
  | { type: 'trade'; timeObj: Date; data: PerfTrade }
  | { type: 'funding'; timeObj: Date; data: PerfFunding }
  | { type: 'outside'; timeObj: Date; profit: number };

const emptySideMatrix = (): SideMatrix => ({
  BUY: { trades: 0, win: 0, loss: 0, pnl: 0, rr: 0, rrCount: 0 },
  SELL: { trades: 0, win: 0, loss: 0, pnl: 0, rr: 0, rrCount: 0 },
});

// The row a trade's timeframes go under in the Timeframe card and table: one TF as it is ("1m"), several joined
// largest first ("5m+1m"), none as 'none'. Each trade counts once, so the rows add up to the Net Profit.
const TF_ORDER = ['1h', '15m', '5m', '1m', '15s', '5s'];
export function tfKeyOf(tf: string | undefined): string {
  const tfs = Array.from(new Set((tf ?? '').split(',').map(s => s.trim()).filter(s => s && s !== 'none')));
  if (tfs.length === 0) return 'none';
  const rank = (x: string) => (TF_ORDER.includes(x) ? TF_ORDER.indexOf(x) : TF_ORDER.length);
  return tfs.sort((a, b) => rank(a) - rank(b)).join('+');
}

const byTotalPnl =(a: [string, SideMatrix], b: [string, SideMatrix]) => (b[1].BUY.pnl + b[1].SELL.pnl) - (a[1].BUY.pnl + a[1].SELL.pnl);

// The stretches up to now the page can show, besides a year or everything: months back from today.
export const RECENT_PERIODS = { LAST_1M: 1, LAST_3M: 3 } as const;
export const isRecentPeriod = (period: string): period is keyof typeof RECENT_PERIODS => period in RECENT_PERIODS;

// Trading days and weeks, counted like the Dashboard's Today's Target: a day starts at the hour set in
// Settings (dayNotes.ts), a week runs Sunday to Saturday (weekNotes.ts). Last day is the trading day before
// today, traded or not; Last week is the whole week before this one.
export const DAY_PERIODS = ['TODAY', 'LAST_DAY', 'LAST_WEEK'] as const;
export const isDayPeriod = (period: string): period is typeof DAY_PERIODS[number] => (DAY_PERIODS as readonly string[]).includes(period);
// Too short for a Month of Year chart to say anything.
export const isShortPeriod = (period: string) => isRecentPeriod(period) || isDayPeriod(period);

const daysBefore = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00`);
  return dayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() - n));
};

// Where a period starts and ends (ms; null = open). A year runs from 1 January's trading day to the next.
export function periodBounds(period: string, now: number, dayStart: DayStart = DEFAULT_DAY_START_HOUR): { start: number | null; end: number | null } {
  if (period === 'ALL') return { start: null, end: null };
  if (isRecentPeriod(period)) {
    const d = new Date(now);
    d.setMonth(d.getMonth() - RECENT_PERIODS[period]);
    return { start: d.getTime(), end: null };
  }
  if (isDayPeriod(period)) {
    const today = tradingDayOf(new Date(now), dayStart);
    const startOf = (day: string) => tradingDayStartMs(day, dayStart);
    if (period === 'TODAY') return { start: startOf(today), end: startOf(daysBefore(today, -1)) };
    if (period === 'LAST_DAY') return { start: startOf(daysBefore(today, 1)), end: startOf(today) };
    const thisWeek = weekKeyOfDay(today);
    return { start: startOf(daysBefore(thisWeek, 7)), end: startOf(thisWeek) };
  }
  // A year of trading days: from its 1 January's day start to the next one's, so a trade closed at 1am on
  // 1 January (days starting at 5am) stays in the year before, with the 31 December it belongs to.
  const year = parseInt(period);
  return { start: tradingDayStartMs(`${year}-01-01`, dayStart), end: tradingDayStartMs(`${year + 1}-01-01`, dayStart) };
}

export function computePerformance(trades: PerfTrade[], funding: PerfFunding[], filters: PerformanceFilters) {
  const { selectedPeriod, selectedTfs, selectedPlan, selectedMetric } = filters;
  const dayStart = filters.dayStart ?? DEFAULT_DAY_START_HOUR;
  const { start: periodStart, end: periodEnd } = periodBounds(selectedPeriod, filters.now ?? Date.now(), dayStart);
  const hours = Array.from({ length: 24 }, (_, i) => i);
  const hourStats: Record<number, number> = {}; const hourStatsPnL: Record<number, number> = {};
  const hourWins: Record<number, number> = {}; const hourLosses: Record<number, number> = {}; const hourBEs: Record<number, number> = {};
  hours.forEach(h => { hourStats[h] = 0; hourStatsPnL[h] = 0; hourWins[h] = 0; hourLosses[h] = 0; hourBEs[h] = 0; });
  // Gain (%) of the Hour and Day of Week charts: each trade's return on the balance just before it, compounded
  // within the bar. Time-weighted like Account Growth, so all the bars of a chart multiply out to it exactly.
  // (Not P&L over the first deposit: a small first deposit, $3.57 before $88 more, ran a bar to 785.99%.)
  const hourGrowth: Record<number, number> = {};
  hours.forEach(h => { hourGrowth[h] = 1; });
  const dowGrowth: Record<number, number> = { 0: 1, 1: 1, 2: 1, 3: 1, 4: 1, 5: 1, 6: 1 };

  const dowNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const dowStats: Record<number, number> = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 };
  const dowStatsPnL: Record<number, number> = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 };
  const dowWins: Record<number, number> = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 };
  const dowLosses: Record<number, number> = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 };
  const dowBEs: Record<number, number> = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 };

  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const moyStats: Record<number, number> = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0, 9: 0, 10: 0, 11: 0 };
  const moyStatsPnL: Record<number, number> = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0, 9: 0, 10: 0, 11: 0 };
  const moyWins: Record<number, number> = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0, 9: 0, 10: 0, 11: 0 };
  const moyLosses: Record<number, number> = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0, 9: 0, 10: 0, 11: 0 };
  const moyBEs: Record<number, number> = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0, 9: 0, 10: 0, 11: 0 };
  // Gain (%) of the Month chart: compounded per trade as the Hour and Day charts, so a deposit in the middle of a
  // month doesn't count as a gain, and on All the same month of different years compounds into one bar.
  const moyGrowth: Record<number, number> = {};
  const moyPnL: Record<number, number> = {};
  for (let i = 0; i < 12; i++) { moyGrowth[i] = 1; moyPnL[i] = 0; }

  const matrix: Record<string, SideMatrix> = {};
  const tfMatrix: Record<string, SideMatrix> = {};

  const allTimelineEvents: PerfEvent[] = [];
  trades.forEach(t => allTimelineEvents.push({ type: 'trade', timeObj: new Date(t.time.replace(' ', 'T')), data: t }));
  funding.forEach(f => allTimelineEvents.push({ type: 'funding', timeObj: new Date(f.time.replace(' ', 'T')), data: f }));
  allTimelineEvents.sort((a, b) => a.timeObj.getTime() - b.timeObj.getTime());

  const pastEvents: PerfEvent[] = [];
  const currentEvents: PerfEvent[] = [];

  allTimelineEvents.forEach(original => {
    let evt: PerfEvent = original;
    if (!isNaN(evt.timeObj.getTime()) && evt.timeObj.getTime() > 0) {
      if (evt.type === 'trade') {
        let kept = true;
        if (selectedTfs.length > 0) {
          const tfVal = evt.data.tf || 'none';
          const tradeTfs = tfVal.split(',').map((s: string) => s.trim());
          kept = tradeTfs.some((tf: string) => selectedTfs.includes(tf));
        }
        if (kept && selectedPlan !== 'ALL' && isOnPlan(evt.data) !== (selectedPlan === 'On Plan')) kept = false;
        if (!kept) evt = { type: 'outside', timeObj: evt.timeObj, profit: evt.data.profit || 0 };
      }

      // Before the period: only carried into the balance it starts with.
      const at = evt.timeObj.getTime();
      if (periodStart !== null && at < periodStart) {
        pastEvents.push(evt);
      } else if (periodEnd === null || at < periodEnd) {
        currentEvents.push(evt);
      }
    }
  });

  let carriedOverBalance = 0;
  pastEvents.forEach(evt => {
    if (evt.type === 'funding') {
      carriedOverBalance = subMoney(addMoney(carriedOverBalance, evt.data.deposit), evt.data.withdraw);
    } else if (evt.type === 'trade') {
      carriedOverBalance = addMoney(carriedOverBalance, evt.data.profit);
    } else {
      carriedOverBalance = addMoney(carriedOverBalance, evt.profit);
    }
  });

  let runningBalance = carriedOverBalance;
  // The trading result of the period on its own, to find how far it ever fell below its start.
  let periodPnl = 0;
  let lowestPeriodPnl = 0;

  const shouldAggregate = currentEvents.filter(evt => evt.type !== 'outside').length > 500;
  const dailyPerfPoints = new Map<string, { balance: number, pnl: number, timestamp: number, isFundingOnly: boolean }>();

  const perfBalanceData = [runningBalance];
  const perfBalanceLabels = ["Start"];
  const perfPnlData = [0];
  const perfPnlColors = ['transparent'];

  let tradeCount = 0;
  let longTrades = 0, longWon = 0, longLost = 0, longPnl = 0, longRr = 0;
  let shortTrades = 0, shortWon = 0, shortLost = 0, shortPnl = 0, shortRr = 0;
  // R of the winning and losing trades, for the average win and loss in R.
  let sumWinR = 0, winRCount = 0, sumLossR = 0, lossRCount = 0;

  let onPlanTrades = 0, onPlanPnL = 0;
  let offPlanTrades = 0, offPlanPnL = 0;
  let sumDurationWins = 0, countDurationWins = 0;
  let sumDurationLosses = 0, countDurationLosses = 0;

  const tfStats: Record<string, { trades: number; win: number; loss: number; be: number; pnl: number; rr: number }> = {
    '1h': { trades: 0, win: 0, loss: 0, be: 0, pnl: 0, rr: 0 },
    '15m': { trades: 0, win: 0, loss: 0, be: 0, pnl: 0, rr: 0 },
    '5m': { trades: 0, win: 0, loss: 0, be: 0, pnl: 0, rr: 0 },
    '1m': { trades: 0, win: 0, loss: 0, be: 0, pnl: 0, rr: 0 },
    '15s': { trades: 0, win: 0, loss: 0, be: 0, pnl: 0, rr: 0 },
    '5s': { trades: 0, win: 0, loss: 0, be: 0, pnl: 0, rr: 0 },
    'none': { trades: 0, win: 0, loss: 0, be: 0, pnl: 0, rr: 0 },
  };

  currentEvents.forEach((evt) => {
    if (evt.type === 'outside') {
      // Left out by the filter: the balance moves, with no point or bar of its own (the next one shows it).
      runningBalance = addMoney(runningBalance, evt.profit);
      return;
    }
    if (evt.type === 'funding') {
      runningBalance = subMoney(addMoney(runningBalance, evt.data.deposit), evt.data.withdraw);

      if (shouldAggregate) {
        const d = evt.timeObj;
        const dateKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        const existing = dailyPerfPoints.get(dateKey);
        if (existing) {
          existing.balance = runningBalance;
          existing.timestamp = evt.timeObj.getTime();
        } else {
          dailyPerfPoints.set(dateKey, { balance: runningBalance, pnl: 0, timestamp: evt.timeObj.getTime(), isFundingOnly: true });
        }
      } else {
        perfBalanceData.push(runningBalance);
        perfPnlData.push(0);
        perfPnlColors.push('transparent');

        let dateStr = "Funding";
        if (evt.data.time) {
          try { dateStr = evt.data.time.split(' ')[0]; } catch { }
        }
        perfBalanceLabels.push(dateStr);
      }
    } else if (evt.type === 'trade') {
      const t = evt.data;
      const entryTimeObj = new Date((t.entryTime || t.time).replace(' ', 'T'));
      const hr = entryTimeObj.getHours();
      const rrVal = t.rr || 0;
      const pnl = t.profit || 0;

      // This trade's growth factor on the balance before it (none while the balance is not above 0).
      const growth = runningBalance > 0 ? 1 + pnl / runningBalance : 1;

      const outcome = classifyTrade(t);
      const isBE = outcome === 'be';
      const isWin = outcome === 'win';
      const isLoss = outcome === 'loss';

      if (isOnPlan(t)) {
        onPlanTrades++;
        onPlanPnL = addMoney(onPlanPnL, pnl);
      } else {
        offPlanTrades++;
        offPlanPnL = addMoney(offPlanPnL, pnl);
      }

      if (isWin) {
        sumDurationWins += calculateDurationInSeconds(t);
        countDurationWins++;
      } else if (isLoss) {
        sumDurationLosses += calculateDurationInSeconds(t);
        countDurationLosses++;
      }

      if (t.side === 'BUY') {
        longTrades++;
        if (isWin) longWon++;
        if (isLoss) longLost++;
        longPnl = addMoney(longPnl, pnl);
        longRr += rrVal;
      } else if (t.side === 'SELL') {
        shortTrades++;
        if (isWin) shortWon++;
        if (isLoss) shortLost++;
        shortPnl = addMoney(shortPnl, pnl);
        shortRr += rrVal;
      }
      if (isWin) { sumWinR += rrVal; winRCount++; }
      else if (isLoss) { sumLossR += rrVal; lossRCount++; }

      // Once per trade, under its timeframe or its timeframes together, so the rows add up to the whole.
      const tfKey = tfKeyOf(t.tf);
      if (!tfStats[tfKey]) tfStats[tfKey] = { trades: 0, win: 0, loss: 0, be: 0, pnl: 0, rr: 0 };
      tfStats[tfKey].trades++;
      tfStats[tfKey].pnl = addMoney(tfStats[tfKey].pnl, pnl);
      tfStats[tfKey].rr += rrVal;
      if (isBE) tfStats[tfKey].be++;
      else if (isWin) tfStats[tfKey].win++;
      else tfStats[tfKey].loss++;

      if (!isNaN(hr)) {
        hourStats[hr] += rrVal;
        hourStatsPnL[hr] = addMoney(hourStatsPnL[hr], pnl);
        hourGrowth[hr] *= growth;
        if (isBE) {
          hourBEs[hr]++;
        } else {
          if (isWin) hourWins[hr]++;
          else hourLosses[hr]++;
        }
      }

      // Weekday and month: of the trading day the trade closed in, as the Calendar groups trades and as the
      // period filter picks them (a trade closed at 1am belongs to the evening before when days start at 5am).
      // The Hour chart above keeps the hour the trade was entered.
      const closedDay = isNaN(evt.timeObj.getTime()) ? null : new Date(`${tradingDayOf(evt.timeObj, dayStart)}T00:00:00`);
      if (closedDay) {
        const mMonth = closedDay.getMonth();
        const dDay = closedDay.getDay();

        moyGrowth[mMonth] *= growth;
        moyPnL[mMonth] = addMoney(moyPnL[mMonth], pnl);

        dowStats[dDay] += rrVal;
        dowStatsPnL[dDay] = addMoney(dowStatsPnL[dDay], pnl);
        dowGrowth[dDay] *= growth;
        moyStats[mMonth] += rrVal;
        moyStatsPnL[mMonth] = addMoney(moyStatsPnL[mMonth], pnl);

        if (isBE) {
          dowBEs[dDay]++;
          moyBEs[mMonth]++;
        } else {
          if (isWin) {
            dowWins[dDay]++;
            moyWins[mMonth]++;
          } else {
            dowLosses[dDay]++;
            moyLosses[mMonth]++;
          }
        }
      }

      const symbol = String(t.symbol);
      if (!matrix[symbol]) matrix[symbol] = emptySideMatrix();
      const side = t.side === 'BUY' || t.side === 'SELL' ? t.side : null;
      if (side) {
        const m = matrix[symbol][side];
        m.trades++;
        m.pnl = addMoney(m.pnl, pnl);
        if (!isBE) {
          if (isWin) m.win++;
          if (isLoss) m.loss++;
        }
        if (t.rr) { m.rr += t.rr; m.rrCount++; }

        if (!tfMatrix[tfKey]) tfMatrix[tfKey] = emptySideMatrix();
        const tm = tfMatrix[tfKey][side];
        tm.trades++;
        tm.pnl = addMoney(tm.pnl, pnl);
        if (!isBE) {
          if (isWin) tm.win++;
          if (isLoss) tm.loss++;
        }
        if (t.rr) { tm.rr += t.rr; tm.rrCount++; }
      }

      runningBalance = addMoney(runningBalance, pnl);
      periodPnl = addMoney(periodPnl, pnl);
      if (periodPnl < lowestPeriodPnl) lowestPeriodPnl = periodPnl;

      if (shouldAggregate) {
        const d = evt.timeObj;
        const dateKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        const existing = dailyPerfPoints.get(dateKey);
        if (existing) {
          existing.balance = runningBalance;
          existing.pnl = addMoney(existing.pnl, pnl);
          existing.timestamp = evt.timeObj.getTime();
          existing.isFundingOnly = false;
        } else {
          dailyPerfPoints.set(dateKey, { balance: runningBalance, pnl: pnl, timestamp: evt.timeObj.getTime(), isFundingOnly: false });
        }
      } else {
        perfBalanceData.push(runningBalance);
        perfPnlData.push(pnl);
        perfPnlColors.push(isBE ? themeColor('ink-disabled') : (pnl >= 0 ? themeColor('accent') : themeColor('loss')));

        tradeCount++;
        let dateStr = "Trade " + tradeCount;
        if (t.time) {
          try { dateStr = t.time.split(' ')[0]; } catch { }
        }
        perfBalanceLabels.push(dateStr);
      }
    }
  });

  if (shouldAggregate) {
    const sortedDaily = Array.from(dailyPerfPoints.entries()).sort((a, b) => a[1].timestamp - b[1].timestamp);
    sortedDaily.forEach(([, day]) => {
      perfBalanceData.push(day.balance);
      perfPnlData.push(day.pnl);
      if (day.isFundingOnly && day.pnl === 0) {
        perfPnlColors.push('transparent');
      } else if (day.pnl === 0) {
        perfPnlColors.push(themeColor('ink-disabled'));
      } else if (day.pnl > 0) {
        perfPnlColors.push(themeColor('accent'));
      } else {
        perfPnlColors.push(themeColor('loss'));
      }
      const d = new Date(day.timestamp);
      perfBalanceLabels.push(`${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear().toString().slice(-2)}`);
    });
  }


  const summary = summarizeTrades(currentEvents.flatMap(evt => (evt.type === 'trade' ? [evt.data] : [])));
  // How many trades of the period kept to the risk set, went over it, or can't be told.
  const riskKept = { within: 0, over: 0, unchecked: 0 };
  if (filters.riskKept) for (const evt of currentEvents) if (evt.type === 'trade') riskKept[filters.riskKept(evt.data)]++;
  const {
    netProfit, profitFactor, expectedPayoff, expectancyR, sharpeRatio, totalTrades,
    avgWin, avgLoss, avgBE, largestProfit, largestLoss, grossProfit, grossLoss,
    maxConsWinAmt, maxConsLossAmt, countAtMaxWinAmt, countAtMaxLossAmt, avgConsWin, avgConsLoss,
    maxConsWinCount, maxConsLossCount,
  } = summary;
  const profitTradesCount = summary.wins;
  const lossTradesCount = summary.losses;
  const beTradesCount = summary.bes;

  // The period as the account lived it: the balance carried in, then its trades and funding. A trade the
  // filter leaves out moves the balance as money in or out would, so it is neither a result nor a drawdown.
  const periodTimeline: TimelineEvent[] = [
    { type: 'funding', deposit: carriedOverBalance },
    ...currentEvents.map((evt): TimelineEvent => {
      if (evt.type === 'trade') return { type: 'trade', profit: evt.data.profit };
      if (evt.type === 'funding') return { type: 'funding', deposit: evt.data.deposit, withdraw: evt.data.withdraw };
      return evt.profit >= 0 ? { type: 'funding', deposit: evt.profit } : { type: 'funding', withdraw: -evt.profit };
    }),
  ];
  // Drawdown is measured on the trading result, as on the Dashboard: a withdrawal is not a loss and
  // a deposit does not heal one. The balance carried into the period is what the % is taken of.
  const drawdown = computePnlDrawdown(periodTimeline).usd;
  // Account Growth of the period, time-weighted as on the Dashboard: a deposit or withdrawal never moves
  // it. It starts from the balance carried into the period, so 'ALL' gives the Dashboard's figure.
  const accountGrowth = calcTimeWeightedReturn(periodTimeline);
  const maxDrawdownAmt = drawdown.max;
  const maxDrawdownPct = drawdown.maxPercent;
  // How far the result of the period ever stood below where it started.
  const absoluteDD = Math.max(0, -lowestPeriodPnl);
  const recoveryFactor = maxDrawdownAmt > 0 ? (netProfit / maxDrawdownAmt) : 0;

  const winPct = totalTrades > 0 ? (profitTradesCount / totalTrades) * 100 : 0;
  const lossPct = totalTrades > 0 ? (lossTradesCount / totalTrades) * 100 : 0;
  const bePct = totalTrades > 0 ? (beTradesCount / totalTrades) * 100 : 0;

  const mainWinRate = summary.winRate * 100;
  
  // Break-evens are left out, as in the main win rate.
  const longWinPct = longWon + longLost > 0 ? (longWon / (longWon + longLost)) * 100 : 0;
  const shortWinPct = shortWon + shortLost > 0 ? (shortWon / (shortWon + shortLost)) * 100 : 0;
  const avgWinR = winRCount > 0 ? sumWinR / winRCount : 0;
  const avgLossR = lossRCount > 0 ? sumLossR / lossRCount : 0; // below 0
  
  const totalPlanTrades = onPlanTrades + offPlanTrades;
  const onPlanPct = totalPlanTrades > 0 ? (onPlanTrades / totalPlanTrades) * 100 : 0;
  const offPlanPct = totalPlanTrades > 0 ? (offPlanTrades / totalPlanTrades) * 100 : 0;

  const holdWin = countDurationWins > 0 ? formatDurationDetailed(sumDurationWins / countDurationWins) : '-';
  const holdLoss = countDurationLosses > 0 ? formatDurationDetailed(sumDurationLosses / countDurationLosses) : '-';

  // Chart Data Generation
  // Trades in each hour, weekday and month: shown when a bar is pointed at, and what Avg R divides by. An
  // average says which hour pays per trade; a total also grows with how often that hour is traded.
  const hourCounts = hours.map(h => hourWins[h] + hourLosses[h] + hourBEs[h]);
  const avgR = (sum: number, count: number) => (count > 0 ? sum / count : 0);
  const hourlyDataArr = hours.map(h => selectedMetric === 'RR' ? hourStats[h] : selectedMetric === 'AVG_R' ? avgR(hourStats[h], hourCounts[h]) : selectedMetric === 'GAIN' ? (hourGrowth[h] - 1) * 100 : hourStatsPnL[h]);
  const hourlyColors = hourlyDataArr.map(v => v >= 0 ? themeColor('accent') : themeColor('loss'));
  const hourlyWinsArr = hours.map(h => hourWins[h]);
  const hourlyLossesArr = hours.map(h => hourLosses[h]);
  const hourlyBEsArr = hours.map(h => hourBEs[h]);
  const hourTraded = hours.map(h => hourStats[h] !== 0 || hourStatsPnL[h] !== 0 || hourWins[h] > 0 || hourLosses[h] > 0 || hourBEs[h] > 0);

  // Monday to Friday always, so the axis stays put; Saturday and Sunday only when traded (e.g. crypto).
  // A weekday with nothing in it has no bar (null).
  const isDayTraded = (k: number) => (selectedMetric === 'RR' || selectedMetric === 'AVG_R' ? dowStats[k] : dowStatsPnL[k]) !== 0 || dowWins[k] > 0 || dowLosses[k] > 0 || dowBEs[k] > 0;
  const activeDowKeys = dowNames.map((_, k) => k).filter(k => (k > 0 && k < 6) || isDayTraded(k));
  const activeDowNames = activeDowKeys.map(k => dowNames[k]);
  const dowTraded = activeDowKeys.map(isDayTraded);
  const activeDowCounts = activeDowKeys.map(k => dowWins[k] + dowLosses[k] + dowBEs[k]);
  const activeDowData = activeDowKeys.map((k, i): number | null => !isDayTraded(k) ? null : selectedMetric === 'RR' ? dowStats[k] : selectedMetric === 'AVG_R' ? avgR(dowStats[k], activeDowCounts[i]) : selectedMetric === 'GAIN' ? (dowGrowth[k] - 1) * 100 : dowStatsPnL[k]);
  const dowColors = activeDowData.map(v => (v ?? 0) >= 0 ? themeColor('accent') : themeColor('loss'));
  const activeDowWins = activeDowKeys.map(k => dowWins[k]);
  const activeDowLosses = activeDowKeys.map(k => dowLosses[k]);
  const activeDowBEs = activeDowKeys.map(k => dowBEs[k]);

  // All twelve months, so the axis is the same every year; a month with nothing in it has no bar (null).
  const activeMoyKeys = monthNames.map((_, k) => k);
  const isMonthTraded = (k: number) => (selectedMetric === 'RR' || selectedMetric === 'AVG_R' ? moyStats[k] : moyStatsPnL[k]) !== 0 || moyPnL[k] !== 0 || moyWins[k] > 0 || moyLosses[k] > 0 || moyBEs[k] > 0;
  const activeMoyNames = activeMoyKeys.map(k => monthNames[k]);
  const moyTraded = activeMoyKeys.map(isMonthTraded);
  const activeMoyCounts = activeMoyKeys.map(k => moyWins[k] + moyLosses[k] + moyBEs[k]);
  const moyRRData = activeMoyKeys.map((k, i): number | null => {
    if (!isMonthTraded(k)) return null;
    if (selectedMetric === 'RR') return moyStats[k];
    if (selectedMetric === 'AVG_R') return avgR(moyStats[k], activeMoyCounts[i]);
    if (selectedMetric === 'GAIN') return (moyGrowth[k] - 1) * 100;
    return moyStatsPnL[k];
  });
  const moyRRColors = moyRRData.map(v => (v ?? 0) >= 0 ? themeColor('accent') : themeColor('loss'));
  const activeMoyWins = activeMoyKeys.map(k => moyWins[k]);
  const activeMoyLosses = activeMoyKeys.map(k => moyLosses[k]);
  const activeMoyBEs = activeMoyKeys.map(k => moyBEs[k]);

  const matrixSorted = Object.entries(matrix).sort(byTotalPnl);
  const tfMatrixSorted = Object.entries(tfMatrix).sort(byTotalPnl);

  return {
    riskKept,
    tfStats, tfMatrixSorted,
    netProfit, accountGrowth, profitFactor, expectedPayoff, expectancyR, mainWinRate,
    totalTrades, winPct, lossPct, bePct, profitTradesCount, lossTradesCount, beTradesCount,
    longWinPct, shortWinPct, longTrades, shortTrades, longPnl, longRr, shortPnl, shortRr, avgWinR, avgLossR,
    onPlanPct, offPlanPct, onPlanPnL, offPlanPnL,
    avgWin, avgLoss, avgBE, holdWin, holdLoss,
    largestProfit, largestLoss, grossProfit, grossLoss, sharpeRatio,
    maxDrawdownAmt, absoluteDD, maxDrawdownPct, recoveryFactor,
    maxConsWinAmt, maxConsLossAmt, countAtMaxWinAmt, countAtMaxLossAmt,
    maxConsWinCount, maxConsLossCount,
    avgConsWin, avgConsLoss,
    perfBalanceLabels, perfBalanceData, perfPnlData, perfPnlColors,
    hourlyDataArr, hourlyColors, hourlyWinsArr, hourlyLossesArr, hourlyBEsArr, hourTraded, hourCounts,
    activeDowNames, dowTraded, activeDowData, dowColors, activeDowWins, activeDowLosses, activeDowBEs, activeDowCounts,
    activeMoyNames, moyTraded, moyRRData, moyRRColors, activeMoyWins, activeMoyLosses, activeMoyBEs, activeMoyCounts,
    matrixSorted,
    isAggregated: shouldAggregate
  };
}
