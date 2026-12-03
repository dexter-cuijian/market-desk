import { useState, type FormEvent } from 'react';
import { Bookmark, Star } from 'lucide-react';
import type { MarketOverview, Quote, ScreeningFacts } from '../data/types';
import { useLocalState } from '../stores/local';
import './research.css';

type Signal = Exclude<keyof ScreeningFacts, 'volatility20'> | 'volumeSurge';

const SIGNALS: [Signal, string][] = [
  ['bullishMA', '均线多头排列'],
  ['macdCross', 'MACD 金叉'],
  ['rsiOversold', 'RSI 超卖'],
  ['volumeSurge', '放量（量比 ≥ 1.5）'],
  ['volumeBreakout', '放量突破'],
  ['high20', '20 日新高'],
  ['volumeExpansion', '连续 3 日放量'],
];

interface Filters {
  query: string;
  industry: string;
  maxPE: string;
  maxPEG: string;
  maxVol: string;
  signals: Signal[];
}

interface SavedScreen {
  id: string;
  name: string;
  filters: Filters;
}

const EMPTY: Filters = { query: '', industry: '', maxPE: '', maxPEG: '', maxVol: '', signals: [] };
const FILTER_FIELDS = ['query', 'industry', 'maxPE', 'maxPEG', 'maxVol'] as const;
const NUMERIC_FIELDS = ['maxPE', 'maxPEG', 'maxVol'] as const;

const PRESETS: { name: string; filters: Filters }[] = [
  { name: '低估值', filters: { ...EMPTY, maxPE: '20' } },
  { name: '低波动', filters: { ...EMPTY, maxVol: '30' } },
  { name: '趋势与放量', filters: { ...EMPTY, signals: ['bullishMA', 'volumeBreakout'] } },
];

function isFilters(value: unknown): value is Filters {
  if (!value || typeof value !== 'object') return false;
  const filters = value as Partial<Filters>;
  return FILTER_FIELDS.every((field) => typeof filters[field] === 'string' && filters[field]!.length <= 100)
    && NUMERIC_FIELDS.every((field) => filters[field] === '' || (Number.isFinite(Number(filters[field])) && Number(filters[field]) >= 0))
    && Array.isArray(filters.signals) && filters.signals.every((signal) => SIGNALS.some(([key]) => key === signal));
}

export function isScreens(value: unknown): value is SavedScreen[] {
  return Array.isArray(value) && value.every((entry) => entry && typeof entry === 'object'
    && typeof entry.id === 'string' && typeof entry.name === 'string' && entry.name.length > 0 && entry.name.length <= 48
    && isFilters(entry.filters)) && new Set(value.map((entry) => entry.id)).size === value.length;
}

function peg(quote: Quote) {
  if (quote.pe == null || quote.pe <= 0 || quote.growth == null || quote.growth <= 0) return null;
  const value = quote.pe / (quote.growth * 100);
  return Number.isFinite(value) ? value : null;
}

function matches(quote: Quote, filters: Filters) {
  const query = filters.query.trim().toLocaleLowerCase('zh-CN');
  const pegValue = filters.maxPEG ? peg(quote) : null;
  return (!query || `${quote.code} ${quote.name}`.toLocaleLowerCase('zh-CN').includes(query))
    && (!filters.industry || quote.industry === filters.industry)
    && (!filters.maxPE || (quote.pe != null && quote.pe > 0 && quote.pe <= Number(filters.maxPE)))
    && (!filters.maxPEG || (pegValue != null && pegValue <= Number(filters.maxPEG)))
    && (!filters.maxVol || (quote.screen.volatility20 != null && quote.screen.volatility20 <= Number(filters.maxVol) / 100))
    && filters.signals.every((signal) => signal === 'volumeSurge'
      ? quote.volumeRatio != null && quote.volumeRatio >= 1.5
      : quote.screen[signal] === true);
}

const PAGE_SIZE = 25;

interface ScreenerProps {
  market: MarketOverview;
  watchlist: string[];
  toggleWatch: (code: string) => void;
}

export function ScreenerPage({ market, watchlist, toggleWatch }: ScreenerProps) {
  const [filters, setFilters] = useState<Filters>(EMPTY);
  const [screens, setScreens] = useLocalState<SavedScreen[]>('screens', [], isScreens);
  const [savedId, setSavedId] = useState('');
  const [name, setName] = useState('');
  const [message, setMessage] = useState('');
  const [page, setPage] = useState(1);
  const aShares = market.stocks.filter((quote) => /^(?:SH|SZ|BJ)[.:-]?\d{6}$|^\d{6}(?:[.:-]?(?:SH|SZ|BJ))?$/i.test(quote.code));
  const industries = [...new Set(aShares.flatMap((quote) => quote.industry ? [quote.industry] : []))]
    .sort((left, right) => left.localeCompare(right, 'zh-CN'));
  const results = aShares.filter((quote) => matches(quote, filters));
  const pageCount = Math.max(1, Math.ceil(results.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const rows = results.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  function update(next: Filters) {
    setFilters(next);
    setPage(1);
    setMessage('');
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const screenName = name.trim();
    if (!screenName || !isFilters(filters)) {
      setMessage('请填写方案名称并检查筛选条件。');
      return;
    }
    const existing = screens.find((screen) => screen.name === screenName);
    const id = existing?.id ?? crypto.randomUUID();
    const screen = { id, name: screenName, filters };
    setScreens((items) => existing ? items.map((item) => item.id === id ? screen : item) : [...items, screen]);
    setSavedId(id);
    setName('');
    setMessage(existing ? '已更新同名方案。' : '已保存筛选方案。');
  }

  return (
    <div className="research-page">
      <header className="research-head">
        <div><h1>股票筛选</h1><p>在本期 A 股快照中组合估值与技术条件。</p></div>
        <time dateTime={market.meta.tradingDate}>{market.meta.tradingDate}</time>
      </header>
      <section className="panel" aria-labelledby="screen-conditions">
        <div className="panel-header"><div><h2 id="screen-conditions">筛选条件</h2><p className="research-caption">已选条件取交集。缺失值不会命中对应条件。</p></div><button type="button" className="button" onClick={() => { update(EMPTY); setSavedId(''); }}>清空条件</button></div>
        <div className="research-body">
          <div className="research-forms">
            <label className="research-field">名称或代码<input value={filters.query} placeholder="输入股票名称或代码" maxLength={100} onChange={(event) => update({ ...filters, query: event.target.value })} /></label>
            <label className="research-field">行业<select value={filters.industry} onChange={(event) => update({ ...filters, industry: event.target.value })}><option value="">全部行业</option>{filters.industry && !industries.includes(filters.industry) && <option value={filters.industry}>{filters.industry}（当前未收录）</option>}{industries.map((industry) => <option key={industry}>{industry}</option>)}</select></label>
            <label className="research-field">PE 上限（倍）<input type="number" min="0" step="any" placeholder="不限" value={filters.maxPE} onChange={(event) => update({ ...filters, maxPE: event.target.value })} /></label>
            <label className="research-field">PEG 上限（倍）<input type="number" min="0" step="any" placeholder="不限" value={filters.maxPEG} onChange={(event) => update({ ...filters, maxPEG: event.target.value })} /></label>
            <label className="research-field">20 日年化波动率上限（%）<input type="number" min="0" step="any" placeholder="不限" value={filters.maxVol} onChange={(event) => update({ ...filters, maxVol: event.target.value })} /></label>
          </div>
          <div className="research-options" aria-label="技术条件" role="group">
            {SIGNALS.map(([key, title]) => (
              <label key={key}><input type="checkbox" checked={filters.signals.includes(key)} onChange={(event) => update({ ...filters, signals: event.target.checked ? [...filters.signals, key] : filters.signals.filter((signal) => signal !== key) })} />{title}</label>
            ))}
          </div>
          <div className="research-actions" aria-label="内置方案" role="group">
            <span className="research-caption">快速方案</span>
            {PRESETS.map((preset) => <button className="button" type="button" key={preset.name} onClick={() => { update(preset.filters); setSavedId(''); }}>{preset.name}</button>)}
          </div>
          <div className="research-saved">
            <form className="research-actions" onSubmit={save}>
              <label className="research-field">保存当前条件<input value={name} onChange={(event) => setName(event.target.value)} required maxLength={48} placeholder="方案名称" /></label>
              <button className="button" type="submit"><Bookmark size={14} aria-hidden="true" /> 保存方案</button>
            </form>
            <div className="research-actions">
              <label className="research-field">已保存方案<select value={savedId} onChange={(event) => {
                setSavedId(event.target.value);
                const screen = screens.find((item) => item.id === event.target.value);
                if (screen) update(screen.filters);
              }}><option value="">选择方案</option>{screens.map((screen) => <option key={screen.id} value={screen.id}>{screen.name}</option>)}</select></label>
              <button className="button" type="button" disabled={!savedId || !screens.some((screen) => screen.id === savedId)} onClick={() => {
                setScreens((items) => items.filter((item) => item.id !== savedId));
                setSavedId('');
                setMessage('已删除筛选方案。');
              }}>删除方案</button>
            </div>
          </div>
          {message && <p role="status" className="research-caption">{message}</p>}
        </div>
        <details className="research-method"><summary>估值和技术条件口径</summary><p>PEG 为正市盈率除以正盈利增速的百分数。缺少有效盈利增速时显示「—」。20 日年化波动率使用最近 20 期日收益的标准差乘以 √252。</p><p>连续放量要求最近 3 个交易日的成交量每天均高于前一日。放量突破要求收盘价高于此前 20 日最高价，且当日成交量至少为此前 5 日均量的 1.5 倍。</p></details>
      </section>
      <section className="panel" aria-labelledby="screen-results">
        <div className="panel-header"><h2 id="screen-results">筛选结果</h2><span className="research-caption" aria-live="polite">{results.length.toLocaleString('zh-CN')} 命中 / {aShares.length.toLocaleString('zh-CN')} 只样本</span></div>
        {rows.length ? <div className="table-scroll" tabIndex={0} role="region" aria-label="筛选结果，可横向滚动">
          <table className="data-table research-table">
            <thead><tr>{['股票', '行业', '最新价（元）', '涨跌幅', 'PE', '盈利增速', 'PEG', '20 日年化波动率', '自选'].map((heading) => <th key={heading} scope="col">{heading}</th>)}</tr></thead>
            <tbody>{rows.map((quote) => {
              const watched = watchlist.includes(quote.code);
              const pegValue = peg(quote);
              return <tr key={quote.code}>
                <td><a href={`#/stock/${quote.code}`}>{quote.name}<small>{quote.code}</small></a></td>
                <td>{quote.industry ?? '—'}</td><td>{quote.price?.toFixed(2) ?? '—'}</td>
                <td className={quote.change ? quote.change > 0 ? 'research-up' : 'research-down' : undefined}>{quote.change == null ? '—' : `${quote.change > 0 ? '+' : ''}${(quote.change * 100).toFixed(2)}%`}</td>
                <td>{quote.pe?.toFixed(2) ?? '—'}</td><td>{quote.growth == null ? '—' : `${(quote.growth * 100).toFixed(2)}%`}</td><td>{pegValue?.toFixed(2) ?? '—'}</td><td>{quote.screen.volatility20 == null ? '—' : `${(quote.screen.volatility20 * 100).toFixed(2)}%`}</td>
                <td><button type="button" className="button" aria-pressed={watched} aria-label={`${watched ? '取消自选' : '加入自选'} ${quote.name}`} onClick={() => toggleWatch(quote.code)}><Star size={16} fill={watched ? 'currentColor' : 'none'} aria-hidden="true" /></button></td>
              </tr>;
            })}</tbody>
          </table>
        </div> : <p className="empty-state">{aShares.length ? '没有符合当前条件的股票。' : '当前快照没有 A 股样本。'}</p>}
        {pageCount > 1 && <div className="research-body"><div className="research-actions" aria-label="筛选结果分页">
          <button className="button" type="button" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>上一页</button>
          <span className="research-caption">第 {currentPage} / {pageCount} 页</span>
          <button className="button" type="button" disabled={currentPage === pageCount} onClick={() => setPage(currentPage + 1)}>下一页</button>
        </div></div>}
      </section>
    </div>
  );
}
