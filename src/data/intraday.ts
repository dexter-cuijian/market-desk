import { useEffect, useState } from 'react';

const indexCodes = ['sh000001', 'sz399001', 'sh000300'] as const;
const tencentDay = 'https://web.ifzq.gtimg.cn/appstock/app/day/query';
const tradingPollMs = 15_000;
const idlePollMs = 300_000;
const shanghaiClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Shanghai', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export interface IntradayPoint {
  time: string;
  price: number;
  volume: number;
}

export interface IntradaySeries {
  tradingDate: string;
  previousClose: number;
  points: IntradayPoint[];
}

export interface IntradayQuote {
  tradingDate: string;
  time: string;
  price: number;
  previousClose: number;
}

export interface IntradaySnapshot {
  generatedAt: string;
  source: string;
  indices: Partial<Record<string, IntradaySeries>>;
  quotes: Partial<Record<string, IntradayQuote>>;
}

type Session = 'closed' | 'premarket' | 'trading' | 'lunch' | 'after-close';

function isTradingMinute(time: string) {
  return (time >= '09:30' && time <= '11:30') || (time >= '13:00' && time <= '15:00');
}

export function getIntradaySession(now: Date): { date: string; time: string; state: Session } {
  const parts = Object.fromEntries(shanghaiClock.formatToParts(now).map(({ type, value }) => [type, value]));
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  const time = `${parts.hour}:${parts.minute}`;
  if (parts.weekday === 'Sat' || parts.weekday === 'Sun') return { date, time, state: 'closed' };
  if (time < '09:30') return { date, time, state: 'premarket' };
  if (isTradingMinute(time)) return { date, time, state: 'trading' };
  return { date, time, state: time < '13:00' ? 'lunch' : 'after-close' };
}

const record = (input: unknown): Record<string, unknown> | undefined =>
  input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : undefined;
const positive = (input: unknown) => {
  const value = typeof input === 'number' || typeof input === 'string' ? Number(input) : NaN;
  return Number.isFinite(value) && value > 0 ? value : null;
};

function parseQuote(input: unknown, now: Date): IntradayQuote | undefined {
  if (!Array.isArray(input)) return;
  // Tencent's quote array includes the current price, previous close and exchange timestamp.
  const price = positive(input[3]);
  const previousClose = positive(input[4]);
  const timestamp = typeof input[30] === 'string'
    ? /^(\d{4})(\d{2})(\d{2})([01]\d|2[0-3])([0-5]\d)([0-5]\d)$/.exec(input[30])
    : null;
  if (price === null || previousClose === null || !timestamp) return;
  const [, year, month, day, hour, minute, second] = timestamp;
  const tradingDate = `${year}-${month}-${day}`;
  const time = `${hour}:${minute}:${second}`;
  const observedAt = Date.parse(`${tradingDate}T${time}+08:00`);
  if (!Number.isFinite(observedAt) || observedAt > now.getTime() + 30_000) return;
  return { tradingDate, time, price, previousClose };
}

function parseSeries(rows: unknown[], tradingDate: string, previousClose: number, lastTime: string): IntradaySeries | null {
  const points: IntradayPoint[] = [];
  let lastLots = 0;
  for (const row of rows) {
    if (typeof row !== 'string') return null;
    const [minute, priceText, lotsText] = row.trim().split(/\s+/);
    if (!/^\d{2}[0-5]\d$/.test(minute)) return null;
    const time = minute.slice(0, 2) + ':' + minute.slice(2);
    if (!isTradingMinute(time) || time > lastTime) continue;
    const price = positive(priceText);
    const lots = lotsText && /^\d+$/.test(lotsText) ? Number(lotsText) : NaN;
    if (price === null || !Number.isSafeInteger(lots * 100) || lots < lastLots ||
        (points.length > 0 && points[points.length - 1].time >= time)) return null;
    points.push({ time, price, volume: (lots - lastLots) * 100 });
    lastLots = lots;
  }
  // The provider supplies a zero-volume 09:30 placeholder before actual trades.
  return lastLots > 0 ? { tradingDate, previousClose, points } : null;
}

export function buildIntradaySnapshot(payloads: Record<string, unknown>, now: Date): IntradaySnapshot {
  const clock = getIntradaySession(now);
  const indices: IntradaySnapshot['indices'] = {};
  const quotes: IntradaySnapshot['quotes'] = {};
  for (const code of indexCodes) {
    const response = record(payloads[code]);
    if (response?.code !== 0) continue;
    const symbol = record(record(response.data)?.[code]);
    const quote = parseQuote(record(symbol?.qt)?.[code], now);
    if (quote) quotes[code] = quote;
    const days = symbol?.data;
    if (!Array.isArray(days)) continue;
    for (const raw of days) {
      const day = record(raw);
      if (typeof day?.date !== 'string' || !/^\d{8}$/.test(day.date) || !Array.isArray(day.data)) continue;
      const date = day.date.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
      if (date > clock.date || date <= (indices[code]?.tradingDate ?? '')) continue;
      const previousClose = positive(day.prec);
      if (previousClose === null) continue;
      const series = parseSeries(day.data, date, previousClose, date === clock.date ? clock.time : '15:00');
      if (series) indices[code] = series;
    }
  }
  if (!Object.keys(indices).length && !Object.keys(quotes).length) throw new Error('暂未获取到指数分时数据。');
  return { generatedAt: now.toISOString(), source: '腾讯证券', indices, quotes };
}

async function loadIntraday(signal: AbortSignal) {
  const stamp = Math.floor(Date.now() / tradingPollMs);
  const responses = await Promise.allSettled(indexCodes.map(async code => {
    const response = await fetch(`${tencentDay}?code=${code}&_=${stamp}`, { cache: 'no-store', credentials: 'omit', signal });
    if (!response.ok) return null;
    return await response.json();
  }));
  const payloads: Record<string, unknown> = {};
  responses.forEach((response, index) => {
    if (response.status === 'fulfilled') payloads[indexCodes[index]] = response.value;
  });
  return buildIntradaySnapshot(payloads, new Date());
}

export function mergeIntradaySnapshots(previous: IntradaySnapshot | null, next: IntradaySnapshot): IntradaySnapshot {
  if (!previous) return next;
  const indices = { ...previous.indices };
  const quotes = { ...previous.quotes };
  for (const code of indexCodes) {
    const incomingQuote = next.quotes[code];
    const currentQuote = quotes[code];
    if (incomingQuote && (!currentQuote ||
        `${incomingQuote.tradingDate}T${incomingQuote.time}` >= `${currentQuote.tradingDate}T${currentQuote.time}`)) {
      quotes[code] = incomingQuote;
    }
    const incoming = next.indices[code];
    const current = indices[code];
    if (!incoming) continue;
    const end = incoming.points.at(-1);
    const last = current?.points.at(-1);
    if (!end) continue;
    if (current && (incoming.tradingDate < current.tradingDate ||
        (incoming.tradingDate === current.tradingDate && last && end.time < last.time))) continue;
    indices[code] = incoming;
  }
  return { ...next, indices, quotes };
}

function pollDelay(now: Date) {
  const { state, time } = getIntradaySession(now);
  const nearTrading = (state === 'premarket' && time >= '09:25') ||
    (state === 'lunch' && (time < '11:35' || time >= '12:55')) ||
    (state === 'after-close' && time < '15:05');
  return state === 'trading' || nearTrading ? tradingPollMs : idlePollMs;
}

export function useIntraday() {
  const [result, setResult] = useState<{ data: IntradaySnapshot | null; error: string | null; loading: boolean; now: Date }>(
    () => ({ data: null, error: null, loading: true, now: new Date() }),
  );
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    let controller: AbortController | undefined;
    let pollTimer = 0;

    async function refresh() {
      window.clearTimeout(pollTimer);
      if (!active || document.visibilityState === 'hidden' || controller) return;
      const request = new AbortController();
      controller = request;
      const timeout = window.setTimeout(() => request.abort(), 10_000);
      setResult(previous => ({ ...previous, loading: previous.data === null, now: new Date() }));
      try {
        const data = await loadIntraday(request.signal);
        if (!active) return;
        setResult(previous => ({
          data: mergeIntradaySnapshots(previous.data, data), error: null, loading: false, now: new Date(),
        }));
      } catch {
        if (active) setResult(previous => ({
          ...previous, error: '分时数据获取失败，请稍后重试。', loading: false, now: new Date(),
        }));
      } finally {
        window.clearTimeout(timeout);
        controller = undefined;
        if (active && document.visibilityState === 'visible') {
          pollTimer = window.setTimeout(refresh, pollDelay(new Date()));
        }
      }
    }

    void refresh();
    const onVisibility = () => void refresh();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      active = false;
      window.clearTimeout(pollTimer);
      document.removeEventListener('visibilitychange', onVisibility);
      controller?.abort();
    };
  }, [attempt]);

  return { ...result, retry: () => setAttempt(value => value + 1) };
}
