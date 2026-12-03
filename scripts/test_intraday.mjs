import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildIntradaySnapshot, getIntradaySession, mergeIntradaySnapshots, parseLiveQuotes, parseStockIntraday, watchQuoteSymbols } from '../src/data/intraday.ts';

const symbols = ['sh000001', 'sz399001', 'sh000300'];
const yesterday = { date: '20261202', prec: '3620', data: ['0930 3640 31 1.00', '1500 3660 50 2.00'] };
const today = { date: '20261203', prec: '3660', data: ['0930 3670 2 1.00', '0931 3675 7 2.00'] };

function payloads(sessionsBySymbol, quotes = {}) {
  return Object.fromEntries(symbols.map(code => [
    code, { code: 0, data: { [code]: { data: sessionsBySymbol(code), qt: quotes } } },
  ]));
}

function quote(price, timestamp) {
  const fields = Array(31).fill('');
  fields[3] = String(price);
  fields[4] = '3660';
  fields[30] = timestamp;
  return fields;
}

test('maps unique watched A shares to the correct provider exchange', () => {
  assert.deepEqual(watchQuoteSymbols([
    '600519', '300750', '000001', '920185', '600519', 'sh000001', '600036,foo',
  ]), ['sh600519', 'sz300750', 'sz000001', 'bj920185']);
});

test('keeps index and stock quotes separate and rejects malformed or unrequested records', () => {
  function line(symbol, code, price, previousClose, timestamp) {
    const fields = quote(price, timestamp);
    fields[2] = code;
    fields[4] = String(previousClose);
    return `v_${symbol}="${fields.join('~')}";`;
  }
  const body = [
    line('sh000001', '000001', 3670.1, 3660, '20261203100102'),
    line('sz000001', '000001', 12.1, 12.02, '20261203100104'),
    line('sh600519', '600519', 1474.96, 1481.78, '20261203100103'),
    line('bj920185', '920185', 17.21, 16.87, '20261203100105'),
    line('sz300750', '600036', 213.46, 212.8, '20261203100103'),
    line('sh600036', '600036', 41.8, 41.99, '20261203100703'),
    line('sh601318', '601318', 70, 69, '20261203100103'),
    'v_sz000858="";',
  ].join('\r\n');
  const requested = [...symbols, ...watchQuoteSymbols(['600519', '920185', '300750', '600036', '000001', '000858'])];
  const quotes = parseLiveQuotes(body, requested, new Date('2026-12-03T02:01:10Z'));
  assert.deepEqual(quotes, {
    sh000001: { tradingDate: '2026-12-03', time: '10:01:02', price: 3670.1, previousClose: 3660 },
    '000001': { tradingDate: '2026-12-03', time: '10:01:04', price: 12.1, previousClose: 12.02 },
    600519: { tradingDate: '2026-12-03', time: '10:01:03', price: 1474.96, previousClose: 1481.78 },
    920185: { tradingDate: '2026-12-03', time: '10:01:05', price: 17.21, previousClose: 16.87 },
  });
});

test('normalizes minute prices, cumulative lots, and previous closes for all three indices', () => {
  const now = new Date('2026-12-03T01:32:00Z');
  const snapshot = buildIntradaySnapshot(payloads(() => [today, yesterday]), now);
  assert.equal(snapshot.generatedAt, now.toISOString());
  assert.deepEqual(Object.keys(snapshot.indices), symbols);
  assert.deepEqual(snapshot.indices.sh000001, {
    tradingDate: '2026-12-03',
    previousClose: 3660,
    points: [
      { time: '09:30', price: 3670, volume: 200 },
      { time: '09:31', price: 3675, volume: 500 },
    ],
  });
});

test('uses the latest actual session of each index independently', () => {
  const placeholder = { ...today, data: ['0930 3660 0 0.00'] };
  for (const time of ['01:25', '01:31']) {
    const snapshot = buildIntradaySnapshot(payloads(code => [
      code === 'sh000300' ? placeholder : today, yesterday,
    ]), new Date(`2026-12-03T${time}:00Z`));
    assert.equal(snapshot.indices.sh000300.tradingDate, '2026-12-02');
    assert.equal(snapshot.indices.sh000001.tradingDate, time === '01:25' ? '2026-12-02' : '2026-12-03');
  }
});

test('individual stock charts use same-day minutes and the current quote reference', () => {
  const symbol = 'bj920185';
  const fields = quote(17.17, '20261203115959');
  fields[4] = '16.87';
  const payload = { code: 0, data: { [symbol]: { qt: { [symbol]: fields }, data: [yesterday, {
    date: '20261203', prec: '16.71', data: ['0930 16.96 29', '1130 17.17 25376', '1300 17.20 25400'],
  }] } } };
  assert.deepEqual(parseStockIntraday(payload, symbol, new Date('2026-12-03T04:00:00Z')), {
    tradingDate: '2026-12-03', previousClose: 16.87, points: [
      { time: '09:30', price: 16.96, volume: 2900 },
      { time: '11:30', price: 17.17, volume: 2534700 },
    ],
  });
});

test('individual stock charts never substitute an earlier session for today', () => {
  const now = new Date('2026-12-03T01:29:00Z');
  const payload = { code: 0, data: { sh600519: { data: [yesterday, today] } } };
  assert.equal(parseStockIntraday(payload, 'sh600519', now), null);
  assert.throws(() => parseStockIntraday(payload, 'sz300750', now), /未收到个股分时数据/);
});

test('minute curve and the index quote keep their own timestamps and prices', () => {
  const snapshot = buildIntradaySnapshot(payloads(() => [today], {
    sh000001: quote(3677.1, '20261203093135'),
    sz399001: quote(11000, '20261203093500'),
  }), new Date('2026-12-03T01:31:45Z'));
  assert.deepEqual(snapshot.quotes.sh000001, {
    tradingDate: '2026-12-03', time: '09:31:35', price: 3677.1, previousClose: 3660,
  });
  assert.equal(snapshot.indices.sh000001.points.at(-1).price, 3675);
  assert.equal(snapshot.quotes.sz399001, undefined);
});

test('merges moving indexes while another index returns stale data or fails', () => {
  const now = new Date('2026-12-03T01:35:00Z');
  const previous = buildIntradaySnapshot(payloads(() => [today], {
    sh000001: quote(3676, '20261203093145'), sh000300: quote(3678, '20261203093150'),
  }), now);
  const partial = payloads(code => code === 'sh000300' ? [yesterday] : [{
    ...today, data: [...today.data, '0932 3679 9 3.00'],
  }], { sh000001: quote(3681, '20261203093215'), sh000300: quote(3673, '20261203093120') });
  delete partial.sz399001;
  const merged = mergeIntradaySnapshots(previous, buildIntradaySnapshot(partial, now));
  assert.equal(merged.indices.sh000001.points.at(-1).time, '09:32');
  assert.equal(merged.quotes.sh000001.price, 3681);
  assert.equal(merged.indices.sh000300, previous.indices.sh000300);
  assert.equal(merged.quotes.sh000300, previous.quotes.sh000300);
  assert.equal(merged.indices.sz399001, previous.indices.sz399001);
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
