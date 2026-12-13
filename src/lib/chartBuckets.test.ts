import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickBucket, bucketKey, bucketLabel, bucketBadge } from './chartBuckets.ts';

const at = (s: string) => new Date(s).getTime();
const DAY = 86_400_000;

test('the bucket follows how long a stretch the points cover', () => {
  const from = at('2026-01-01T10:00:00');
  assert.equal(pickBucket([from, from + 6 * DAY], 5), 'trade');
  assert.equal(pickBucket([from, from + 30 * DAY], 5), 'day');
  assert.equal(pickBucket([from, from + 92 * DAY], 5), 'day');
  assert.equal(pickBucket([from, from + 200 * DAY], 5), 'week');
  assert.equal(pickBucket([from, from + 365 * DAY], 5), 'week');
  assert.equal(pickBucket([from, from + 400 * DAY], 5), 'month');
  assert.equal(pickBucket([from], 5), 'trade');
  assert.equal(pickBucket([], 5), 'trade');
});

test('too many points for the bucket moves on to the next', () => {
  const from = at('2026-01-01T10:00:00');
  const many = Array.from({ length: 600 }, (_, i) => from + i * 60_000); // 600 trades in one day
  assert.equal(pickBucket(many, 5), 'day');
});

test('keys follow trading days: a trade at 1am belongs to the day before when days start at 5am', () => {
  const t = at('2026-03-01T01:00:00'); // a Sunday, 1am
  assert.equal(bucketKey(t, 'day', 5), '2026-02-28');
  assert.equal(bucketKey(t, 'week', 5), '2026-02-22');
  assert.equal(bucketKey(t, 'month', 5), '2026-02');
  assert.equal(bucketKey(t, 'month', 0), '2026-03');
  assert.equal(bucketKey(t, 'trade', 5), null);
});

test('labels and badges', () => {
  assert.equal(bucketLabel('2026-12-13', 'day'), '13/12/26');
  assert.equal(bucketLabel('2026-12-27', 'week'), '27/12/26 – 2/1/27');
  assert.equal(bucketLabel('2026-12', 'month'), 'Dec 2026');
  assert.equal(bucketBadge('trade', 5), null);
  assert.equal(bucketBadge('day', 1), 'Daily (1 day)');
  assert.equal(bucketBadge('week', 8), 'Weekly (8 weeks)');
});
