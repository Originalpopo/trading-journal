import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computePerformance, periodBounds, type PerfTrade, type PerformanceFilters } from './performance.ts';

const close = (actual: number, expected: number) =>
  assert.ok(Math.abs(actual - expected) < 1e-9, `expected ${expected}, got ${actual}`);

const funding = [
  { time: '2025-12-01 09:00:00', deposit: 50, withdraw: 0 },
  { time: '2026-01-02 09:00:00', deposit: 100, withdraw: 0 },
];

// One loss in 2025, then a win (Mon), a loss off plan (Tue) and a break-even (Tue) in 2026.
const trades: PerfTrade[] = [
  { time: '2025-12-30 12:00:00', profit: -2, risk: 1, rr: -2, symbol: 'XAUUSD', side: 'SELL', tf: '1m', isOnPlan: true, checklists: ['On Plan'] },
  { time: '2026-01-05 10:30:00', entryTime: '2026-01-05 10:00:00', profit: 3, risk: 1.5, rr: 2, symbol: 'XAUUSD', side: 'BUY', tf: '1m', isOnPlan: true, checklists: ['On Plan'] },
  { time: '2026-01-06 11:00:00', entryTime: '2026-01-06 10:50:00', profit: -1.5, risk: 1.5, rr: -1, symbol: 'XAUUSD', side: 'SELL', tf: '5m', isOnPlan: false, checklists: [] },
  { time: '2026-02-03 15:00:00', profit: 0.1, risk: 1.5, rr: 0.07, symbol: 'XAUUSD', side: 'BUY' },
];

const filters = (over: Partial<PerformanceFilters> = {}): PerformanceFilters =>
  ({ selectedPeriod: '2026', selectedTfs: [], selectedPlan: 'ALL', selectedMetric: 'PNL', ...over });

test('a year shows its own trades on top of the balance carried over', () => {
  const p = computePerformance(trades, funding, filters());
  assert.equal(p.totalTrades, 3);
  assert.equal(p.netProfit, 1.6);
  assert.deepEqual([p.profitTradesCount, p.lossTradesCount, p.beTradesCount], [1, 1, 1]);
  assert.equal(p.mainWinRate, 50);
  assert.deepEqual(p.perfBalanceData, [48, 148, 151, 149.5, 149.6]);
  assert.deepEqual(p.perfPnlData, [0, 0, 3, -1.5, 0.1]);
  // A month of trading is drawn a day a point (each trade here on a day of its own).
  assert.deepEqual(p.perfBalanceLabels, ['Start', '2/1/26', '5/1/26', '6/1/26', '3/2/26']);
  assert.equal(p.chartBucket, 'day');
});

test('all years start from zero', () => {
  const p = computePerformance(trades, funding, filters({ selectedPeriod: 'ALL' }));
  assert.equal(p.totalTrades, 4);
  assert.equal(p.netProfit, -0.4);
  assert.deepEqual(p.perfBalanceData.slice(0, 3), [0, 50, 48]);
});

test('the last month shows its own trades on top of the balance before it, across a year end too', () => {
  const now = new Date('2026-02-04T12:00:00').getTime();
  const p = computePerformance(trades, funding, filters({ selectedPeriod: 'LAST_1M', now }));
  // From 4 January: the win, the off-plan loss and the break-even; everything before is the starting balance.
  assert.equal(p.totalTrades, 3);
  assert.equal(p.netProfit, 1.6);
  assert.equal(p.perfBalanceData[0], 148);
  const quarter = computePerformance(trades, funding, filters({ selectedPeriod: 'LAST_3M', now }));
  // From 4 November 2025: the December deposit and the loss of 30 December as well.
  assert.equal(quarter.totalTrades, 4);
  assert.equal(quarter.perfBalanceData[0], 0);
});

test('Today, Last day and Last week count trading days from the day-start hour, like the Dashboard target', () => {
  const ms = (t: string) => new Date(t).getTime();
  // Friday 13 Nov 2026 at 03:00: before 05:00 it is still Thursday's trading day.
  const early = ms('2026-11-13T03:00:00');
  assert.deepEqual(periodBounds('TODAY', early, 5), { start: ms('2026-11-12T05:00:00'), end: ms('2026-11-13T05:00:00') });
  assert.deepEqual(periodBounds('LAST_DAY', early, 5), { start: ms('2026-11-11T05:00:00'), end: ms('2026-11-12T05:00:00') });
  const noon = ms('2026-11-13T12:00:00');
  assert.deepEqual(periodBounds('TODAY', noon, 5), { start: ms('2026-11-13T05:00:00'), end: ms('2026-11-14T05:00:00') });
  // Last day is the day before, traded or not: on a Monday it is Sunday.
  assert.deepEqual(periodBounds('LAST_DAY', ms('2026-11-16T12:00:00'), 5), { start: ms('2026-11-15T05:00:00'), end: ms('2026-11-16T05:00:00') });
  // Last week: the Sunday-to-Saturday week before this one.
  assert.deepEqual(periodBounds('LAST_WEEK', noon, 5), { start: ms('2026-11-01T05:00:00'), end: ms('2026-11-08T05:00:00') });
  // On Sunday before 05:00 it is still Saturday, so this week has not turned over yet.
  assert.deepEqual(periodBounds('LAST_WEEK', ms('2026-11-15T04:00:00'), 5), { start: ms('2026-11-01T05:00:00'), end: ms('2026-11-08T05:00:00') });
  // The hour each day started at (a changed setting) is used for each edge.
  const changed = (day: string) => (day >= '2026-11-13' ? 4 : 5);
  assert.deepEqual(periodBounds('LAST_DAY', noon, changed), { start: ms('2026-11-12T05:00:00'), end: ms('2026-11-13T04:00:00') });
});

test('Last day shows only that trading day on top of the balance before it', () => {
  const now = new Date('2026-01-06T12:00:00').getTime();
  const p = computePerformance(trades, funding, filters({ selectedPeriod: 'LAST_DAY', now, dayStart: 5 }));
  assert.equal(p.totalTrades, 1);
  assert.equal(p.netProfit, 3);
  assert.equal(p.perfBalanceData[0], 148);
  const today = computePerformance(trades, funding, filters({ selectedPeriod: 'TODAY', now, dayStart: 5 }));
  assert.equal(today.totalTrades, 1);
  assert.equal(today.netProfit, -1.5);
  assert.equal(today.perfBalanceData[0], 151);
});

test('drawdown is the drop of the trading result from its peak', () => {
  const p = computePerformance(trades, funding, filters());
  assert.equal(p.maxDrawdownAmt, 1.5);
  close(p.maxDrawdownPct, (1.5 / 151) * 100);
  assert.equal(p.absoluteDD, 0);
  close(p.recoveryFactor, 1.6 / 1.5);
});

test('discipline splits trades and P&L into on plan and off plan', () => {
  const p = computePerformance(trades, funding, filters());
  close(p.onPlanPct, (2 / 3) * 100);
  close(p.offPlanPct, (1 / 3) * 100);
  assert.equal(p.onPlanPnL, 3.1);
  assert.equal(p.offPlanPnL, -1.5);
});

test('the plan filter keeps one side only, and the two sides add up to the whole', () => {
  const on = computePerformance(trades, funding, filters({ selectedPlan: 'On Plan' }));
  const off = computePerformance(trades, funding, filters({ selectedPlan: 'Off Plan' }));
  assert.deepEqual([on.totalTrades, on.netProfit], [2, 3.1]);
  assert.deepEqual([off.totalTrades, off.netProfit], [1, -1.5]);
  assert.equal(off.offPlanPct, 100);
});

test('the timeframe filter matches any of the chosen timeframes; no timeframe is "none"', () => {
  assert.equal(computePerformance(trades, funding, filters({ selectedTfs: ['5m'] })).netProfit, -1.5);
  assert.equal(computePerformance(trades, funding, filters({ selectedTfs: ['none'] })).netProfit, 0.1);
  assert.equal(computePerformance(trades, funding, filters({ selectedTfs: ['5m', 'none'] })).totalTrades, 2);
});

test('a trade left out by a filter still moves the real balance, but is no result and no drawdown', () => {
  // $100; 1m +10 (10% of 100); 5m -20 (left out); 1m +8 on the real $90 left (8.89%).
  const fund = [{ time: '2026-03-02 09:00:00', deposit: 100, withdraw: 0 }];
  const ts: PerfTrade[] = [
    { time: '2026-03-03 10:00:00', profit: 10, risk: 1, rr: 1, symbol: 'XAUUSD', side: 'BUY', tf: '1m' },
    { time: '2026-03-03 11:00:00', profit: -20, risk: 1, rr: -2, symbol: 'XAUUSD', side: 'BUY', tf: '5m' },
    { time: '2026-03-03 12:00:00', profit: 8, risk: 1, rr: 1, symbol: 'XAUUSD', side: 'BUY', tf: '1m' },
  ];
  const p = computePerformance(ts, fund, filters({ selectedPeriod: 'ALL', selectedTfs: ['1m'], selectedMetric: 'GAIN' }));
  assert.deepEqual([p.totalTrades, p.netProfit], [2, 18]);
  // The balance line is the account's own: 100, 110, then 98 (the -20 in between shows in the next point).
  assert.deepEqual(p.perfBalanceData, [0, 100, 110, 98]);
  close(p.accountGrowth, (1.1 * (98 / 90) - 1) * 100);
  assert.equal(p.maxDrawdownAmt, 0);
  // Each kept trade's % is of the real balance before it.
  close(p.hourlyDataArr[12], (8 / 90) * 100);
});

test('a trade left out before the period still counts in the balance the period starts with', () => {
  const p = computePerformance(trades, funding, filters({ selectedTfs: ['5m'] }));
  // The 2025 -2 trade (1m) is left out, yet the balance carried into 2026 is still the real 48.
  assert.equal(p.perfBalanceData[0], 48);
});

test('weekday and month are the trading day the trade closed in; the hour is when it was entered', () => {
  // Entered Tue 1 Dec 23:21, closed Wed 2 Dec 00:59; trading days start at 5am, so it is Tuesday's trade.
  const ts: PerfTrade[] = [
    { time: '2026-12-02 00:59:00', entryTime: '2026-12-01 23:21:00', profit: 1, risk: 1, rr: 1, symbol: 'XAUUSD', side: 'BUY' },
  ];
  const p = computePerformance(ts, [], filters({ selectedPeriod: 'ALL', dayStart: 5 }));
  const tue = p.activeDowNames.indexOf('Tue'), wed = p.activeDowNames.indexOf('Wed');
  assert.deepEqual([p.activeDowCounts[tue], p.activeDowCounts[wed]], [1, 0]);
  assert.equal(p.hourCounts[23], 1);
  // With days starting at midnight it is Wednesday's.
  const midnight = computePerformance(ts, [], filters({ selectedPeriod: 'ALL', dayStart: 0 }));
  assert.equal(midnight.activeDowCounts[midnight.activeDowNames.indexOf('Wed')], 1);
});

test('a trade closed at 1am on 1 January belongs to the year before, in its December', () => {
  const ts: PerfTrade[] = [
    { time: '2027-01-01 01:00:00', entryTime: '2026-12-31 22:00:00', profit: 2, risk: 1, rr: 2, symbol: 'XAUUSD', side: 'BUY' },
  ];
  const y2026 = computePerformance(ts, [], filters({ selectedPeriod: '2026', dayStart: 5, selectedMetric: 'RR' }));
  assert.equal(y2026.totalTrades, 1);
  assert.equal(y2026.moyRRData[11], 2);
  assert.equal(computePerformance(ts, [], filters({ selectedPeriod: '2027', dayStart: 5 })).totalTrades, 0);
});

test('timeframe rows: a trade with several timeframes counts once, under them together; the rows add up', () => {
  const ts: PerfTrade[] = [
    { time: '2026-03-03 10:00:00', profit: 4, risk: 1, rr: 1, symbol: 'XAUUSD', side: 'BUY', tf: '1m, 5m' },
    { time: '2026-03-03 11:00:00', profit: -1, risk: 1, rr: -1, symbol: 'XAUUSD', side: 'BUY', tf: '1m' },
    { time: '2026-03-03 12:00:00', profit: 2, risk: 1, rr: 1, symbol: 'XAUUSD', side: 'SELL' },
  ];
  const p = computePerformance(ts, [], filters({ selectedPeriod: 'ALL' }));
  assert.deepEqual([p.tfStats['5m+1m'].trades, p.tfStats['1m'].trades, p.tfStats['none'].trades, p.tfStats['5m'].trades], [1, 1, 1, 0]);
  const rows = Object.values(p.tfStats).reduce((sum, s) => sum + s.pnl, 0);
  assert.equal(rows, p.netProfit);
  assert.deepEqual(p.tfMatrixSorted.map(([tf]) => tf), ['5m+1m', 'none', '1m']);
});

test('direction, timeframe and hold time', () => {
  const p = computePerformance(trades, funding, filters());
  // Of the two buys one won and one broke even; break-evens are left out of the win rate.
  assert.deepEqual([p.longTrades, p.longWinPct, p.shortTrades, p.shortWinPct], [2, 100, 1, 0]);
  assert.deepEqual([p.tfStats['1m'].pnl, p.tfStats['5m'].pnl, p.tfStats['none'].pnl], [3, -1.5, 0.1]);
  assert.deepEqual([p.holdWin, p.holdLoss], ['30m', '10m']);
});

test('buy/sell tables add up per symbol and sort timeframes by P&L', () => {
  const p = computePerformance(trades, funding, filters());
  assert.equal(p.matrixSorted.length, 1);
  const [symbol, m] = p.matrixSorted[0];
  assert.equal(symbol, 'XAUUSD');
  assert.deepEqual([m.BUY.trades, m.BUY.win, m.BUY.loss, m.BUY.pnl], [2, 1, 0, 3.1]);
  assert.deepEqual([m.SELL.trades, m.SELL.win, m.SELL.loss, m.SELL.pnl], [1, 0, 1, -1.5]);
  assert.deepEqual(p.tfMatrixSorted.map(([tf]) => tf), ['1m', 'none', '5m']);
});

test('hour, weekday and month charts follow the entry time', () => {
  const p = computePerformance(trades, funding, filters());
  assert.equal(p.hourlyDataArr[10], 1.5);
  assert.equal(p.hourlyDataArr[15], 0.1);
  assert.deepEqual(p.hourTraded.flatMap((t, h) => t ? [h] : []), [10, 15]);
  // Monday to Friday always; untraded days have no bar.
  assert.deepEqual(p.activeDowNames, ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']);
  assert.deepEqual(p.activeDowData, [3, -1.4, null, null, null]);
  assert.deepEqual(p.dowTraded, [true, true, false, false, false]);
  // Every month is on the axis; untraded ones have no bar.
  assert.deepEqual(p.activeMoyNames, ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);
  assert.deepEqual(p.moyRRData, [1.5, 0.1, ...Array(10).fill(null)]);
  assert.deepEqual(p.moyTraded, [true, true, ...Array(10).fill(false)]);
  const pad = (a: number[]) => [...a, ...Array(10).fill(0)];
  assert.deepEqual([p.activeMoyWins, p.activeMoyLosses, p.activeMoyBEs], [pad([1, 0]), pad([1, 0]), pad([0, 1])]);
});

test('monthly gain is measured against the balance the month started with', () => {
  const p = computePerformance(trades, funding, filters({ selectedMetric: 'GAIN' }));
  close(p.moyRRData[0]!, (1.5 / 148) * 100);
  close(p.moyRRData[1]!, (0.1 / 149.5) * 100);
});

test('hour and weekday gain: each trade against the balance just before it, not the first deposit', () => {
  // A $3.57 first deposit, then $88 more before any trade (as the real account began).
  const fund = [
    { time: '2026-03-02 09:00:00', deposit: 3.57, withdraw: 0 },
    { time: '2026-03-02 09:30:00', deposit: 88, withdraw: 0 },
  ];
  const ts: PerfTrade[] = [
    { time: '2026-03-03 10:05:00', entryTime: '2026-03-03 10:00:00', profit: 9.16, risk: 1, rr: 1, symbol: 'XAUUSD', side: 'BUY' },
    { time: '2026-03-03 10:35:00', entryTime: '2026-03-03 10:30:00', profit: -2, risk: 1, rr: -1, symbol: 'XAUUSD', side: 'BUY' },
  ];
  const p = computePerformance(ts, fund, filters({ selectedPeriod: 'ALL', selectedMetric: 'GAIN' }));
  // Compounded in the bar: $91.57 to $98.73, about +7.8%, not 256% of the $3.57.
  const expected = ((1 + 9.16 / 91.57) * (1 - 2 / 100.73) - 1) * 100;
  close(p.hourlyDataArr[10], expected);
  const tue = p.activeDowNames.indexOf('Tue');
  close(p.activeDowData[tue]!, expected);
});

test('monthly gain: a deposit in the middle of the month is not a gain', () => {
  // $100, +$10 (10%), then $100 more is deposited, then +$21 on $210 (10%): the month is +21%, not 31% of $100.
  const fund = [
    { time: '2026-03-01 09:00:00', deposit: 100, withdraw: 0 },
    { time: '2026-03-10 09:00:00', deposit: 100, withdraw: 0 },
  ];
  const ts: PerfTrade[] = [
    { time: '2026-03-05 10:00:00', profit: 10, risk: 1, rr: 1, symbol: 'XAUUSD', side: 'BUY' },
    { time: '2026-03-12 10:00:00', profit: 21, risk: 1, rr: 1, symbol: 'XAUUSD', side: 'BUY' },
  ];
  const p = computePerformance(ts, fund, filters({ selectedMetric: 'GAIN' }));
  close(p.moyRRData[2]!, 21);
});

test('monthly gain on All: every month of every year is a bar of its own, and all of them multiply out to Account Growth', () => {
  const fund = [{ time: '2025-03-01 09:00:00', deposit: 100, withdraw: 0 }];
  const ts: PerfTrade[] = [
    { time: '2025-03-05 10:00:00', profit: 10, risk: 1, rr: 1, symbol: 'XAUUSD', side: 'BUY' },
    { time: '2026-03-05 10:00:00', profit: -11, risk: 1, rr: -1, symbol: 'XAUUSD', side: 'BUY' },
  ];
  const p = computePerformance(ts, fund, filters({ selectedPeriod: 'ALL', selectedMetric: 'GAIN' }));
  // Twelve months of 2025, then twelve of 2026, each named with its year.
  assert.equal(p.activeMoyNames.length, 24);
  assert.deepEqual([p.activeMoyNames[0], p.activeMoyNames[2], p.activeMoyNames[14]], ['Jan 25', 'Mar 25', 'Mar 26']);
  // March 2025 +10%, March 2026 -10%: 1.1 × 0.9 = 0.99, so -1% in all.
  close(p.moyRRData[2]!, 10);
  close(p.moyRRData[14]!, -10);
  assert.deepEqual(p.moyTraded.map((t, i) => (t ? i : -1)).filter(i => i >= 0), [2, 14]);
  const product = p.moyRRData.reduce<number>((acc, v) => acc * (1 + (v ?? 0) / 100), 1);
  close((product - 1) * 100, p.accountGrowth);
  close(p.accountGrowth, -1);
});

test('hour and weekday gain: all the bars multiply out to Account Growth', () => {
  const p = computePerformance(trades, funding, filters({ selectedMetric: 'GAIN' }));
  const product = (bars: (number | null)[]) => bars.reduce<number>((acc, v) => acc * (1 + (v ?? 0) / 100), 1);
  close((product(p.hourlyDataArr) - 1) * 100, p.accountGrowth);
  close((product(p.activeDowData) - 1) * 100, p.accountGrowth);
  close((product(p.moyRRData) - 1) * 100, p.accountGrowth);
});

test('more than 500 events are drawn one point per day', () => {
  const many: PerfTrade[] = Array.from({ length: 501 }, (_, i) => ({
    time: `2026-03-0${i < 300 ? 2 : 3} 10:00:00`, profit: 0.01, risk: 1, rr: 0.01, symbol: 'XAUUSD', side: 'BUY',
  }));
  const p = computePerformance(many, [], filters());
  assert.equal(p.chartBucket, 'day');
  assert.deepEqual(p.perfBalanceData, [0, 3, 5.01]);
  assert.deepEqual(p.perfPnlData, [0, 3, 2.01]);
  assert.deepEqual(p.perfBalanceLabels, ['Start', '2/3/26', '3/3/26']);
  assert.equal(p.netProfit, 5.01);
});

test('a withdrawal is not a drawdown, and a deposit does not hide one', () => {
  const t = (time: string, profit: number) => ({ time, profit, risk: 1, rr: profit, symbol: 'XAUUSD', side: 'BUY' });
  const p = computePerformance(
    [t('2026-01-02 10:00:00', 10), t('2026-01-04 10:00:00', -4), t('2026-01-06 10:00:00', -3)],
    [
      { time: '2026-01-01 09:00:00', deposit: 100, withdraw: 0 },
      { time: '2026-01-03 09:00:00', deposit: 0, withdraw: 50 }, // taking money out loses nothing
      { time: '2026-01-05 09:00:00', deposit: 500, withdraw: 0 }, // topping up recovers nothing
    ],
    filters({ selectedPeriod: 'ALL' }),
  );
  assert.equal(p.maxDrawdownAmt, 7);
  assert.equal(p.absoluteDD, 0);
});

test('absolute drawdown is how far the result fell below where the period started', () => {
  const t = (time: string, profit: number) => ({ time, profit, risk: 1, rr: profit, symbol: 'XAUUSD', side: 'BUY' });
  const p = computePerformance(
    [t('2026-01-02 10:00:00', -2), t('2026-01-03 10:00:00', -1.5), t('2026-01-04 10:00:00', 9)],
    [{ time: '2026-01-01 09:00:00', deposit: 25, withdraw: 0 }],
    filters({ selectedPeriod: 'ALL' }),
  );
  assert.equal(p.absoluteDD, 3.5); // not the whole 25 deposited
});

test('a weekend day joins the weekday chart only when it was traded', () => {
  const weekend: PerfTrade = { time: '2026-01-10 12:00:00', profit: 2, risk: 1, rr: 2, symbol: 'BTCUSD', side: 'BUY' }; // Saturday
  const p = computePerformance([...trades, weekend], funding, filters());
  assert.deepEqual(p.activeDowNames, ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
  assert.deepEqual(p.activeDowData.slice(-1), [2]);
});

test('Avg R is the R per trade of each hour, weekday and month, and each bar knows its trade count', () => {
  const p = computePerformance(trades, funding, filters({ selectedMetric: 'AVG_R' }));
  // 10:00 holds a 2 R win and a 1 R loss; 15:00 a single 0.07 R break-even.
  close(p.hourlyDataArr[10], 0.5);
  close(p.hourlyDataArr[15], 0.07);
  assert.equal(p.hourlyDataArr[9], 0);
  assert.equal(p.hourCounts[10], 2);
  assert.equal(p.hourCounts[15], 1);
  // Monday: the win alone; Tuesday: the loss and the break-even.
  close(p.activeDowData[0]!, 2);
  close(p.activeDowData[1]!, -0.465);
  assert.deepEqual(p.activeDowCounts, [1, 2, 0, 0, 0]);
  close(p.moyRRData[0]!, 0.5);
  close(p.moyRRData[1]!, 0.07);
  assert.deepEqual(p.activeMoyCounts.slice(0, 3), [2, 1, 0]);
});

test('Buy and Sell carry their P&L and R, and wins and losses their average R', () => {
  const p = computePerformance(trades, funding, filters());
  assert.equal(p.longPnl, 3.1);
  close(p.longRr, 2.07);
  assert.equal(p.shortPnl, -1.5);
  close(p.shortRr, -1);
  // The break-even is in neither average.
  close(p.avgWinR, 2);
  close(p.avgLossR, -1);
});

test('account growth is time-weighted from the balance carried into the period; all years match the Dashboard', () => {
  // 2026 starts from 48; the deposit of 100 does not move it; then 148 grows to 149.6.
  close(computePerformance(trades, funding, filters()).accountGrowth, (149.6 / 148 - 1) * 100);
  // All years: 50 falls to 48, then 148 grows to 149.6.
  close(computePerformance(trades, funding, filters({ selectedPeriod: 'ALL' })).accountGrowth, (48 / 50 * 149.6 / 148 - 1) * 100);
});

test('a year of trading is drawn a week a point: each week its P&L, ending at its balance', () => {
  const t = (time: string, profit: number): PerfTrade => ({ time, profit, risk: 1, rr: profit, symbol: 'XAUUSD', side: 'BUY' });
  const fund = [{ time: '2026-01-02 09:00:00', deposit: 100, withdraw: 0 }];
  // Sunday 4 January to Saturday 10 January is one week; 12 January the next; 1 June far later.
  const ts = [t('2026-01-05 10:00:00', 2), t('2026-01-09 10:00:00', -0.5), t('2026-01-12 10:00:00', 1), t('2026-06-01 10:00:00', 3)];
  const p = computePerformance(ts, fund, filters());
  assert.equal(p.chartBucket, 'week');
  assert.deepEqual(p.perfBalanceLabels, ['Start', '28/12/25 – 3/1/26', '4/1/26 – 10/1/26', '11/1/26 – 17/1/26', '31/5/26 – 6/6/26']);
  assert.deepEqual(p.perfPnlData, [0, 0, 1.5, 1, 3]);
  assert.deepEqual(p.perfBalanceData, [0, 100, 101.5, 102.5, 105.5]);
  // The figures are those of the trades, however they are drawn.
  assert.equal(p.netProfit, 5.5);
});

test('a single year shows its months without the year', () => {
  const p = computePerformance(trades, funding, filters());
  assert.equal(p.activeMoyNames[0], 'Jan');
  assert.equal(p.activeMoyNames.length, 12);
});
