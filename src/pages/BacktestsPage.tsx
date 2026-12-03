import { useState } from 'react';
import { TrendChart } from '../charts/TrendChart';
import { useStocks } from '../data/client';
import type { MarketOverview } from '../data/types';
import './research.css';

const STRATEGIES = [
  { id: 'dual-ma', name: '双均线', rule: 'MA5 高于 MA20 时持仓，否则空仓。' },
  { id: 'macd', name: 'MACD', rule: '至少积累 26 个交易日后，DIF 高于 DEA 时持仓，否则空仓。' },
  { id: 'rsi', name: 'RSI 反转', rule: 'RSI12 低于 30 入场，高于 70 离场。' },
  { id: 'boll', name: '布林带回归', rule: '收盘价跌破下轨入场，回到中轨时离场。' },
  { id: 'breakout', name: '突破策略', rule: '收盘价高于此前 20 日高点入场，低于此前 10 日低点离场。' },
] as const;

type StrategyId = (typeof STRATEGIES)[number]['id'];

function pct(value: number | null, signed = false) {
  return value == null ? '—' : `${signed && value > 0 ? '+' : ''}${(value * 100).toFixed(2)}%`;
}

export function BacktestsPage({ market }: { market: MarketOverview }) {
  const [chosen, setChosen] = useState('');
  const [strategyId, setStrategyId] = useState<StrategyId>('dual-ma');
  const stocks = market.stocks.filter((stock) => /^(?:SH|SZ|BJ)[.:-]?\d{6}$|^\d{6}(?:[.:-]?(?:SH|SZ|BJ))?$/i.test(stock.code));
  const active = stocks.find((stock) => stock.code === chosen) ?? stocks[0];
  const detail = useStocks(active ? [active.code] : [], market.meta.snapshotId);
  const record = active ? detail.data[active.code] : undefined;
  const results = new Map(record?.backtests.map((result) => [result.id, result]));
  const selected = STRATEGIES.find((strategy) => strategy.id === strategyId)!;
  const result = results.get(strategyId);
  const equity = result?.equity ?? [];

  return (
    <div className="research-page">
      <header className="research-head">
        <div><h1>策略回测</h1><p>在同一标的上比较五种预计算策略的收益和风险。</p></div>
        <time dateTime={market.meta.tradingDate}>{market.meta.tradingDate}</time>
      </header>
      <section className="panel" aria-labelledby="backtest-chart">
        <div className="panel-header"><div><h2 id="backtest-chart">策略净值</h2><p className="research-caption">初始净值为 1 · 假设交易成本见回测口径</p></div>
          <label className="research-field">回测标的<select value={active?.code ?? ''} disabled={!stocks.length} onChange={(event) => setChosen(event.target.value)}>
            {!stocks.length && <option value="">暂无标的</option>}
            {stocks.map((stock) => <option key={stock.code} value={stock.code}>{stock.name} · {stock.code}</option>)}
          </select></label>
        </div>
        <div className="research-body">
          <div className="research-tabs" role="group" aria-label="回测策略">
            {STRATEGIES.map((strategy) => <button key={strategy.id} type="button" aria-pressed={strategy.id === strategyId} onClick={() => setStrategyId(strategy.id)}>{strategy.name}</button>)}
          </div>
          <p className="research-caption">{selected.rule}</p>
          {detail.loading && <p className="research-caption" role="status">正在读取预计算结果…</p>}
          {detail.error && <div className="research-actions"><p className="research-warning" role="status">{detail.error}</p><button className="button" type="button" onClick={detail.retry}>重试</button></div>}
          {detail.stale && <p className="research-warning">当前为缓存结果，回测区间以图上日期为准。</p>}
          {equity.length > 1 ? <>
            <TrendChart points={equity} height={295} label={`${active?.name ?? ''} ${selected.name}策略净值`} color="#89dcb1" />
            <p className="research-caption">{equity[0].date} 至 {equity[equity.length - 1].date}{record?.meta.mode === 'demo' ? ' · 演示样本' : ''}</p>
          </> : !detail.loading && <p className="empty-state">当前标的没有这项策略的有效预计算净值。</p>}
        </div>
        <dl className="metric-grid research-metrics">
          <div><dt>年化收益</dt><dd className={result?.annualized ? result.annualized > 0 ? 'research-up' : 'research-down' : undefined}>{pct(result?.annualized ?? null, true)}</dd></div>
          <div><dt>最大回撤</dt><dd>{pct(result?.maxDrawdown == null ? null : Math.abs(result.maxDrawdown))}</dd></div>
          <div><dt>胜率</dt><dd>{pct(result?.winRate ?? null)}</dd></div>
          <div><dt>已完成交易</dt><dd>{result?.trades ?? '—'}</dd></div>
          <div><dt>夏普比率</dt><dd>{result?.sharpe?.toFixed(2) ?? '—'}</dd></div>
        </dl>
      </section>
      <section className="panel" aria-labelledby="backtest-matrix">
        <div className="panel-header"><div><h2 id="backtest-matrix">同标的策略对照</h2><p className="research-caption">选择策略可切换上方净值曲线。</p></div></div>
        <div className="table-scroll" tabIndex={0} role="region" aria-label="策略绩效对照，可横向滚动">
          <table className="data-table research-table"><thead><tr>{['策略', '年化收益', '最大回撤', '胜率', '已完成交易', '夏普比率'].map((heading) => <th key={heading} scope="col">{heading}</th>)}</tr></thead>
            <tbody>{STRATEGIES.map((strategy) => {
              const item = results.get(strategy.id);
              return <tr key={strategy.id}>
                <td><button className="button" type="button" aria-pressed={strategy.id === strategyId} onClick={() => setStrategyId(strategy.id)}>{strategy.name}</button></td>
                <td>{pct(item?.annualized ?? null, true)}</td><td>{pct(item?.maxDrawdown == null ? null : Math.abs(item.maxDrawdown))}</td>
                <td>{pct(item?.winRate ?? null)}</td><td>{item?.trades ?? '—'}</td><td>{item?.sharpe?.toFixed(2) ?? '—'}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>
        <details className="research-method"><summary>回测口径和交易假设</summary>
          <p>策略在收盘后生成信号，在下一交易日开盘且成交量大于零时模拟成交。只做多，支持小数股，入场时使用全部可用资金。买卖两侧各计佣金 0.03% 和滑点 0.05%，其余费用未计。</p>
          <p>持仓按每日收盘价计入净值，末日未平仓头寸保留。已完成交易和胜率按完整买卖回合统计。年化基于 252 个交易日，夏普比率的无风险利率取 0。</p>
          <p>回测用于个人研究。历史结果不代表未来收益。</p>
        </details>
      </section>
    </div>
  );
}
