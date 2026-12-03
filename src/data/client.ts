import { useCallback, useEffect, useState } from 'react';
import type { Candle, MarketOverview, Quote, SnapshotMeta, StockDetail, UpdateStatus } from './types';

type Guard<T> = (input: unknown) => input is T;
type Snapshot<T> = { data: T; stale: boolean };
type LoadState<T> = { data: T | null; error: string | null; loading: boolean; stale: boolean };

const storagePrefix = 'market-desk:cache:';
const detailHistoryKey = storagePrefix + 'detail-history';
const inflight = new Map<string, Promise<unknown>>();
const codePattern = /^(?:[a-z]{2})?[0-9]{5,7}$/i;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const nullable = (value: unknown): boolean => value === null || finite(value);
const getMeta = (value: unknown) => object(value) ? value.meta : undefined;
const text = (value: unknown): value is string => typeof value === 'string';

function isMeta(value: unknown): value is SnapshotMeta {
  return object(value) && text(value.generatedAt) && Number.isFinite(Date.parse(value.generatedAt)) &&
    text(value.tradingDate) && ISO_DAY.test(value.tradingDate) && text(value.source) &&
    (value.mode === 'live' || value.mode === 'demo') && typeof value.degraded === 'boolean' &&
    (value.warnings === undefined || (Array.isArray(value.warnings) && value.warnings.every(text))) &&
    (value.snapshotId === undefined || text(value.snapshotId));
}

function isQuote(value: unknown): value is Quote {
  if (!object(value) || !text(value.code) || !codePattern.test(value.code) || !text(value.name) ||
      !text(value.market) || (value.industry !== null && !text(value.industry))) return false;
  if (!['price', 'change', 'amount', 'turnover', 'volumeRatio', 'marketCap', 'pe', 'pb', 'dividendYield', 'growth', 'netFlow']
    .every(key => nullable(value[key]))) return false;
  const { returns, score, screen, sparkline } = value;
  return object(returns) && ['d5', 'd20', 'd60', 'ytd'].every(key => nullable(returns[key])) &&
    object(score) && ['short', 'medium', 'long'].every(key => nullable(score[key])) &&
    Array.isArray(score.signals) && score.signals.every(text) &&
    object(screen) && ['bullishMA', 'macdCross', 'rsiOversold', 'volumeBreakout', 'high20', 'volumeExpansion']
      .every(key => screen[key] === null || typeof screen[key] === 'boolean') &&
    nullable(screen.volatility20) &&
    (sparkline === undefined || (Array.isArray(sparkline) && sparkline.every(finite)));
}

function isMarket(value: unknown): value is MarketOverview {
  if (!object(value) || !isMeta(value.meta) || !Array.isArray(value.indices) || !value.indices.every(isQuote) ||
      !Array.isArray(value.stocks) || !value.stocks.every(isQuote) || !text(value.benchmark) ||
      !codePattern.test(value.benchmark)) return false;
  const { breadth, totalsSources } = value;
  return object(breadth) && ['up', 'down', 'flat', 'limitUp', 'limitDown'].every(key => nullable(breadth[key])) &&
    ['turnover', 'turnoverChange', 'northbound', 'netFlow'].every(key => nullable(value[key])) &&
    (totalsSources === undefined || (object(totalsSources) &&
      (totalsSources.turnover === undefined || text(totalsSources.turnover)) &&
      (totalsSources.netFlow === undefined || text(totalsSources.netFlow)))) &&
    (value.sentiment === null || text(value.sentiment)) &&
    (value.sectorSource === undefined || text(value.sectorSource)) && Array.isArray(value.sectors) &&
    value.sectors.every(item => object(item) && text(item.name) && nullable(item.change) && nullable(item.amount)) &&
    Array.isArray(value.signals) && value.signals.every(item => object(item) && text(item.code) &&
      codePattern.test(item.code) && text(item.name) && text(item.label) &&
      ['bullish', 'bearish', 'neutral'].includes(String(item.tone)));
}

function isCandle(value: unknown): value is Candle {
  return object(value) && text(value.date) && ISO_DAY.test(value.date) &&
    ['open', 'high', 'low', 'close', 'volume'].every(key => finite(value[key])) && nullable(value.amount) &&
    (value.turnover === undefined || nullable(value.turnover));
}

function sorted(points: unknown, guard: (value: unknown) => value is { date: string }): boolean {
  return Array.isArray(points) && points.every((point, index) =>
    guard(point) && (index === 0 || points[index - 1].date < point.date));
}

function isEquityPoint(value: unknown): value is { date: string; value: number } {
  return object(value) && text(value.date) && ISO_DAY.test(value.date) && finite(value.value);
}

function isStock(value: unknown): value is StockDetail {
  if (!object(value)) return false;
  const { meta, candles, indicators, levels, backtests, news } = value;
  return isQuote(value) && isMeta(meta) && object(candles) &&
    sorted(candles.raw, isCandle) && sorted(candles.qfq, isCandle) &&
    object(indicators) && Object.values(indicators).every(nullable) &&
    object(levels) && ['support', 'resistance', 'high20', 'low20'].every(key => nullable(levels[key])) &&
    Array.isArray(backtests) && backtests.every(row => object(row) && text(row.id) && text(row.name) &&
      sorted(row.equity, isEquityPoint) && finite(row.trades) &&
      ['annualized', 'maxDrawdown', 'winRate', 'sharpe'].every(key => nullable(row[key]))) &&
    Array.isArray(news) && news.every(row => object(row) && text(row.title) && text(row.date) && text(row.url));
}

function isStatus(value: unknown): value is UpdateStatus {
  return object(value) && text(value.attemptedAt) && Number.isFinite(Date.parse(value.attemptedAt)) &&
    (value.status === 'success' || value.status === 'failed') &&
    (value.source === undefined || text(value.source)) && (value.message === undefined || text(value.message));
}

function remember<T>(path: string, data: T): void {
  try {
    if (path.startsWith('stocks/')) {
      const history: unknown = JSON.parse(localStorage.getItem(detailHistoryKey) || '[]');
      const paths = Array.isArray(history) ? history.filter((entry): entry is string =>
        typeof entry === 'string' && /^stocks\/[a-z0-9]+\.json$/i.test(entry) && entry !== path) : [];
      for (const discard of paths.slice(3)) localStorage.removeItem(storagePrefix + discard);
      localStorage.setItem(detailHistoryKey, JSON.stringify([path, ...paths.slice(0, 3)]));
    }
    localStorage.setItem(storagePrefix + path, JSON.stringify(data));
  } catch { /* Browser caching is optional. */ }
}

function cached<T>(path: string, guard: Guard<T>): T | null {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(storagePrefix + path) ?? 'null');
    return guard(stored) ? stored : null;
  } catch { return null; }
}

async function request(path: string, snapshotId?: string): Promise<unknown> {
  const query = snapshotId ? '?snapshot=' + encodeURIComponent(snapshotId) : '';
  const url = import.meta.env.BASE_URL + 'data/' + path + query;
  const pending = inflight.get(url);
  if (pending) return pending;
  const load = (async () => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 9000);
    try {
      const response = await fetch(url, { cache: 'no-cache', signal: controller.signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.json();
    } finally {
      window.clearTimeout(timeout);
      inflight.delete(url);
    }
  })();
  inflight.set(url, load);
  return load;
}

async function snapshot<T>(path: string, guard: Guard<T>, snapshotId?: string): Promise<Snapshot<T>> {
  try {
    const value = await request(path, snapshotId);
    if (!guard(value)) throw new Error('数据结构无效');
    const meta = getMeta(value);
    if (snapshotId && isMeta(meta) && meta.snapshotId !== snapshotId) {
      const previous = cached(path, guard);
      const previousMeta = getMeta(previous);
      if (previous && isMeta(previousMeta) && previousMeta.snapshotId === snapshotId) {
        return { data: previous, stale: true };
      }
      return { data: value, stale: true };
    }
    remember(path, value);
    return { data: value, stale: false };
  } catch {
    const previous = cached(path, guard);
    if (previous) return { data: previous, stale: true };
    throw new Error('静态快照暂不可用，浏览器也没有可用的历史缓存。请稍后重试。');
  }
}

async function loadMarket() {
  const remote = await snapshot('market-overview.json', isMarket);
  // The optional attempt log never delays the usability of a failed snapshot.
  return remote;
}

function loadStatus() {
  return snapshot('status.json', isStatus);
}

function loadStock(code: string, snapshotId?: string) {
  return snapshot(`stocks/${code}.json`, (value): value is StockDetail =>
    isStock(value) && value.code === code, snapshotId);
}

function useSnapshot<T>(key: string | null, load: (key: string) => Promise<Snapshot<T>>) {
  const [serial, setSerial] = useState(0);
  const retry = useCallback(() => setSerial(value => value + 1), []);
  const [state, setState] = useState<{ requestKey: string; result: LoadState<T> }>();
  const requestKey = `${key ?? ''}/${serial}`;
  useEffect(() => {
    if (key === null) return;
    let active = true;
    load(key).then(
      ({ data, stale }) => { if (active) setState({ requestKey, result: { data, stale, error: null, loading: false } }); },
      (error: unknown) => {
        if (active) setState({ requestKey, result: {
          error: error instanceof Error ? error.message : '静态快照暂不可用。',
          data: null, loading: false, stale: false,
        } });
      },
    );
    return () => { active = false; };
  }, [key, load, requestKey]);
  const result = state?.requestKey === requestKey ? state.result : { data: null, error: null, loading: key !== null, stale: false };
  return { ...result, retry };
}

export const useMarket = () => useSnapshot('market', loadMarket);
export const useUpdateStatus = () => useSnapshot('status', loadStatus);

export function useStock(code: string, snapshotId?: string) {
  const load = useCallback((value: string) => loadStock(value, snapshotId), [snapshotId]);
  return useSnapshot(codePattern.test(code) ? code : null, load);
}

const noStocks: Record<string, StockDetail> = {};
export function useStocks(codes: string[], snapshotId?: string) {
  const key = [...new Set(codes.filter(code => codePattern.test(code)))].sort().join(',');
  const load = useCallback(async (list: string) => {
    const requested = list.split(',');
    const records = await Promise.allSettled(requested.map(code => loadStock(code, snapshotId)));
    const data: Record<string, StockDetail> = {};
    let stale = false;
    records.forEach((record, index) => {
      if (record.status === 'fulfilled') {
        data[requested[index]] = record.value.data;
        stale ||= record.value.stale;
      }
    });
    if (Object.keys(data).length === 0) throw new Error('没有可用的证券历史数据。');
    return { data, stale };
  }, [snapshotId]);
  const result = useSnapshot(key || null, load);
  return { ...result, data: result.data ?? noStocks };
}
