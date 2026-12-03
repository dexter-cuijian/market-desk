import { ListFilter, Plus, Search, Star } from 'lucide-react';
import { useMemo, useState } from 'react';
import { matchQuotes } from '../components/StockSearch';
import { QuoteTable } from '../components/QuoteTable';
import { EmptyState, SectionHeading } from '../components/ui';
import { getIntradaySession, useLiveQuotes } from '../data/intraday';
import type { MarketOverview } from '../data/types';
import { number, percent, direction } from '../utils/format';

export function WatchlistPage({ market, watchlist, toggleWatch }: {
  market: MarketOverview; watchlist: string[]; toggleWatch: (code: string) => void;
}) {
  const [search, setSearch] = useState('');
  const byCode = useMemo(() => new Map(market.stocks.map(stock => [stock.code, stock])), [market.stocks]);
  const list = watchlist.flatMap(code => byCode.has(code) ? [byCode.get(code)!] : []);
  const quotes = useLiveQuotes(list.map(stock => stock.code));
  const { date } = getIntradaySession(quotes.now);
  const quoteError = list.length > 0 && quotes.error;
  const unavailable = watchlist.filter(code => !byCode.has(code));
  const found = matchQuotes(market.stocks, search);

  return <div className="page-stack">
    <header className="page-heading"><div><h1>自选股</h1><p>追踪关注的证券与多周期收益。列表保存在当前浏览器。</p></div>
      <a className="button" href="#/screener"><ListFilter size={16} /> 打开选股筛选</a>
    </header>
    <section className="panel">
      <SectionHeading title="我的自选" meta={`${watchlist.length} 只证券 · 腾讯证券报价（北京时间） · 多周期收益等指标为 ${market.meta.tradingDate} 收盘数据`} />
      {quoteError && <div className="quote-update-status">
        <span role="status">自选股报价更新失败</span>
        <button type="button" className="text-link" onClick={quotes.retry}>刷新行情</button>
      </div>}
      {list.length ? <QuoteTable rows={list} watched={watchlist} toggleWatch={toggleWatch} returns
        intraday={{ date, snapshotDate: market.meta.tradingDate, quotes: quotes.data ?? {} }} /> :
        <EmptyState>当前自选列表没有可展示的报价。可从下方搜索并添加证券。</EmptyState>}
      {!!unavailable.length && <div className="unavailable-list"><p className="muted">以下自选代码暂未纳入快照</p>
        {unavailable.map(code => <button className="button" key={code} onClick={() => toggleWatch(code)}>移除 {code.toUpperCase()}</button>)}
      </div>}
    </section>
    <section className="panel">
      <SectionHeading title="查找证券" meta={`${market.meta.tradingDate} 收盘快照 · ${market.stocks.length} 只证券`} />
      <div className="panel-body watch-search">
        <label><Search size={17} aria-hidden="true" /><input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="输入代码、名称或行业" aria-label="查找可添加的证券" /></label>
      </div>
      {found.length ? <ul className="security-list">{found.map(stock => {
        const included = watchlist.includes(stock.code);
        return <li key={stock.code}>
          <a className="quote-name" href={`#/stock/${stock.code}`}><strong>{stock.name}</strong><span>{stock.code} · {stock.industry ?? stock.market}</span></a>
          <span className="security-price">{number(stock.price)} <span className={direction(stock.change)}>{percent(stock.change, true)}</span></span>
          <button className="button" aria-pressed={included} onClick={() => toggleWatch(stock.code)}>
            {included ? <Star size={16} fill="currentColor" /> : <Plus size={16} />}{included ? '已自选' : '加入自选'}
          </button>
        </li>;
      })}</ul> : <EmptyState>当前快照中找不到匹配的证券。</EmptyState>}
    </section>
  </div>;
}
