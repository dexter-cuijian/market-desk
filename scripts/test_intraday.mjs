import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildIntradaySnapshot, getIntradaySession } from '../src/data/intraday.ts';

const symbols = ['sh000001', 'sz399001', 'sh000300'];
const yesterday = { date: '20261202', prec: '3620', data: ['0930 3640 31 1.00', '1500 3660 50 2.00'] };
const today = { date: '20261203', prec: '3660', data: ['0930 3670 2 1.00', '0931 3675 7 2.00'] };

function payloads(sessionsBySymbol) {
  return Object.fromEntries(symbols.map(code => [
    code, { code: 0, data: { [code]: { data: sessionsBySymbol(code) } } },
  ]));
}

test('normalizes minute prices, cumulative lots, and previous closes for all three indices', () => {
  const now = new Date('2026-12-03T01:32:00Z');
  const snapshot = buildIntradaySnapshot(payloads(() => [today, yesterday]), now);
  assert.equal(snapshot.generatedAt, now.toISOString());
  assert.equal(snapshot.tradingDate, '2026-12-03');
  assert.deepEqual(Object.keys(snapshot.indices), symbols);
  assert.deepEqual(snapshot.indices.sh000001, {
    previousClose: 3660,
    points: [
      { time: '09:30', price: 3670, volume: 200 },
      { time: '09:31', price: 3675, volume: 500 },
    ],
  });
});

test('uses the last common actual session while today has a pre-open placeholder or missing indices', () => {
  const placeholder = { ...today, data: ['0930 3660 0 0.00'] };
  for (const time of ['01:25', '01:31']) {
    const snapshot = buildIntradaySnapshot(payloads(code => [
      code === 'sh000300' ? placeholder : today, yesterday,
    ]), new Date(`2026-12-03T${time}:00Z`));
    assert.equal(snapshot.tradingDate, '2026-12-02');
  }
});

test('filters future rows and accepts only the two business-day segments', () => {
  const withLunchAndFuture = { ...today, data: [
    ...today.data, '1130 3680 9 3.00', '1230 3690 10 4.00', '1300 3680 9 3.00', '1301 3685 12 4.00',
  ] };
  const now = new Date('2026-12-03T05:00:00Z');
  const snapshot = buildIntradaySnapshot(payloads(() => [withLunchAndFuture]), now);
  assert.deepEqual(snapshot.indices.sh000001.points.slice(-2), [
    { time: '11:30', price: 3680, volume: 200 },
    { time: '13:00', price: 3680, volume: 0 },
  ]);
});

test('rejects malformed or decreasing volume rather than showing a bogus bar', () => {
  const now = new Date('2026-12-03T01:32:00Z');
  for (const data of [['0930 3660 8 1.00', '0931 3660 1 2.00'], ['0930 3660 -- 1.00']]) {
    assert.throws(() => buildIntradaySnapshot(payloads(() => [{ ...today, data }]), now));
  }
});

test('uses Beijing time for market sessions', () => {
  for (const [input, expected] of [
    ['2026-12-02T17:00:00Z', ['2026-12-03', '01:00', 'premarket']],
    ['2026-12-03T01:30:00Z', ['2026-12-03', '09:30', 'trading']],
    ['2026-12-03T03:30:00Z', ['2026-12-03', '11:30', 'trading']],
    ['2026-12-03T04:00:00Z', ['2026-12-03', '12:00', 'lunch']],
    ['2026-12-03T05:00:00Z', ['2026-12-03', '13:00', 'trading']],
    ['2026-12-03T07:01:00Z', ['2026-12-03', '15:01', 'after-close']],
    ['2026-12-05T02:00:00Z', ['2026-12-05', '10:00', 'closed']],
  ]) {
    const { date, time, state } = getIntradaySession(new Date(input));
    assert.deepEqual([date, time, state], expected);
  }
});
