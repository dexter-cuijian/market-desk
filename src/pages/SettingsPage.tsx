import { Download, FileUp, RefreshCw } from 'lucide-react';
import { useRef, useState } from 'react';
import { EmptyState } from '../components/ui';
import { DISCLAIMER } from '../data/types';
import type { MarketOverview, UpdateStatus } from '../data/types';
import { isIndicatorSettings } from '../indicators/catalog';
import { defaultWatchlist, isWatchlist, readLocal, writeLocal } from '../stores/local';
import { chinaDateTime } from '../utils/format';
import { isHoldings } from './PortfolioPage';
import { isJournal } from './ReviewPage';
import { isScreens } from './ScreenerPage';

const validators = { watchlist: isWatchlist, screens: isScreens, journal: isJournal, holdings: isHoldings, indicators: isIndicatorSettings };
const MAX_FILE_SIZE = 2 * 1024 * 1024;
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

export function SettingsPage({ market, status, stale, refresh }: {
  market: MarketOverview | null; status: UpdateStatus | null; stale: boolean; refresh: () => void;
}) {
  const [feedback, setFeedback] = useState('');
  const picker = useRef<HTMLInputElement>(null);
  const seededStatus = market?.meta.mode === 'demo' && status?.source === market.meta.source;

  function exportSettings() {
    const settings: Record<string, unknown> = {};
    for (const [key, validator] of Object.entries(validators)) {
      const raw = readLocal(key);
      if (raw == null) {
        if (key === 'watchlist') settings[key] = defaultWatchlist;
        continue;
      }
      try {
        const value: unknown = JSON.parse(raw);
        if (validator(value)) settings[key] = value;
      } catch { /* Omit malformed local values. */ }
    }
    const blob = new Blob([JSON.stringify({ format: 'market-desk-settings', version: 1, exportedAt: new Date().toISOString(), settings }, null, 2)], {
      type: 'application/json',
    });
    const href = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = href;
    link.download = 'market-desk-settings.json';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(href), 1000);
    setFeedback('已生成配置备份。备份可能包含持仓和交易日志。');
  }

  async function importSettings(file?: File) {
    if (!file) return;
    setFeedback('');
    try {
      if (file.size > MAX_FILE_SIZE) throw new Error('文件超过 2 MB。');
      const parsed: unknown = JSON.parse(await file.text());
      if (!object(parsed) || parsed.format !== 'market-desk-settings' || parsed.version !== 1 || !object(parsed.settings)) {
        throw new Error('请选择由观潮导出的第 1 版配置文件。');
      }
      const entries = Object.entries(parsed.settings);
      if (!entries.length) throw new Error('备份中没有可导入的配置。');
      for (const [key, value] of entries) {
        if (!Object.hasOwn(validators, key) || !validators[key as keyof typeof validators](value)) {
          throw new Error(`配置项格式无效（${key.slice(0, 40)}）。`);
        }
      }
      let saved = true;
      for (const [key, value] of entries) saved = writeLocal(key, JSON.stringify(value)) && saved;
      setFeedback(saved ? `已导入 ${entries.length} 项配置。` : '已在当前页面导入配置。浏览器存储不可用，刷新后可能丢失。');
    } catch (error) {
      setFeedback(`导入失败。 ${error instanceof SyntaxError ? '文件不是有效的 JSON。' : (error as Error).message}`);
    }
  }

  return <div className="page-stack settings-page">
    <header className="page-heading"><div><h1>数据与设置</h1><p>查看快照来源和更新状态，备份此浏览器中的研究记录。</p></div></header>
    <section className="settings-section">
      <header><h2>数据快照</h2><p className="muted">GitHub Actions 更新收盘数据，页面读取随站点发布的 JSON。</p></header>
      <div className="panel settings-panel">
        {market ? <dl className="settings-facts">
          <div><dt>数据源</dt><dd>{market.meta.source}</dd></div>
          {market.totalsSources?.turnover && <div><dt>市场成交额来源</dt><dd>{market.totalsSources.turnover}</dd></div>}
          {market.totalsSources?.netFlow && <div><dt>主力资金流来源</dt><dd>{market.totalsSources.netFlow}</dd></div>}
          <div><dt>快照交易日</dt><dd>{market.meta.tradingDate}</dd></div>
          <div><dt>快照生成时间（北京）</dt><dd>{chinaDateTime(market.meta.generatedAt)}</dd></div>
          <div><dt>当前读取状态</dt><dd>{stale ? '使用浏览器缓存' : market.meta.mode === 'demo' ? '合成演示数据' : market.meta.degraded ? '部分字段缺失' : '已载入静态快照'}</dd></div>
          <div><dt>最近更新尝试（北京）</dt><dd>{seededStatus ? '尚未运行真实更新' : status ? `${chinaDateTime(status.attemptedAt)} · ${status.status === 'success' ? '成功' : '失败'}` : '暂无记录'}</dd></div>
          <div><dt>快照范围</dt><dd>{market.stocks.length} 只股票 · {market.indices.length} 项指数</dd></div>
        </dl> : <EmptyState>还没有可读取的行情快照。</EmptyState>}
        {status?.message && <p className="muted">{status.message}</p>}
        {!!market?.meta.warnings?.length && <ul className="settings-warnings">{market.meta.warnings.map(message => <li key={message}>{message}</li>)}</ul>}
        <button className="button" onClick={refresh}><RefreshCw size={15} /> 重新读取数据</button>
      </div>
    </section>
    <section className="settings-section">
      <header><h2>浏览器配置</h2><p className="muted">备份包含自选股、筛选方案、指标参数、交易日志与持仓。导入会替换文件中已有的配置项。</p></header>
      <div className="panel settings-panel">
        <div className="toolbar">
          <button className="button" onClick={exportSettings}><Download size={16} /> 导出配置</button>
          <button className="button" onClick={() => picker.current?.click()}><FileUp size={16} /> 导入 JSON</button>
          <input hidden ref={picker} type="file" accept=".json,application/json" onChange={event => {
            void importSettings(event.target.files?.[0]);
            event.target.value = '';
          }} />
        </div>
        <p className="muted" role="status">{feedback || '配置随浏览器与站点地址保存。换设备或地址时可用备份恢复。'}</p>
      </div>
    </section>
    <section className="settings-section">
      <header><h2>使用说明与风险声明</h2></header>
      <div className="panel settings-panel"><p>{DISCLAIMER}</p><p className="muted">A 股界面使用红色表示上涨、绿色表示下跌。破折号表示缺失字段。证券详情的收益默认用前复权收盘价计算，前复权是价格调整口径。</p></div>
    </section>
  </div>;
}
