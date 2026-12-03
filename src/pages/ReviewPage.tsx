import { useState, type FormEvent } from 'react';
import { useStocks } from '../data/client';
import type { MarketOverview } from '../data/types';
import { useLocalState } from '../stores/local';
import './research.css';

const SIDES = ['买入', '卖出', '观察'] as const;
type Side = (typeof SIDES)[number];

interface JournalEntry {
  id: string;
  date: string;
  symbol: string;
  side: Side;
  sizing: string;
  reason: string;
  reflection: string;
}

type JournalDraft = Omit<JournalEntry, 'id'>;

function todayInShanghai() {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date());
}

function emptyDraft(): JournalDraft {
  return { date: todayInShanghai(), symbol: '', side: '买入', sizing: '', reason: '', reflection: '' };
}

export function isJournal(value: unknown): value is JournalEntry[] {
  return Array.isArray(value) && value.every((item) => item && typeof item === 'object'
    && typeof item.id === 'string' && typeof item.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item.date)
    && SIDES.includes(item.side)
    && typeof item.symbol === 'string' && item.symbol.trim().length > 0 && item.symbol.length <= 32
    && typeof item.sizing === 'string' && item.sizing.length <= 100
    && typeof item.reason === 'string' && item.reason.trim().length > 0 && item.reason.length <= 1000
    && typeof item.reflection === 'string' && item.reflection.length <= 1000)
    && new Set(value.map((item) => item.id)).size === value.length;
}

function pct(value: number | null) {
  if (value == null) return '—';
  return `${value > 0 ? '+' : ''}${(value * 100).toFixed(2)}%`;
}

function polarity(value: number | null) {
  return value ? value > 0 ? 'research-up' : 'research-down' : undefined;
}

function amount(value: number | null) {
  return value == null ? '—' : `${(value / 1e8).toLocaleString('zh-CN', { maximumFractionDigits: 2 })} 亿`;
}

export function ReviewPage({ market, watchlist }: { market: MarketOverview; watchlist: string[] }) {
  const [mode, setMode] = useState<'index' | 'watchlist'>('index');
  const [windowSize, setWindowSize] = useState(30);
  const [chosen, setChosen] = useState<Record<'index' | 'watchlist', string>>({ index: '', watchlist: '' });
  const [journal, setJournal] = useLocalState<JournalEntry[]>('journal', [], isJournal);
  const [draft, setDraft] = useState<JournalDraft>(emptyDraft);
  const [editing, setEditing] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const stocks = new Map(market.stocks.map((stock) => [stock.code, stock.name]));
  const options = mode === 'index'
    ? market.indices.map(({ code, name }) => ({ code, name }))
    : watchlist.map((code) => ({ code, name: stocks.get(code) ?? code }));
  const active = options.find((entry) => entry.code === chosen[mode]) ?? options[0];
  const detail = useStocks(active ? [active.code] : [], market.meta.snapshotId);
  const entry = active ? detail.data[active.code] : undefined;
  const candles = entry?.candles.qfq.length ? entry.candles.qfq : entry?.candles.raw ?? [];
  const adjustment = entry?.candles.qfq.length ? '前复权' : '不复权';
  const periods = candles.slice(1).flatMap((candle, index) => {
    const prior = candles[index];
    const change = prior.close > 0 ? candle.close / prior.close - 1 : NaN;
    return Number.isFinite(change) ? [{ date: candle.date, change }] : [];
  }).slice(-windowSize);
  const leaders = market.sectors.filter((sector) => sector.change != null).slice().sort((a, b) => b.change! - a.change!);
  const positive = leaders.filter((item) => item.change! > 0).slice(0, 5);
  const negative = leaders.filter((item) => item.change! < 0).slice(-5).reverse();
  const sectorCaption = [`${market.meta.tradingDate} 收盘`, market.sectorSource,
    [...positive, ...negative].some(sector => sector.amount != null) ? '成交额以人民币计' : undefined,
  ].filter(Boolean).join(' · ');

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const updated = { ...draft, symbol: draft.symbol.trim(), reason: draft.reason.trim(), id: editing ?? crypto.randomUUID() };
    if (!isJournal([updated])) {
      setNotice('请填写日期、股票和交易理由。');
      return;
    }
    setJournal((items) => editing ? items.map((item) => item.id === editing ? updated : item) : [...items, updated]);
    setDraft(emptyDraft());
    setEditing(null);
    setNotice(editing ? '已更新交易日志。' : '已保存交易日志。');
  }

  return (
    <div className="research-page">
      <header className="research-head">
        <div><h1>每日复盘</h1><p>回看市场情绪、板块表现和自己的交易决策。</p></div>
        <time dateTime={market.meta.tradingDate}>{market.meta.tradingDate}</time>
      </header>
      <section className="panel" aria-labelledby="review-market">
        <div className="panel-header"><div><h2 id="review-market">盘面速览</h2><p className="research-caption">按快照收录的市场范围统计</p></div></div>
        <dl className="metric-grid research-metrics">
          <div><dt>市场情绪</dt><dd>{market.sentiment ?? '—'}</dd></div>
          <div><dt>上涨 / 下跌 / 平盘</dt><dd className="research-number"><span className="research-up">{market.breadth.up ?? '—'}</span> / <span className="research-down">{market.breadth.down ?? '—'}</span> / {market.breadth.flat ?? '—'}</dd></div>
          <div><dt>涨停 / 跌停</dt><dd className="research-number"><span className="research-up">{market.breadth.limitUp ?? '—'}</span> / <span className="research-down">{market.breadth.limitDown ?? '—'}</span></dd></div>
          <div><dt>成交额（人民币）</dt><dd className="research-number">{amount(market.turnover)}</dd></div>
          <div><dt>成交额较前一交易日</dt><dd className={polarity(market.turnoverChange)}>{pct(market.turnoverChange)}</dd></div>
        </dl>
      </section>
      <div className="research-split">
        <section className="panel" aria-labelledby="review-heatmap">
          <div className="panel-header"><h2 id="review-heatmap">日收益热力图</h2><div className="research-tabs" role="group" aria-label="热力图标的范围">
            <button type="button" aria-pressed={mode === 'index'} onClick={() => setMode('index')}>指数</button>
            <button type="button" aria-pressed={mode === 'watchlist'} onClick={() => setMode('watchlist')}>自选股</button>
          </div></div>
          <div className="research-body">
            <div className="research-forms">
              <label className="research-field">标的<select value={active?.code ?? ''} disabled={!options.length} onChange={(event) => setChosen({ ...chosen, [mode]: event.target.value })}>
                {!options.length && <option value="">暂无可选标的</option>}
                {options.map((option) => <option key={option.code} value={option.code}>{option.name}{option.name !== option.code ? ` · ${option.code}` : ''}</option>)}
              </select></label>
              <label className="research-field">交易日<select value={windowSize} onChange={(event) => setWindowSize(Number(event.target.value))}><option value={20}>近 20 日</option><option value={30}>近 30 日</option><option value={60}>近 60 日</option></select></label>
            </div>
            {detail.loading && <p className="research-caption" role="status">正在读取历史行情…</p>}
            {detail.error && <div className="research-actions"><p className="research-warning" role="status">{detail.error}</p><button className="button" type="button" onClick={detail.retry}>重试</button></div>}
            {detail.stale && <p className="research-warning">当前显示缓存行情，请查看覆盖日期。</p>}
            {periods.length ? <>
              <p className="research-caption">{periods[0].date} 至 {periods[periods.length - 1].date} · {adjustment} · 颜色深浅对应绝对涨跌幅。</p>
              <ol className="research-heatmap" aria-label="逐交易日收盘收益">
                {periods.map(({ date, change }) => (
                  <li key={date} title={`${date}：${pct(change)}`} className={polarity(change)} style={{
                    background: change ? `color-mix(in srgb, currentColor ${Math.min(25, 5 + Math.abs(change) * 300)}%, transparent)` : undefined,
                  }}><time dateTime={date}>{date.slice(5)}</time><span>{pct(change)}</span></li>
                ))}
              </ol>
            </> : !detail.loading && <p className="empty-state">{!active && mode === 'watchlist' ? '自选列表为空。将股票加入自选后可查看日收益。' : '当前标的的历史数据不足。'}</p>}
          </div>
        </section>
        <section className="panel" aria-labelledby="review-sectors">
          <div className="panel-header"><div><h2 id="review-sectors">板块强弱</h2><p className="research-caption">{sectorCaption}</p></div></div>
          {positive.length || negative.length ? <div className="research-body">
            {([['领涨板块', positive], ['领跌板块', negative]] as const).map(([label, rows]) => <div key={label}>
              <h3>{label}</h3>
              <ul className="research-list">{rows.map((sector) => (
                <li key={sector.name}><strong>{sector.name}</strong>{sector.amount != null && <span className="research-caption">{amount(sector.amount)}</span>}<span className={polarity(sector.change)}>{pct(sector.change)}</span></li>
              ))}</ul>
              {!rows.length && <p className="research-caption">本期没有对应板块。</p>}
            </div>)}
          </div> : <p className="empty-state">当前快照没有可排名的板块涨跌数据。</p>}
        </section>
      </div>
      <section className="panel" aria-labelledby="review-journal">
        <div className="panel-header"><div><h2 id="review-journal">交易日志</h2><p className="research-caption">仅保存在当前浏览器，可在设置中导出。</p></div></div>
        <form className="research-body" onSubmit={submit}>
          <div className="research-forms">
            <label className="research-field">日期<input type="date" required value={draft.date} onChange={(event) => setDraft({ ...draft, date: event.target.value })} /></label>
            <label className="research-field">股票<input required maxLength={32} value={draft.symbol} placeholder="名称或代码" onChange={(event) => setDraft({ ...draft, symbol: event.target.value })} /></label>
            <label className="research-field">操作<select value={draft.side} onChange={(event) => setDraft({ ...draft, side: event.target.value as Side })}>{SIDES.map((side) => <option key={side}>{side}</option>)}</select></label>
            <label className="research-field">仓位计划<input maxLength={100} value={draft.sizing} placeholder="如：200 股，目标仓位 5%" onChange={(event) => setDraft({ ...draft, sizing: event.target.value })} /></label>
            <label className="research-field research-wide">交易理由<textarea required maxLength={1000} value={draft.reason} onChange={(event) => setDraft({ ...draft, reason: event.target.value })} /></label>
            <label className="research-field research-wide">复盘记录<textarea maxLength={1000} value={draft.reflection} onChange={(event) => setDraft({ ...draft, reflection: event.target.value })} /></label>
          </div>
          <div className="research-actions"><button className="button" type="submit">{editing ? '保存修改' : '记入日志'}</button>{editing && <button className="button" type="button" onClick={() => { setEditing(null); setDraft(emptyDraft()); setNotice(''); }}>取消编辑</button>}{notice && <p className="research-caption" role="status">{notice}</p>}</div>
        </form>
        {journal.length ? <ol className="research-journal">{[...journal].sort((a, b) => b.date.localeCompare(a.date)).map((item) => (
          <li key={item.id}>
            <div className="research-journal-row"><div><strong>{item.symbol}</strong><span className="research-caption"> · {item.side} · <time dateTime={item.date}>{item.date}</time></span></div><div className="research-actions">
              <button className="button" type="button" onClick={() => { setDraft(item); setEditing(item.id); setNotice(`正在编辑 ${item.symbol} 的日志。`); }}>编辑</button>
              <button className="button" type="button" onClick={() => {
                setJournal((items) => items.filter((record) => record.id !== item.id));
                if (editing === item.id) { setEditing(null); setDraft(emptyDraft()); }
                setNotice('已删除交易日志。');
              }}>删除</button>
            </div></div>
            <dl><dt>交易理由</dt><dd>{item.reason}</dd>{item.sizing && <><dt>仓位计划</dt><dd>{item.sizing}</dd></>}{item.reflection && <><dt>复盘</dt><dd>{item.reflection}</dd></>}</dl>
          </li>
        ))}</ol> : <p className="empty-state">还没有交易日志。</p>}
      </section>
    </div>
  );
}
