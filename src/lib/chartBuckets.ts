// How finely a time chart draws its points: one per trade, or one per day, week or month. Chosen by how long a
// stretch the points cover, so each range reads well: Today and 1W trade by trade, 1M and 3M a day a point, a
// year a week a point, longer than a year a month a point. A young account on All therefore draws as the short
// range it really is. Days, weeks and months are trading days (they start at the hour set in Settings), weeks
// run Sunday to Saturday, as on the Calendar.
// Kept free of app imports so it can be unit-tested with `node --test`.
import { tradingDayOf, type DayStart } from './dayNotes.ts';
import { weekKeyOfDay } from './weekNotes.ts';

export type ChartBucket = 'trade' | 'day' | 'week' | 'month';
const ORDER: ChartBucket[] = ['trade', 'day', 'week', 'month'];

const DAY_MS = 86_400_000;
// A stretch up to this long is drawn with this bucket; a longer one with the next.
const SPAN_LIMITS: [ChartBucket, number][] = [['trade', 8 * DAY_MS], ['day', 93 * DAY_MS], ['week', 367 * DAY_MS]];
// More points than this and the chart moves on to the next bucket, however short the stretch.
export const MAX_POINTS = 500;

// The bucket a moment falls in, as a key that sorts in time order; null for 'trade' (every point its own).
export function bucketKey(ms: number, bucket: ChartBucket, dayStart: DayStart): string | null {
  if (bucket === 'trade') return null;
  const day = tradingDayOf(new Date(ms), dayStart);
  if (bucket === 'day') return day;
  if (bucket === 'week') return weekKeyOfDay(day);
  return day.slice(0, 7);
}

// The bucket for points at these times (in order).
export function pickBucket(times: number[], dayStart: DayStart): ChartBucket {
  if (times.length < 2) return 'trade';
  const span = times[times.length - 1] - times[0];
  let at = ORDER.indexOf(SPAN_LIMITS.find(([, limit]) => span <= limit)?.[0] ?? 'month');
  while (at < ORDER.length - 1 && countBuckets(times, ORDER[at], dayStart) > MAX_POINTS) at++;
  return ORDER[at];
}

function countBuckets(times: number[], bucket: ChartBucket, dayStart: DayStart): number {
  if (bucket === 'trade') return times.length;
  return new Set(times.map(t => bucketKey(t, bucket, dayStart))).size;
}

const shortDate = (day: string) => {
  const [y, m, d] = day.split('-');
  return `${Number(d)}/${Number(m)}/${y.slice(-2)}`;
};
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// What a bucket is called where its point is pointed at: "13/12/26", "6/12/26 – 12/12/26" or "Dec 2026".
export function bucketLabel(key: string, bucket: ChartBucket): string {
  if (bucket === 'week') {
    const sunday = new Date(`${key}T00:00:00`);
    const saturday = new Date(sunday.getFullYear(), sunday.getMonth(), sunday.getDate() + 6);
    return `${shortDate(key)} – ${saturday.getDate()}/${saturday.getMonth() + 1}/${String(saturday.getFullYear()).slice(-2)}`;
  }
  if (bucket === 'month') return `${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
  return shortDate(key);
}

// Badge text for a grouped chart: "Daily (12 days)", "Weekly (8 weeks)", "Monthly (14 months)"; null per trade.
export function bucketBadge(bucket: ChartBucket, count: number): string | null {
  if (bucket === 'trade') return null;
  const [name, unit] = bucket === 'day' ? ['Daily', 'day'] : bucket === 'week' ? ['Weekly', 'week'] : ['Monthly', 'month'];
  return `${name} (${count} ${unit}${count === 1 ? '' : 's'})`;
}
