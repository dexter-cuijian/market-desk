import { useState, type FormEvent } from 'react';
import { TrendChart } from '../charts/TrendChart';
import { useStocks } from '../data/client';
import type { MarketOverview, StockDetail } from '../data/types';
import { useLocalState } from '../stores/local';
import { calculatePortfolioRisk } from '../utils/risk';
import './research.css';

interface Holding {
  code: string;
  quantity: number;
  unitCost: number;
}

const A_SHARE = /^(?:sh|sz|bj)?\d{6}$/i;
const PRICE_LIMIT = 1e9;
const QUANTITY_LIMIT = 1e12;

export function isHoldings(value: unknown): value is Holding[] {
  return Array.isArray(value) && value.every((holding) => holding && typeof holding === 'object'
    && typeof holding.code === 'string' && A_SHARE.test(holding.code)
    && Number.isSafeInteger(holding.quantity) && holding.quantity > 0 && holding.quantity <= QUANTITY_LIMIT
    && typeof holding.unitCost === 'number' && Number.isFinite(holding.unitCost)
    && holding.unitCost > 0 && holding.unitCost <= PRICE_LIMIT)
    && new Set(value.map((holding) => holding.code.toUpperCase())).size === value.length;
}

function money(value: number | null) {
  return value == null ? '—' : value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function pct(value: number | null, signed = false) {
  return value == null ? '—' : `${signed && value > 0 ? '+' : ''}${(value * 100).toFixed(2)}%`;
}

function polarity(value: number | null) {
  return value ? value > 0 ? 'research-up' : 'research-down' : undefined;
}

function isCurrent(detail: StockDetail | undefined, { meta }: MarketOverview): detail is StockDetail {
  return !!detail && detail.meta.tradingDate === meta.tradingDate && detail.meta.mode === meta.mode
    && (meta.snapshotId ? detail.meta.snapshotId === meta.snapshotId : detail.meta.generatedAt === meta.generatedAt);
}

export function PortfolioPage({ market }: { market: MarketOverview }) {
  const [holdings, setHoldings] = useLocalState<Holding[]>('holdings', [], isHoldings);
  const [code, setCode] = useState('');
  const [quantity, setQuantity] = useState('');
  const [unitCost, setUnitCost] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const quotes = market.stocks.filter((stock) => A_SHARE.test(stock.code));
  const quotesByCode = new Map(quotes.map((quote) => [quote.code.toLowerCase(), quote]));
  const benchmarkCode = market.benchmark;
  const benchmarkLabel = market.indices.find((index) => index.code === benchmarkCode)?.name ?? benchmarkCode;
  const requestedCodes = holdings.length ? [...holdings.map((holding) => quotesByCode.get(holding.code.toLowerCase())?.code ?? holding.code.toLowerCase()), ...(benchmarkCode ? [benchmarkCode] : [])] : [];
  const history = useStocks(requestedCodes, market.meta.snapshotId);
  const positions = holdings.map((holding) => {
    const quote = quotesByCode.get(holding.code.toLowerCase());
    const detail = history.data[quote?.code ?? holding.code.toLowerCase()];
    const price = quote?.price ?? (isCurrent(detail, market) ? detail.price : null);
    const mark = price == null ? NaN : price * holding.quantity;
    const value = Number.isFinite(mark) && mark > 0 ? mark : null;
    const invested = holding.unitCost * holding.quantity;
    return {
      ...holding,
      name: quote?.name ?? detail?.name ?? holding.code,
      industry: quote?.industry ?? detail?.industry ?? '未分类',
      value,
      invested,
      gain: value == null ? null : value - invested,
      candles: isCurrent(detail, market) ? detail.candles.qfq : [],
    };
  });
  const totalCost = positions.reduce((sum, position) => sum + position.invested, 0);
  const fullyPriced = positions.length > 0 && positions.every((position) => position.value != null);
  const totalValue = fullyPriced ? positions.reduce((sum, position) => sum + position.value!, 0) : null;
  const gain = totalValue == null ? null : totalValue - totalCost;
  const industries = new Map<string, number>();
  if (totalValue != null) {
    for (const position of positions) {
      industries.set(position.industry, (industries.get(position.industry) ?? 0) + position.value! / totalValue);
    }
  }
  const weights = totalValue != null ? positions.map((position) => position.value! / totalValue) : [];
  const benchmarkDetail = history.data[benchmarkCode];
  const benchmark = isCurrent(benchmarkDetail, market) ? benchmarkDetail.candles : null;
  const risk = totalValue != null ? calculatePortfolioRisk(
    positions.map((position) => ({ code: position.code, value: position.value!, candles: position.candles })),
    benchmark?.qfq.length ? benchmark.qfq : benchmark?.raw,
  ) : null;
  const comparison = risk?.comparison;

  function resetForm() {
    setEditing(null);
    setCode('');
    setQuantity('');
    setUnitCost('');
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const holding = { code, quantity: Number(quantity), unitCost: Number(unitCost) };
    if (!isHoldings([holding])) {
      setNotice('请选择 A 股标的，并填写有效的持股数量和每股成本。');
      return;
    }
    if (holdings.some((item) => item.code.toUpperCase() === code.toUpperCase() && item.code !== editing)) {
      setNotice('该股票已有持仓，请编辑已有记录。');
      return;
    }
    setHoldings((items) => editing ? items.map((item) => item.code === editing ? holding : item) : [...items, holding]);
    resetForm();
    setNotice(editing ? '已更新持仓。' : '已添加持仓。');
  }

  return (
    <div className="research-page">
      <header className="research-head">
        <div><h1>组合与风控</h1><p>记录 A 股持仓，查看估值、分布和历史风险。</p></div>
        <time dateTime={market.meta.tradingDate}>{market.meta.tradingDate}</time>
      </header>
      <section className="panel" aria-labelledby="portfolio-value">
        <div className="panel-header"><div><h2 id="portfolio-value">持仓快照</h2><p className="research-caption">价格取当前交易日快照 · 金额均为人民币</p></div></div>
        <dl className="metric-grid research-metrics">
          <div><dt>持仓市值（元）</dt><dd className="research-number">{money(totalValue)}</dd></div>
          <div><dt>持仓成本（元）</dt><dd className="research-number">{money(positions.length ? totalCost : null)}</dd></div>
          <div><dt>浮动盈亏（元）</dt><dd className={`research-number ${polarity(gain) ?? ''}`}>{gain != null && gain > 0 ? '+' : ''}{money(gain)}</dd></div>
          <div><dt>浮动收益率</dt><dd className={`research-number ${polarity(gain) ?? ''}`}>{pct(gain == null ? null : gain / totalCost, true)}</dd></div>
        </dl>
        {positions.length > 0 && !fullyPriced && <p className="research-method research-warning" role="status">有持仓缺少本期有效价格，组合总市值、总盈亏和权重暂不可计算。</p>}
      </section>
      <section className="panel" aria-labelledby="portfolio-holdings">
        <div className="panel-header"><div><h2 id="portfolio-holdings">我的持仓</h2><p className="research-caption">以每股平均成本记账。数据仅保存在当前浏览器。</p></div></div>
        <form className="research-body" onSubmit={submit}>
          <div className="research-forms">
            <label className="research-field">股票<select required disabled={editing != null} value={code} onChange={(event) => setCode(event.target.value)}><option value="">选择 A 股标的</option>
              {editing && !quotes.some((quote) => quote.code === editing) && <option value={editing}>{quotesByCode.get(editing.toLowerCase())?.name ?? editing} · {editing}</option>}
              {quotes.map((quote) => <option key={quote.code} value={quote.code}>{quote.name} · {quote.code}</option>)}
            </select></label>
            <label className="research-field">持股数量（股）<input type="number" min="1" max={QUANTITY_LIMIT} step="1" required value={quantity} onChange={(event) => setQuantity(event.target.value)} /></label>
            <label className="research-field">每股成本（元）<input type="number" min="0.000001" max={PRICE_LIMIT} step="any" required value={unitCost} onChange={(event) => setUnitCost(event.target.value)} /></label>
          </div>
          <div className="research-actions">
            <button className="button" type="submit">{editing ? '保存修改' : '添加持仓'}</button>
            {editing && <button className="button" type="button" onClick={() => { resetForm(); setNotice(''); }}>取消编辑</button>}
            {notice && <p className="research-caption" role="status">{notice}</p>}
          </div>
        </form>
        {positions.length ? <div className="table-scroll" tabIndex={0} role="region" aria-label="持仓列表，可横向滚动">
          <table className="data-table research-table"><thead><tr>{['股票', '行业', '数量（股）', '每股成本', '市值（元）', '盈亏（元）', '权重', '操作'].map((heading) => <th key={heading} scope="col">{heading}</th>)}</tr></thead>
            <tbody>{positions.map((position) => (
              <tr key={position.code}>
                <td><a href={`#/stock/${quotesByCode.get(position.code.toLowerCase())?.code ?? position.code.toLowerCase()}`}>{position.name}<small>{position.code}</small></a></td>
                <td>{position.industry}</td><td>{position.quantity.toLocaleString('zh-CN')}</td><td>{money(position.unitCost)}</td><td>{money(position.value)}</td>
                <td className={polarity(position.gain)}>{position.gain != null && position.gain > 0 ? '+' : ''}{money(position.gain)}</td>
                <td>{pct(totalValue == null ? null : position.value! / totalValue)}</td>
                <td><div className="research-actions research-table-actions">
                  <button type="button" className="button" aria-label={`编辑 ${position.name}`} onClick={() => {
                    setEditing(position.code);
                    setCode(position.code);
                    setQuantity(String(position.quantity));
                    setUnitCost(String(position.unitCost));
                    setNotice(`正在编辑 ${position.name} 的持仓。`);
                  }}>编辑</button>
                  <button type="button" className="button" aria-label={`删除 ${position.name}`} onClick={() => {
                    setHoldings((items) => items.filter((item) => item.code !== position.code));
                    if (editing === position.code) resetForm();
                    setNotice('已删除持仓。');
                  }}>删除</button>
                </div></td>
              </tr>
            ))}</tbody>
          </table>
        </div> : <p className="empty-state">添加一只股票后，即可查看持仓市值和权重。</p>}
      </section>
      <div className="research-split">
        <section className="panel" aria-labelledby="portfolio-risk">
          <div className="panel-header"><div><h2 id="portfolio-risk">历史风险</h2><p className="research-caption">回放当前权重 · 日频净值从 1 起算</p></div></div>
          <dl className="metric-grid research-metrics">
            <div><dt>年化波动率</dt><dd className="research-number">{pct(risk?.annualizedVolatility ?? null)}</dd></div>
            <div><dt>最大回撤</dt><dd className="research-number">{pct(risk ? Math.abs(risk.maxDrawdown) : null)}</dd></div>
            <div><dt>最大单股权重</dt><dd className="research-number">{pct(weights.length ? Math.max(...weights) : null)}</dd></div>
            <div><dt>集中度（HHI）</dt><dd className="research-number">{weights.length ? weights.reduce((sum, weight) => sum + weight ** 2, 0).toFixed(3) : '—'}</dd></div>
          </dl>
          <div className="research-body">
            {history.loading && <p className="research-caption" role="status">正在读取组合历史行情…</p>}
            {history.error && <div className="research-actions"><p className="research-warning" role="status">{history.error}</p><button className="button" type="button" onClick={history.retry}>重试</button></div>}
            {history.stale && <p className="research-warning">有历史行情来自缓存，计算只使用与当前快照一致的数据。</p>}
            {risk ? <>
              <TrendChart points={risk.equity} height={220} color="#88ddb4" label="固定权重组合历史净值" />
              <p className="research-caption">{risk.equity[0].date} 至 {risk.equity[risk.equity.length - 1].date} · {risk.observations} 期收益</p>
            </> : !history.loading && <p className="empty-state">{positions.length ? '需要有效持仓报价及至少 20 期连续共用的前复权日收益。' : '添加持仓后计算历史风险。'}</p>}
          </div>
          <details className="research-method"><summary>历史风险口径</summary>
            <p>使用各持仓当前市值权重，每日按同一权重再平衡，取最近 120 期内连续且起止日期一致的前复权收盘收益，至少 20 期。未计交易成本。该曲线模拟当前配置在历史上的走势。</p>
            <p>年化波动率用收益样本标准差乘以 √252。最大回撤为净值从历史峰值跌落的最大幅度。HHI 是各当前权重平方之和，越大代表持仓越集中。</p>
            <p>单股风险贡献比例为该股票权重乘以股票和组合收益的样本协方差，再除以组合收益方差。负值表示历史协方差抵消了部分组合风险。组合方差为零时贡献比例不可用。</p>
          </details>
        </section>
        <div className="research-page">
          <section className="panel" aria-labelledby="portfolio-industry">
            <div className="panel-header"><h2 id="portfolio-industry">行业分布</h2><span className="research-caption">按当前市值</span></div>
            {industries.size ? <div className="research-body">{[...industries].sort((a, b) => b[1] - a[1]).map(([industry, weight]) => (
              <div key={industry} className="research-allocation"><span>{industry}</span><div aria-hidden="true"><span style={{ width: `${weight * 100}%` }} /></div><strong className="research-number">{pct(weight)}</strong></div>
            ))}</div> : <p className="empty-state">全部持仓有报价后可查看行业权重。</p>}
          </section>
          <section className="panel" aria-labelledby="portfolio-benchmark">
            <div className="panel-header"><h2 id="portfolio-benchmark">基准对比</h2><span className="research-caption">{benchmarkLabel || '暂无基准'}</span></div>
            <dl className="metric-grid research-metrics">
              <div><dt>组合收益</dt><dd>{pct(comparison?.portfolioReturn ?? null, true)}</dd></div>
              <div><dt>基准收益</dt><dd>{pct(comparison?.benchmarkReturn ?? null, true)}</dd></div>
              <div><dt>超额收益</dt><dd>{pct(comparison ? comparison.portfolioReturn - comparison.benchmarkReturn : null, true)}</dd></div>
            </dl>
            <div className="research-body"><p className="research-caption">{comparison ? `${comparison.start} 至 ${comparison.end} · ${comparison.observations} 期同区间收盘收益` : '基准对比需要至少 20 期连续共用的收益。'}</p></div>
          </section>
        </div>
      </div>
      <section className="panel" aria-labelledby="portfolio-contribution">
        <div className="panel-header"><div><h2 id="portfolio-contribution">单股风险贡献</h2><p className="research-caption">比较市值权重与对组合历史波动的贡献比例</p></div></div>
        {risk ? <div className="table-scroll" tabIndex={0} role="region" aria-label="风险贡献，可横向滚动">
          <table className="data-table research-table"><thead><tr><th scope="col">股票</th><th scope="col">当前权重</th><th scope="col">波动贡献比例</th></tr></thead><tbody>
            {risk.contributions.map((contribution) => <tr key={contribution.code}><td>{positions.find((position) => position.code === contribution.code)?.name ?? contribution.code}<small>{contribution.code}</small></td><td>{pct(contribution.weight)}</td><td>{pct(contribution.share, true)}</td></tr>)}
          </tbody></table>
        </div> : <p className="empty-state">组合历史风险可计算后显示贡献明细。</p>}
      </section>
    </div>
  );
}
