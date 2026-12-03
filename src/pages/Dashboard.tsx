import { ArrowDownRight, ArrowRight, ArrowUpRight, CalendarDays, Minus, Radio, Star } from 'lucide-react';
import { useState } from 'react';
import { TrendChart } from '../charts/TrendChart';
import { EmptyState, SectionHeading } from '../components/ui';
import { QuoteTable } from '../components/QuoteTable';
import { useStock } from '../data/client';
import type { MarketOverview } from '../data/types';
import { cny, direction, number, percent } from '../utils/format';

export function Dashboard({ market, watchlist, toggleWatch }: {
  market: MarketOverview; watchlist: string[]; toggleWatch: (code: string) => void;
}) {
  const [indexCode, setIndexCode] = useState(market.benchmark);
  const [period, setPeriod] = useState(60);
  const index = market.indices.find(quote => quote.code === indexCode) ?? market.indices[0];
  const trend = useStock(index?.code ?? '', market.meta.snapshotId);
  const closes = trend.data?.candles.raw.slice(-period).map(point => ({ date: point.date, value: point.close })) ?? [];
  const byCode = new Map(market.stocks.map(stock => [stock.code, stock]));
  const watched = watchlist.flatMap(code => byCode.has(code) ? [byCode.get(code)!] : []);
  const { up, down, flat } = market.breadth;
  const width = (value: number | null) => up != null && down != null && flat != null && up + down + flat > 0 ?
    (value ?? 0) / (up + down + flat) * 100 : 0;
  const funds = market.netFlow ?? market.northbound;

  return <div className="page-stack dashboard">
    <header className="page-heading dashboard-heading">
      <div><div className="market-date"><CalendarDays size={14} aria-hidden="true" /> {market.meta.tradingDate} · 收盘快照</div>
        <h1>市场总览</h1><p>主要指数、市场广度与自选股的收盘表现。</p>
      </div>
      <a className="button watch-shortcut" href="#/watchlist"><Star size={16} />打开自选股<ArrowRight size={15} /></a>
    </header>

    <section className="index-strip panel" aria-label="主要指数">
      {market.indices.map(quote => {
        const DeltaIcon = quote.change == null || quote.change === 0 ? Minus : quote.change > 0 ? ArrowUpRight : ArrowDownRight;
        return <button type="button" key={quote.code} className={`index-tile ${index?.code === quote.code ? 'selected' : ''}`}
          aria-pressed={index?.code === quote.code} onClick={() => setIndexCode(quote.code)}>
          <span className="index-name">{quote.name}<span>{quote.code.toUpperCase()}</span></span>
          <span className="index-readout"><strong>{number(quote.price)}</strong>
            <span className={`index-delta ${direction(quote.change)}`}><DeltaIcon size={15} aria-hidden="true" /> {percent(quote.change, true)}</span></span>
        </button>;
      })}
      {!market.indices.length && <EmptyState>当前快照没有指数数据。</EmptyState>}
    </section>

    <div className="dashboard-mid">
      <section className="panel chart-panel">
        <div className="panel-header chart-panel-header">
          <div><h2>{index ? `${index.name}走势` : '指数走势'}</h2><p className="muted">日收盘点位{trend.stale && ' · 历史缓存'}</p></div>
          <div className="segmented" aria-label="指数走势区间">
            {[20, 60, 120].map(days => <button key={days} type="button" aria-pressed={period === days} onClick={() => setPeriod(days)}>{days} 日</button>)}
          </div>
        </div>
        <div className="dashboard-chart">
          {trend.loading ? <div className="chart-message" role="status">正在读取指数历史…</div>
            : closes.length ? <TrendChart points={closes} height={249} label={`${index?.name ?? '指数'}日收盘走势`} />
              : <div className="chart-message"><span>当前快照没有可用的指数历史。</span>
                {trend.error && <button className="button" onClick={trend.retry}>重试</button>}</div>}
        </div>
        <div className="chart-caption"><span>{closes[0]?.date ?? '—'} 至 {closes.at(-1)?.date ?? '—'}</span>
          {index && <a className="text-link" href={`#/stock/${index.code}`}>指数详情 <ArrowUpRight size={14} /></a>}
        </div>
      </section>

      <section className="panel breadth-panel">
        <SectionHeading title="市场广度" meta={market.sentiment ?? '沪深市场收盘统计'} />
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
            <div><dt>成交额</dt><dd>{cny(market.turnover)}</dd></div>
            <div><dt>较上个交易日</dt><dd className={direction(market.turnoverChange)}>{percent(market.turnoverChange, true)}</dd></div>
            <div><dt>{market.netFlow != null ? '主力资金净流入' : '北向资金净流入'}</dt><dd className={direction(funds)}>{cny(funds)}</dd></div>
          </dl>
          <a className="text-link breadth-link" href="#/review">查看市场复盘 <ArrowRight size={15} /></a>
        </div>
      </section>
    </div>

    <div className="dashboard-bottom">
      <section className="panel">
        <SectionHeading title="自选股概览" meta={`${watched.length} 只证券有报价`} action={<a className="text-link" href="#/watchlist">查看自选 <ArrowRight size={15} /></a>} />
        {watched.length ? <QuoteTable rows={watched.slice(0, 6)} watched={watchlist} toggleWatch={toggleWatch} />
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
