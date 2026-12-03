import { Activity, ChartCandlestick, ChartNoAxesCombined, ChevronUp, ClipboardList, Database, LayoutDashboard, ListFilter, Menu, Star, WalletCards, X } from 'lucide-react';
import { Component, lazy, Suspense, useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { StockSearch } from './components/StockSearch';
import { DataError, Loading } from './components/ui';
import { useMarket, useUpdateStatus } from './data/client';
import { DISCLAIMER } from './data/types';
import { Dashboard } from './pages/Dashboard';
import { WatchlistPage } from './pages/WatchlistPage';
import { defaultWatchlist, isWatchlist, useLocalState } from './stores/local';
import { chinaDateTime } from './utils/format';

const StockPage = lazy(() => import('./pages/StockPage').then(module => ({ default: module.StockPage })));
const IndicatorsPage = lazy(() => import('./pages/IndicatorsPage').then(module => ({ default: module.IndicatorsPage })));
const ScreenerPage = lazy(() => import('./pages/ScreenerPage').then(module => ({ default: module.ScreenerPage })));
const BacktestsPage = lazy(() => import('./pages/BacktestsPage').then(module => ({ default: module.BacktestsPage })));
const PortfolioPage = lazy(() => import('./pages/PortfolioPage').then(module => ({ default: module.PortfolioPage })));
const ReviewPage = lazy(() => import('./pages/ReviewPage').then(module => ({ default: module.ReviewPage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage').then(module => ({ default: module.SettingsPage })));

const groups = [
  { name: '行情', items: [
    { path: '/', name: '市场总览', icon: LayoutDashboard },
    { path: '/watchlist', name: '自选股', icon: Star },
    { path: '/screener', name: '选股筛选', icon: ListFilter },
  ] },
  { name: '研究', items: [
    { path: '/indicators', name: '技术指标库', icon: ChartCandlestick },
    { path: '/backtests', name: '策略回测', icon: ChartNoAxesCombined },
    { path: '/review', name: '市场复盘', icon: ClipboardList },
    { path: '/portfolio', name: '组合风险', icon: WalletCards },
  ] },
  { name: '站点', items: [{ path: '/settings', name: '数据与设置', icon: Database }] },
];

function watchHash(listener: () => void) {
  window.addEventListener('hashchange', listener);
  return () => window.removeEventListener('hashchange', listener);
}
const currentPath = () => window.location.hash.slice(1).replace(/\/$/, '') || '/';

class PageBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: unknown, info: ErrorInfo) { console.error('页面渲染失败', error, info.componentStack); }
  render() {
    if (this.state.failed) return <DataError error="请重新加载页面，或从导航进入其他页面。" retry={() => window.location.reload()} />;
    return this.props.children;
  }
}

export function App() {
  const path = useSyncExternalStore(watchHash, currentPath, () => '/');
  const [menuOpen, setMenuOpen] = useState(false);
  const market = useMarket();
  const status = useUpdateStatus();
  const [watchlist, setWatchlist] = useLocalState('watchlist', defaultWatchlist, isWatchlist);
  const marketData = market.data;
  const lastFailed = status.data?.status === 'failed' &&
    Date.parse(status.data.attemptedAt) >= Date.parse(marketData?.meta.generatedAt ?? '');
  const mode = marketData?.meta.mode;
  const oldLive = marketData?.meta.mode === 'live' && Date.now() - Date.parse(marketData.meta.tradingDate + 'T15:00:00+08:00') > 4 * 86400000;
  const toggleWatch = useCallback((code: string) => setWatchlist(previous =>
    previous.includes(code) ? previous.filter(current => current !== code)
      : previous.length < 100 ? [...previous, code] : previous), [setWatchlist]);

  useEffect(() => {
    if (!menuOpen) return;
    function escape(event: KeyboardEvent) { if (event.key === 'Escape') setMenuOpen(false); }
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [menuOpen]);

  useEffect(() => {
    window.scrollTo(0, 0);
    setMenuOpen(false);
  }, [path]);

  const retry = useCallback(() => { market.retry(); status.retry(); }, [market.retry, status.retry]);
  const tradeDate = marketData?.meta.tradingDate;
  const quotes = marketData ? [...marketData.stocks, ...marketData.indices] : [];
  const stockRoute = path.match(/^\/stock\/((?:[a-z]{2})?[0-9]{5,7})$/i);
  const code = stockRoute?.[1].toLowerCase();
  const known = groups.flatMap(group => group.items).find(item => item.path === path);
  const heading = known?.name ?? quotes.find(quote => quote.code === code)?.name ?? '证券详情';
  useEffect(() => { document.title = `${heading} · 观潮市场研究台`; }, [heading]);

  const marketError = market.error ?? '没有可用行情。';
  const latestAttempt = status.data;
  const lastKnownUpdate = latestAttempt?.status === 'success' && !latestAttempt.source?.includes('演示')
    ? chinaDateTime(latestAttempt.attemptedAt) : null;

  let content: ReactNode;
  if (path === '/settings') content = <SettingsPage market={marketData} status={status.data} stale={market.stale} refresh={retry} />;
  else if (path === '/indicators') content = <IndicatorsPage />;
  else if (!known && !code) content = <div className="panel missing-route"><h1>找不到该页面</h1><a href="#/" className="text-link">返回市场总览</a></div>;
  else if (!marketData) content = market.loading ? <Loading /> :
    <DataError error={lastKnownUpdate ? `${marketError} 最近成功更新 ${lastKnownUpdate}（北京）。` : marketError} retry={retry} />;
  else if (code) content = <StockPage key={code} code={code} market={marketData} watched={watchlist.includes(code)} toggleWatch={toggleWatch} />;
  else if (path === '/watchlist') content = <WatchlistPage market={marketData} watchlist={watchlist} toggleWatch={toggleWatch} />;
  else if (path === '/screener') content = <ScreenerPage market={marketData} watchlist={watchlist} toggleWatch={toggleWatch} />;
  else if (path === '/backtests') content = <BacktestsPage market={marketData} />;
  else if (path === '/review') content = <ReviewPage market={marketData} watchlist={watchlist} />;
  else if (path === '/portfolio') content = <PortfolioPage market={marketData} />;
  else content = <Dashboard market={marketData} watchlist={watchlist} toggleWatch={toggleWatch} />;

  const dataLabel = mode === 'demo' ? '演示数据' : market.stale || lastFailed ? '上次有效快照' : marketData ? '收盘快照' : '数据未就绪';
  const notices = marketData && [
    mode === 'demo' ? '正在查看合成演示行情，价格、指标和回测结果仅用于演示。' : '',
    market.stale ? '读取静态文件失败，正在使用浏览器中的上次有效快照。' : '',
    lastFailed ? `最近更新失败，当前展示有效快照。失败尝试时间 ${chinaDateTime(status.data?.attemptedAt)}。` : '',
    oldLive ? `最新可用交易日为 ${tradeDate}，请留意数据时效。` : '',
  ].filter(Boolean);

  return <div className="app-shell">
    <a className="skip-link" href="#main-content" onClick={event => {
      event.preventDefault();
      document.getElementById('main-content')?.focus();
    }}>跳到主要内容</a>
    <header className="topbar">
      <div className="topbar-brand">
        <a className="brand" href="#/" aria-label="观潮市场研究台，返回首页">
          <img src={import.meta.env.BASE_URL + 'mark.svg'} alt="" width="29" height="29" />
          <span><strong>观潮</strong><small>市场研究台</small></span>
        </a>
      </div>
      <div className="topbar-main">
        <button className="icon-button mobile-menu" type="button" aria-expanded={menuOpen}
          aria-controls="sidebar" aria-label={menuOpen ? '关闭导航' : '打开导航'} onClick={() => setMenuOpen(open => !open)}>
          {menuOpen ? <X size={22} /> : <Menu size={22} />}
        </button>
        <StockSearch quotes={quotes} />
        <a className="data-badge" href="#/settings" title={`快照生成时间 ${chinaDateTime(marketData?.meta.generatedAt)}`}><i aria-hidden="true" />{dataLabel}</a>
      </div>
    </header>
    {menuOpen && <button className="mobile-scrim" type="button" tabIndex={-1} aria-label="关闭菜单" onClick={() => setMenuOpen(false)} />}
    <aside id="sidebar" className={`sidebar ${menuOpen ? 'is-open' : ''}`}>
      <nav aria-label="主导航">
        {groups.map(group => <div className="nav-group" key={group.name}><p>{group.name}</p>
          {group.items.map(({ path: href, name, icon: Icon }) => <a key={href} href={`#${href}`}
            aria-current={path === href ? 'page' : undefined} onClick={() => setMenuOpen(false)}><Icon size={17} aria-hidden="true" />{name}</a>)}
        </div>)}
      </nav>
      <a className="sidebar-market" href="#/settings"><Activity size={17} aria-hidden="true" /><span><strong>A 股观察</strong><small>{tradeDate ?? '快照待加载'}</small></span><ChevronUp size={14} aria-hidden="true" /></a>
    </aside>
    <main id="main-content" className="canvas" tabIndex={-1}>
      {!!notices?.length && <div className="market-notice" role="status">
        <i aria-hidden="true" /><span>{notices.join(' ')}</span><a href="#/settings">数据状态</a>
      </div>}
      <PageBoundary key={path}><Suspense fallback={<Loading label="正在加载页面" />}>{content}</Suspense></PageBoundary>
      <footer className="footer"><p>{DISCLAIMER}</p><div><a href="https://www.tradingview.com/" target="_blank" rel="noreferrer">TradingView Lightweight Charts™</a> · Copyright (с) 2025 TradingView, Inc. · <a href={import.meta.env.BASE_URL + 'third-party/NOTICE.txt'}>第三方许可</a></div></footer>
    </main>
  </div>;
}
