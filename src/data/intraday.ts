import { useEffect, useState } from 'react';

const indexCodes = ['sh000001', 'sz399001', 'sh000300'] as const;
const tencentDay = 'https://web.ifzq.gtimg.cn/appstock/app/day/query';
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
  previousClose: number;
  points: IntradayPoint[];
}

export interface IntradaySnapshot {
  generatedAt: string;
  tradingDate: string;
  source: string;
  indices: Record<string, IntradaySeries>;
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

function parseSeries(rows: unknown[], previousClose: number, lastTime: string): IntradaySeries | null {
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
  return lastLots > 0 ? { previousClose, points } : null;
}

export function buildIntradaySnapshot(payloads: Record<string, unknown>, now: Date): IntradaySnapshot {
  const clock = getIntradaySession(now);
  const sessions = indexCodes.map(code => {
    const response = record(payloads[code]);
    const days = record(record(response?.data)?.[code])?.data;
    const seriesByDate = new Map<string, IntradaySeries>();
    if (response?.code !== 0 || !Array.isArray(days)) return seriesByDate;
    for (const raw of days) {
      const day = record(raw);
      if (typeof day?.date !== 'string' || !/^\d{8}$/.test(day.date) || !Array.isArray(day.data)) continue;
      const date = day.date.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
      if (date > clock.date) continue;
      const previousClose = positive(day.prec);
      if (previousClose === null) continue;
      const series = parseSeries(day.data, previousClose, date === clock.date ? clock.time : '15:00');
      if (series) seriesByDate.set(date, series);
    }
    return seriesByDate;
  });
  const tradingDate = [...sessions[0].keys()].sort().reverse().find(date => sessions.every(series => series.has(date)));
  if (!tradingDate) throw new Error('暂未获取到三大指数同一交易日的分时数据。');
  const indices: Record<string, IntradaySeries> = {};
  indexCodes.forEach((code, index) => {
    const series = sessions[index].get(tradingDate);
    if (series) indices[code] = series;
  });
  return { generatedAt: now.toISOString(), tradingDate, source: '腾讯证券', indices };
}

async function loadIntraday(signal: AbortSignal) {
  const responses = await Promise.all(indexCodes.map(async code => {
    const response = await fetch(`${tencentDay}?code=${code}`, { cache: 'no-store', credentials: 'omit', signal });
    if (!response.ok) throw new Error('分时数据暂不可用。');
    return [code, await response.json()] as const;
  }));
  return buildIntradaySnapshot(Object.fromEntries(responses), new Date());
}

function movesBackward(next: IntradaySnapshot, previous: IntradaySnapshot) {
  if (next.tradingDate !== previous.tradingDate) return next.tradingDate < previous.tradingDate;
  return indexCodes.some(code =>
    next.indices[code].points.at(-1)!.time < previous.indices[code].points.at(-1)!.time);
}

export function useIntraday() {
  const [result, setResult] = useState<{ data: IntradaySnapshot | null; error: string | null; loading: boolean; now: Date }>(
    () => ({ data: null, error: null, loading: true, now: new Date() }),
  );
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    let controller: AbortController | undefined;
    let lastRequest = 0;

    async function refresh() {
      if (document.visibilityState === 'hidden') return;
      const now = new Date();
      setResult(previous => ({ ...previous, now }));
      const { state, time } = getIntradaySession(now);
      const recentlyTrading = (state === 'lunch' && time < '11:35') || (state === 'after-close' && time < '15:05');
      const pollInterval = state === 'trading' || recentlyTrading ? 60_000 : 300_000;
      if (controller || now.getTime() - lastRequest < pollInterval) return;

      lastRequest = now.getTime();
      controller = new AbortController();
      const timeout = window.setTimeout(() => controller?.abort(), 10_000);
      setResult(previous => ({ ...previous, loading: previous.data === null }));
      try {
        const data = await loadIntraday(controller.signal);
        if (!active) return;
        setResult(previous => previous.data && movesBackward(data, previous.data)
          ? { ...previous, error: '来源暂未提供最新分时，已保留上次数据。', loading: false }
          : { data, error: null, loading: false, now: new Date() });
      } catch {
        if (active) setResult(previous => ({ ...previous, error: '分时数据获取失败，请稍后重试。', loading: false }));
      } finally {
        window.clearTimeout(timeout);
        controller.abort();
        controller = undefined;
      }
    }

    void refresh();
    const interval = window.setInterval(refresh, 60_000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastRequest >= 60_000) lastRequest = 0;
      void refresh();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      active = false;
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
      controller?.abort();
    };
  }, [attempt]);

  return { ...result, retry: () => setAttempt(value => value + 1) };
}
