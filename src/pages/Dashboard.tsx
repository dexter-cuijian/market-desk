import { ArrowDownRight, ArrowRight, ArrowUpRight, CalendarDays, Minus, Radio, Star } from 'lucide-react';
import { useState } from 'react';
import { IntradayTrend } from '../charts/IntradayTrend';
import { TrendChart } from '../charts/TrendChart';
import { EmptyState, SectionHeading } from '../components/ui';
import { QuoteTable } from '../components/QuoteTable';
import { useStock } from '../data/client';
import { getIntradaySession, useIntraday, useLiveQuotes } from '../data/intraday';
import type { MarketOverview } from '../data/types';
import { cny, direction, number, percent } from '../utils/format';
import './dashboard.css';

const dailyPeriods = [20, 60, 120] as const;
const sessionLabels = {
  closed: '周末休市',
  premarket: '尚未开盘',
  trading: '交易时段',
  lunch: '午间休市',
  'after-close': '收盘时段',
};

function tradingMinutes(time: string) {
  const [hour, minute, second = 0] = time.split(':').map(Number);
  const minutes = Math.max(0, hour * 60 + minute + second / 60 - 570);
  // The lunch break does not count toward intraday delay.
  return Math.min(minutes, 120) + Math.max(0, Math.min(minutes - 210, 120));
}

function isDelayed(session: ReturnType<typeof getIntradaySession>, time: string) {
  return tradingMinutes(session.time) - tradingMinutes(time) > 3 ||
    (session.state === 'after-close' && session.time >= '15:03' && time < '15:00');
}

function beijingTimestamp(date: string, time: string) {
  return `${date}T${time.length === 5 ? time + ':00' : time}+08:00`;
}

export function Dashboard({ market, watchlist, toggleWatch }: {
  market: MarketOverview; watchlist: string[]; toggleWatch: (code: string) => void;
}) {
  const [indexCode, setIndexCode] = useState(market.benchmark);
  const [period, setPeriod] = useState<'intraday' | (typeof dailyPeriods)[number]>('intraday');
  const index = market.indices.find(quote => quote.code === indexCode) ?? market.indices[0];
  const trend = useStock(index?.code ?? '', market.meta.snapshotId);
  const intraday = useIntraday();
  const byCode = new Map(market.stocks.map(stock => [stock.code, stock]));
  const watched = watchlist.flatMap(code => byCode.has(code) ? [byCode.get(code)!] : []).slice(0, 6);
  const quotes = useLiveQuotes(watched.map(quote => quote.code), { includeIndices: true });
  const session = getIntradaySession(quotes.now);
  const source = intraday.data?.source ?? '腾讯证券';
  const sessionSeries = index && intraday.data?.indices[index.code];
  const observedDate = sessionSeries?.tradingDate;
  const last = sessionSeries?.points.at(-1);
  const behind = last && observedDate === session.date && isDelayed(session, last.time);
  const intradayNote = intraday.error ? (last ? '获取失败，保留上次观测' : '行情获取失败')
    : intraday.loading && !last ? '正在读取分时行情…'
      : !last || observedDate !== session.date ? '暂无该指数今日行情'
        : behind ? '行情有延迟'
          : session.state === 'after-close' && last.time === '15:00' ? '已收盘'
            : session.state === 'trading' ? '分时按分钟更新' : '已获取分时';
  const indexReadouts = market.indices.map(quote => {
    const series = intraday.data?.indices[quote.code];
    const latestMinute = series?.tradingDate === session.date ? series.points.at(-1) : undefined;
    const batchQuote = quotes.data?.[quote.code];
    const minuteQuote = intraday.data?.quotes[quote.code];
    const liveQuote = batchQuote?.tradingDate === session.date &&
      (minuteQuote?.tradingDate !== session.date || batchQuote.time >= minuteQuote.time) ? batchQuote : minuteQuote;
    const spot = liveQuote?.tradingDate === session.date &&
      (!latestMinute || liveQuote.time.slice(0, 5) >= latestMinute.time) ? liveQuote : undefined;
    const point = spot ?? latestMinute;
    const previousClose = spot?.previousClose ?? series?.previousClose;
    return {
      quote,
      spot,
      point,
      price: point?.price ?? quote.price,
      change: point && previousClose != null ? point.price / previousClose - 1 : quote.change,
      delayed: point ? isDelayed(session, point.time) : false,
    };
  });
  const liveCount = indexReadouts.filter(({ point }) => point).length;
  const hasCloseFallback = liveCount < indexReadouts.length;
  const hasDelay = indexReadouts.some(({ delayed }) => delayed);
  const indexNote = quotes.error ? (liveCount ? '实时行情更新失败，显示最近可用行情' : '获取失败，显示收盘快照')
    : quotes.loading && !liveCount ? '正在读取行情…'
      : hasCloseFallback ? (liveCount ? '部分指数显示收盘快照' : '暂无今日行情') : null;
  const showRefresh = !quotes.loading && (quotes.error || intraday.error || hasDelay || behind || (session.state === 'trading' && hasCloseFallback));
  const selected = indexReadouts.find(({ quote }) => quote.code === index?.code);
  const readoutDate = selected?.point ? session.date : observedDate;
  const readoutTime = selected?.point?.time ?? last?.time;
  const readoutPrice = selected?.point?.price ?? last?.price;
  const readoutChange = selected?.point ? selected.change : last && sessionSeries ? last.price / sessionSeries.previousClose - 1 : null;
  const baseline = sessionSeries?.previousClose ?? selected?.spot?.previousClose;
  const closes = period !== 'intraday' ? trend.data?.candles.raw.slice(-period).map(point => ({ date: point.date, value: point.close })) ?? [] : [];
  const { up, down, flat } = market.breadth;
  const width = (value: number | null) => up != null && down != null && flat != null && up + down + flat > 0 ?
    (value ?? 0) / (up + down + flat) * 100 : 0;
  const funds = market.netFlow ?? market.northbound;

  return <div className="page-stack dashboard">
    <header className="page-heading dashboard-heading">
      <div><div className="market-date"><CalendarDays size={14} aria-hidden="true" /> {market.meta.tradingDate} · 收盘快照</div>
        <h1>市场总览</h1><p>查看主要指数与自选股报价，回顾市场收盘表现。</p>
      </div>
      <a className="button watch-shortcut" href="#/watchlist"><Star size={16} />打开自选股<ArrowRight size={15} /></a>
    </header>

    <section className="index-strip panel" aria-label="主要指数">
      <div className="dashboard-index-meta">
        <span><time dateTime={session.date}>{session.date}</time> · {source}行情（北京时间）</span>
        {indexNote && <span className={quotes.error ? 'dashboard-intraday-warning' : undefined} role="status">{indexNote}</span>}
        {showRefresh && <button type="button" className="text-link" onClick={() => { quotes.retry(); intraday.retry(); }}>刷新行情</button>}
      </div>
      {indexReadouts.map(({ quote, spot, point, price, change, delayed }) => {
        const DeltaIcon = change == null || change === 0 ? Minus : change > 0 ? ArrowUpRight : ArrowDownRight;
        return <button type="button" key={quote.code} className={`index-tile ${index?.code === quote.code ? 'selected' : ''}`}
          aria-pressed={index?.code === quote.code} onClick={() => setIndexCode(quote.code)}>
          <span className="index-name">{quote.name}<span>{quote.code.toUpperCase()}</span></span>
          <span className="index-readout"><strong>{number(price)}</strong>
            <span className={`index-delta ${direction(change)}`}><DeltaIcon size={15} aria-hidden="true" /> {percent(change, true)}</span></span>
          {point ? <span className="dashboard-index-observation">
            <time dateTime={beijingTimestamp(session.date, point.time)}>{point.time}</time>
            {!spot && <span>分时</span>}
            {delayed && <span className="dashboard-intraday-warning">延迟</span>}
          </span> : <span className="dashboard-index-observation">
            <time dateTime={market.meta.tradingDate} title={market.meta.tradingDate}>{market.meta.tradingDate.slice(5)}</time> 收盘
          </span>}
        </button>;
      })}
      {!market.indices.length && <EmptyState>当前快照没有指数数据。</EmptyState>}
    </section>

    <div className="dashboard-mid">
      <section className="panel chart-panel">
        <div className="panel-header chart-panel-header dashboard-trend-header">
          <div><h2>{index ? `${index.name}走势` : '指数走势'}</h2>
            {period === 'intraday' ? <p className="muted" role="status">{sessionLabels[session.state]} · <span
              className={intraday.error || behind ? 'dashboard-intraday-warning' : undefined}>{intradayNote}</span></p>
              : <p className="muted">日收盘点位{trend.stale && ' · 历史缓存'}</p>}
          </div>
          <div className="segmented dashboard-trend-range" role="group" aria-label="指数走势区间">
            <button type="button" aria-pressed={period === 'intraday'} onClick={() => setPeriod('intraday')}>当日分时</button>
            {dailyPeriods.map(days => <button key={days} type="button" aria-pressed={period === days} onClick={() => setPeriod(days)}>{days} 日</button>)}
          </div>
        </div>
        <div className="dashboard-chart">
          {period === 'intraday' ? <>
            {readoutDate && readoutTime && <div className="dashboard-intraday-readout">
              <span>{readoutDate === session.date ? '最新点位' : '最近可用点位'} <strong>{number(readoutPrice)}</strong> <span className={direction(readoutChange)}>{percent(readoutChange, true)}</span></span>
              {baseline != null && <span className={last ? 'dashboard-intraday-baseline' : undefined}>{last && observedDate !== readoutDate ? '分时昨收' : '昨收'} {number(baseline)}</span>}
              <span className="dashboard-intraday-observation">{selected?.spot ? '报价' : '分时'}时间 <time dateTime={beijingTimestamp(readoutDate, readoutTime)}>{readoutDate} {readoutTime}</time></span>
            </div>}
            {index && sessionSeries && last && observedDate
              ? <IntradayTrend points={sessionSeries.points} tradingDate={observedDate} previousClose={sessionSeries.previousClose}
                label={`${index.name} ${observedDate} 分时走势，虚线为昨收点位`} />
              : <div className="chart-message dashboard-intraday-message">
                <span>{!index ? '当前快照没有指数数据。' : intraday.loading ? '正在读取分时图…' : '当前没有可用的分时观测。'}</span>
                {index && !intraday.loading && <button type="button" className="button" onClick={() => setPeriod(60)}>查看 60 日走势</button>}
              </div>}
          </> : trend.loading ? <div className="chart-message" role="status">正在读取指数历史…</div>
              : closes.length ? <TrendChart points={closes} height={249} label={`${index?.name ?? '指数'}日收盘走势`} />
                : <div className="chart-message"><span>当前快照没有可用的指数历史。</span>
                  {trend.error && <button type="button" className="button" onClick={trend.retry}>重试</button>}</div>}
        </div>
        <div className="chart-caption dashboard-trend-caption">
          {period === 'intraday' ? last && observedDate ?
            <span>分时截至 <time dateTime={beijingTimestamp(observedDate, last.time)}>{observedDate} {last.time}</time>（北京时间） · {source}</span>
            : <span><time dateTime={session.date}>{session.date}</time>（北京时间）</span>
            : <span>{closes[0]?.date ?? '—'} 至 {closes.at(-1)?.date ?? '—'}</span>}
          {index && <a className="text-link" href={`#/stock/${index.code}`}>指数详情 <ArrowUpRight size={14} /></a>}
        </div>
      </section>

      <section className="panel breadth-panel">
        <SectionHeading title="市场广度" meta={`${market.meta.tradingDate} 收盘${market.sentiment ? ` · ${market.sentiment}` : ''}`} />
        <div className="breadth-content">
          <div className="breadth-bar" aria-hidden="true">
            <i style={{ width: `${width(up)}%` }} /><i style={{ width: `${width(flat)}%` }} /><i style={{ width: `${width(down)}%` }} />
          </div>
          <div className="breadth-numbers">
            <span><i className="legend-dot up" />上涨 <strong className="up">{number(up, 0)}</strong></span>
            <span><i className="legend-dot" />平盘 <strong>{number(flat, 0)}</strong></span>
            <span><i className="legend-dot down" />下跌 <strong className="down">{number(down, 0)}</strong></span>
          </div>
          <dl className="market-facts">
            <div><dt>涨停 / 跌停</dt><dd><span className={market.breadth.limitUp ? 'up' : undefined}>{number(market.breadth.limitUp, 0)}</span> / <span className={market.breadth.limitDown ? 'down' : undefined}>{number(market.breadth.limitDown, 0)}</span></dd></div>
            <div><dt>沪深 A 股成交额</dt><dd title={market.totalsSources?.turnover}>{cny(market.turnover)}</dd></div>
            <div><dt>较上个交易日</dt><dd className={direction(market.turnoverChange)}>{percent(market.turnoverChange, true)}</dd></div>
            <div><dt>{market.netFlow == null && market.northbound != null ? '北向资金净流入' : '主力资金净流入'}</dt><dd title={market.totalsSources?.netFlow} className={direction(funds)}>{cny(funds)}</dd></div>
          </dl>
          <a className="text-link breadth-link" href="#/review">查看市场复盘 <ArrowRight size={15} /></a>
        </div>
      </section>
    </div>

    <div className="dashboard-bottom">
      <section className="panel">
        <SectionHeading title="自选股概览" meta={`腾讯证券报价（北京时间） · 成交额等指标为 ${market.meta.tradingDate} 收盘数据`} action={<a className="text-link" href="#/watchlist">查看自选 <ArrowRight size={15} /></a>} />
        {watched.length && quotes.error ? <div className="quote-update-status">
          <span role="status">自选股报价更新失败</span>
          <button type="button" className="text-link" onClick={quotes.retry}>刷新行情</button>
        </div> : null}
        {watched.length ? <QuoteTable rows={watched} watched={watchlist} toggleWatch={toggleWatch}
          intraday={{ date: session.date, snapshotDate: market.meta.tradingDate, quotes: quotes.data ?? {} }} />
          : <EmptyState action={<a className="button" href="#/watchlist">管理自选</a>}>自选股为空，或当前快照没有自选股的报价。</EmptyState>}
      </section>
      <section className="panel signals-panel">
        <SectionHeading title="收盘信号" meta="由快照指标产生" action={<Radio size={17} className="muted" aria-hidden="true" />} />
        {market.signals.length ? <ul className="signal-list">{market.signals.slice(0, 5).map((signal, index) =>
          <li key={`${signal.code}-${signal.label}-${index}`}><a href={`#/stock/${signal.code}`}>
            <span><strong>{signal.name}</strong><small>{signal.code.toUpperCase()}</small></span>
            <span className={`signal-label ${signal.tone}`}>{signal.label}</span></a></li>)}</ul>
          : <EmptyState>当前快照没有记录到收盘信号。</EmptyState>}
      </section>
    </div>
  </div>;
}
