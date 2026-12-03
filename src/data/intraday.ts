import { useEffect, useMemo, useState } from 'react';

const indexCodes = ['sh000001', 'sz399001', 'sh000300'] as const;
const indexSymbols = new Set<string>(indexCodes);
const tencentDay = 'https://web.ifzq.gtimg.cn/appstock/app/day/query';
const tencentQuotes = 'https://qt.gtimg.cn/q=';
const quotePollMs = 3_000;
const chartPollMs = 15_000;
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
  quotes: IntradayQuotes;
}

type IntradayQuotes = Partial<Record<string, IntradayQuote>>;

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

export function watchQuoteSymbols(codes: readonly string[]): string[] {
  return [...new Set(codes.flatMap(code => {
    if (/^6\d{5}$/.test(code)) return ['sh' + code];
    if (/^[03]\d{5}$/.test(code)) return ['sz' + code];
    if (/^(?:[48]\d{5}|92\d{4})$/.test(code)) return ['bj' + code];
    return [];
  }))];
}

export function parseLiveQuotes(body: string, symbols: readonly string[], now: Date): IntradayQuotes {
  const requested = new Set(symbols);
  const quotes: IntradayQuotes = {};
  // Tencent's batch endpoint returns GBK text. Parse the records without running the response as code.
  for (const line of body.split(/\r?\n/)) {
    const entry = /^v_((?:sh|sz|bj)(\d{6}))="([^"]*)";?$/.exec(line.trim());
    if (!entry) continue;
    const [, symbol, code, bodyFields] = entry;
    if (!requested.has(symbol)) continue;
    const fields = bodyFields.split('~');
    if (fields[2] !== code) continue;
    const quote = parseQuote(fields, now);
    if (quote) quotes[indexSymbols.has(symbol) ? symbol : code] = quote;
  }
  return quotes;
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

function minutePayload(payload: unknown, symbol: string) {
  const response = record(payload);
  return response?.code === 0 ? record(record(response.data)?.[symbol]) : undefined;
}

function latestIntradaySeries(days: unknown[], clock: ReturnType<typeof getIntradaySession>, todayOnly: boolean) {
  let latest: IntradaySeries | undefined;
  for (const raw of days) {
    const day = record(raw);
    if (typeof day?.date !== 'string' || !/^\d{8}$/.test(day.date) || !Array.isArray(day.data)) continue;
    const date = day.date.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
    if (date > clock.date || (todayOnly && date !== clock.date) || date <= (latest?.tradingDate ?? '')) continue;
    const previousClose = positive(day.prec);
    if (previousClose === null) continue;
    const series = parseSeries(day.data, date, previousClose, date === clock.date ? clock.time : '15:00');
    if (series) latest = series;
  }
  return latest;
}

export function parseStockIntraday(payload: unknown, symbol: string, now: Date) {
  const data = minutePayload(payload, symbol);
  if (!Array.isArray(data?.data)) throw new Error('未收到个股分时数据。');
  const series = latestIntradaySeries(data.data, getIntradaySession(now), true);
  if (!series) return null;
  const quote = parseQuote(record(data.qt)?.[symbol], now);
  return quote?.tradingDate === series.tradingDate ? { ...series, previousClose: quote.previousClose } : series;
}

export function buildIntradaySnapshot(payloads: Record<string, unknown>, now: Date): IntradaySnapshot {
  const clock = getIntradaySession(now);
  const indices: IntradaySnapshot['indices'] = {};
  const quotes: IntradaySnapshot['quotes'] = {};
  for (const code of indexCodes) {
    const symbol = minutePayload(payloads[code], code);
    const quote = parseQuote(record(symbol?.qt)?.[code], now);
    if (quote) quotes[code] = quote;
    const series = Array.isArray(symbol?.data) ? latestIntradaySeries(symbol.data, clock, false) : undefined;
    if (series) indices[code] = series;
  }
  if (!Object.keys(indices).length && !Object.keys(quotes).length) throw new Error('暂未获取到指数分时数据。');
  return { generatedAt: now.toISOString(), source: '腾讯证券', indices, quotes };
}

async function fetchIntradayDay(code: string, signal: AbortSignal): Promise<unknown> {
  const stamp = Math.floor(Date.now() / chartPollMs);
  const response = await fetch(`${tencentDay}?code=${code}&_=${stamp}`, { cache: 'no-store', credentials: 'omit', signal });
  if (!response.ok) throw new Error('分时接口暂不可用。');
  return response.json();
}

async function loadIntraday(signal: AbortSignal) {
  const responses = await Promise.allSettled(indexCodes.map(code => fetchIntradayDay(code, signal)));
  const payloads: Record<string, unknown> = {};
  responses.forEach((response, index) => {
    if (response.status === 'fulfilled') payloads[indexCodes[index]] = response.value;
  });
  return buildIntradaySnapshot(payloads, new Date());
}

async function loadStockIntraday(symbol: string, signal: AbortSignal) {
  const payload = await fetchIntradayDay(symbol, signal);
  return { series: parseStockIntraday(payload, symbol, new Date()) };
}

async function loadLiveQuotes(symbols: string, signal: AbortSignal) {
  const stamp = Math.floor(Date.now() / quotePollMs);
  const response = await fetch(`${tencentQuotes}${symbols}?_=${stamp}`, {
    cache: 'no-store', credentials: 'omit', signal,
  });
  if (!response.ok) throw new Error('实时行情暂不可用。');
  const body = new TextDecoder('gbk').decode(await response.arrayBuffer());
  const quotes = parseLiveQuotes(body, symbols.split(','), new Date());
  if (!Object.keys(quotes).length) throw new Error('未收到实时行情。');
  return quotes;
}

function mergeIntradaySeries(previous: IntradaySeries | null | undefined, next: IntradaySeries): IntradaySeries {
  const end = next.points.at(-1);
  const last = previous?.points.at(-1);
  if (previous && (next.tradingDate < previous.tradingDate ||
      (next.tradingDate === previous.tradingDate && end && last && end.time < last.time))) return previous;
  return next;
}

export function mergeIntradaySnapshots(previous: IntradaySnapshot | null, next: IntradaySnapshot): IntradaySnapshot {
  if (!previous) return next;
  const indices = { ...previous.indices };
  for (const code of indexCodes) {
    const incoming = next.indices[code];
    if (incoming?.points.length) indices[code] = mergeIntradaySeries(indices[code], incoming);
  }
  return { ...next, indices, quotes: mergeIntradayQuotes(previous.quotes, next.quotes) };
}

function mergeStockIntraday(previous: { series: IntradaySeries | null } | null, next: { series: IntradaySeries | null }) {
  return { series: next.series ? mergeIntradaySeries(previous?.series, next.series) : previous?.series ?? null };
}

function mergeIntradayQuotes(previous: IntradayQuotes | null, next: IntradayQuotes): IntradayQuotes {
  const quotes = { ...previous };
  for (const [code, incoming] of Object.entries(next)) {
    if (!incoming) continue;
    const current = quotes[code];
    if (!current || `${incoming.tradingDate}T${incoming.time}` >= `${current.tradingDate}T${current.time}`) {
      quotes[code] = incoming;
    }
  }
  return quotes;
}

function pollDelay(now: Date, tradingPollMs: number) {
  const { state, time } = getIntradaySession(now);
  const nearTrading = (state === 'premarket' && time >= '09:25') ||
    (state === 'lunch' && (time < '11:35' || time >= '12:55')) ||
    (state === 'after-close' && time < '15:05');
  return state === 'trading' || nearTrading ? tradingPollMs : idlePollMs;
}

function useMarketPolling<T>(
  load: ((signal: AbortSignal) => Promise<T>) | null,
  merge: (previous: T | null, next: T) => T,
  failureMessage: string,
  tradingPollMs: number,
) {
  const [result, setResult] = useState<{ data: T | null; error: string | null; loading: boolean; now: Date }>(
    () => ({ data: null, error: null, loading: true, now: new Date() }),
  );
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!load) return;
    const loadData = load;
    let active = true;
    let controller: AbortController | undefined;
    let pollTimer = 0;

    async function refresh() {
      window.clearTimeout(pollTimer);
      if (!active || document.visibilityState === 'hidden' || controller) return;
      const startedAt = performance.now();
      const request = new AbortController();
      controller = request;
      const timeout = window.setTimeout(() => request.abort(), 10_000);
      setResult(previous => ({ ...previous, loading: previous.data === null, now: new Date() }));
      try {
        const data = await loadData(request.signal);
        if (!active) return;
        setResult(previous => ({
          data: merge(previous.data, data), error: null, loading: false, now: new Date(),
        }));
      } catch {
        if (active) setResult(previous => ({
          ...previous, error: failureMessage, loading: false, now: new Date(),
        }));
      } finally {
        window.clearTimeout(timeout);
        controller = undefined;
        if (active && document.visibilityState === 'visible') {
          const delay = pollDelay(new Date(), tradingPollMs) - (performance.now() - startedAt);
          pollTimer = window.setTimeout(refresh, Math.max(0, Math.ceil(delay)));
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
  }, [attempt, load, merge, failureMessage, tradingPollMs]);

  return { ...result, retry: () => setAttempt(value => value + 1) };
}

export function useIntraday() {
  return useMarketPolling(loadIntraday, mergeIntradaySnapshots, '分时数据获取失败，请稍后重试。', chartPollMs);
}

export function useStockIntraday(code: string) {
  const [symbol] = watchQuoteSymbols([code]);
  const load = useMemo(() => symbol ? (signal: AbortSignal) => loadStockIntraday(symbol, signal) : null, [symbol]);
  return useMarketPolling(load, mergeStockIntraday, '个股分时更新失败。', chartPollMs);
}

export function useLiveQuotes(codes: readonly string[], { includeIndices = false } = {}) {
  const symbols = [...(includeIndices ? indexCodes : []), ...watchQuoteSymbols(codes).sort()].join(',');
  const load = useMemo(() => symbols ? (signal: AbortSignal) => loadLiveQuotes(symbols, signal) : null, [symbols]);
  return useMarketPolling(load, mergeIntradayQuotes, '实时行情获取失败，请稍后重试。', quotePollMs);
}
