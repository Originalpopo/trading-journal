// Trading discipline, read from the trades' On Plan mark and the rules ticked in the day notes.
// Kept free of app imports so it can be unit-tested with `node --test`.
import { isOnPlan } from './stats.ts';
import { toCents, fromCents } from './money.ts';
import { dayKeyOfTime, type DayStart } from './dayNotes.ts';

// One of the user's own trading rules. The id never changes, so renaming a rule keeps its history.
export interface DisciplineRule {
  id: string;
  name: string;
}

// Offered in Settings as one-click starting points; the user's own list is what counts. Rules for a whole
// day only: a mistake within one trade is an Off Plan reason (offPlan.ts).
export const SUGGESTED_RULES = [
  'เทรดแก้แค้น',
  'เทรดเกินจำนวนที่ตั้งไว้',
  'ไม่ทำ routine ก่อนเทรด',
  'เทรดตอนอารมณ์ไม่พร้อม',
];

interface PlanTrade {
  time: string; // close time; a trade belongs to the trading day it closed in, as on the Calendar
  profit?: number;
  rr?: number;
  checklists?: string[];
  isOnPlan?: boolean;
}

interface RuleNote {
  date: string; // "YYYY-MM-DD"
  brokenRules?: string[]; // rule ids
}

export interface PlanSide {
  count: number;
  pnl: number;
  rr: number;
}

// What trading on plan and off plan each came to, from `from` (a "YYYY-MM-DD" trading day, inclusive) on.
// `startHour`: when a trading day starts (dayNotes.ts).
export function planCost(trades: PlanTrade[], startHour: DayStart, from?: string): { onPlan: PlanSide; offPlan: PlanSide } {
  const sides = { onPlan: { count: 0, cents: 0, rr: 0 }, offPlan: { count: 0, cents: 0, rr: 0 } };
  for (const t of trades) {
    const day = dayKeyOfTime(t.time, startHour);
    if (!day || (from && day < from)) continue;
    const side = isOnPlan(t) ? sides.onPlan : sides.offPlan;
    side.count++;
    side.cents += toCents(t.profit);
    side.rr += t.rr || 0;
  }
  const out = (s: typeof sides.onPlan): PlanSide => ({ count: s.count, pnl: fromCents(s.cents), rr: s.rr });
  return { onPlan: out(sides.onPlan), offPlan: out(sides.offPlan) };
}

// How often each rule was broken from `from` on, most broken first. Rules never broken are left out;
// ids of rules since deleted are skipped.
export function ruleCounts(notes: RuleNote[], rules: DisciplineRule[], from?: string): { rule: DisciplineRule; count: number }[] {
  const counts = new Map<string, number>();
  for (const n of notes) {
    if (from && n.date < from) continue;
    for (const id of new Set(n.brokenRules ?? [])) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return rules
    .map(rule => ({ rule, count: counts.get(rule.id) ?? 0 }))
    .filter(r => r.count > 0)
    .sort((a, b) => b.count - a.count);
}

export type DayDiscipline = 'clean' | 'broken';

// A day is broken when it had an off-plan trade, its note ticks a broken rule, or it is in
// `alsoBroken` (a trade entered after the daily target, see dailyTarget.ts); clean when it had trades
// that were all on plan. Days with neither are left out: a day off is not a lapse.
export function disciplineByDay(trades: PlanTrade[], notes: RuleNote[], startHour: DayStart, alsoBroken?: Set<string>): Map<string, DayDiscipline> {
  const days = new Map<string, DayDiscipline>();
  for (const t of trades) {
    const day = dayKeyOfTime(t.time, startHour);
    if (!day) continue;
    if (!isOnPlan(t)) days.set(day, 'broken');
    else if (!days.has(day)) days.set(day, 'clean');
  }
  for (const n of notes) if ((n.brokenRules ?? []).length > 0) days.set(n.date, 'broken');
  for (const day of alsoBroken ?? []) days.set(day, 'broken');
  return days;
}

// Clean trading days in a row: `current` counts back from the latest day, `best` is the longest run, `previous` the
// longest run before the current one (the record the current run is up against; 0 when there was none).
export function disciplineStreak(trades: PlanTrade[], notes: RuleNote[], startHour: DayStart, alsoBroken?: Set<string>): { current: number; best: number; previous: number } {
  const ordered = [...disciplineByDay(trades, notes, startHour, alsoBroken).entries()].sort(([a], [b]) => a.localeCompare(b));
  let run = 0, best = 0, previous = 0;
  for (const [, state] of ordered) {
    if (state === 'clean') run++;
    else { previous = Math.max(previous, run); run = 0; }
    best = Math.max(best, run);
  }
  return { current: run, best, previous };
}

// On-plan trades in a row, in the order they closed: `current` counts back from the latest trade, `best` is the
// longest run. Only the trade's own On Plan mark counts; a rule broken in a day note ends the day streak above.
export function onPlanTradeStreak(trades: PlanTrade[]): { current: number; best: number } {
  const ordered = [...trades].sort((a, b) => a.time.localeCompare(b.time));
  let run = 0, best = 0;
  for (const t of ordered) {
    run = isOnPlan(t) ? run + 1 : 0;
    best = Math.max(best, run);
  }
  return { current: run, best };
}
