import { ArrowLeft, ArrowUpRight, Bookmark } from 'lucide-react'
import { IntradayTrend } from '../charts/IntradayTrend'
import { KlineChart } from '../charts/KlineChart'
import { DataError, EmptyState, Loading, SectionHeading } from '../components/ui'
import { useStock } from '../data/client'
import { getIntradaySession, useLiveQuotes, useStockIntraday } from '../data/intraday'
import type { MarketOverview, Quote, StockDetail, Value } from '../data/types'
import { chinaDateTime, cny, direction, number, percent } from '../utils/format'
import '../charts/charts.css'

type StockPageProps = {
  code: string
  market: MarketOverview
  watched?: boolean
  toggleWatch?: (code: string) => void
}

type Metric = { label: string; value: string; tone?: string }

function Metrics({ metrics }: { metrics: Metric[] }) {
  return <dl className="stock-metric-grid">
    {metrics.map(({ label, value, tone }) => (
      <div key={label}><dt>{label}</dt><dd className={tone}>{value}</dd></div>
    ))}
  </dl>
}

function StockQuote({ quote, code, watched, toggleWatch, snapshotDate }: {
  quote: Quote
  code: string
  watched: boolean
  toggleWatch?: (code: string) => void
  snapshotDate?: string
}) {
  const quotes = useLiveQuotes(snapshotDate ? [code] : [])
  const observed = quotes.data?.[code]
  const live = observed?.tradingDate === getIntradaySession(quotes.now).date ? observed : undefined
  const change = live ? live.price / live.previousClose - 1 : quote.change
  return (
    <section className="panel stock-quote-panel">
      <div className="stock-quote-row">
        <div>
          <div className="stock-reference">
            <span>{quote.code}</span>
            {quote.market && <span>{quote.market}</span>}
            {quote.industry && <span>{quote.industry}</span>}
          </div>
          <h1>{quote.name}</h1>
          <div className="stock-quote-price">
            <strong>{number(live?.price ?? quote.price)}</strong>
            <span className={direction(change)}>{percent(change, true)}</span>
          </div>
          {snapshotDate && <p className="stock-quote-time muted">{live ? <>
            报价时间 <time dateTime={`${live.tradingDate}T${live.time}+08:00`}>{live.tradingDate} {live.time}</time>（北京时间） · 腾讯证券
          </> : <><time dateTime={snapshotDate}>{snapshotDate}</time> 收盘报价</>}</p>}
        </div>
        {toggleWatch && (
          <button className="button stock-bookmark" type="button" aria-pressed={watched} onClick={() => toggleWatch(code)}>
            <Bookmark size={17} fill={watched ? 'currentColor' : 'none'} aria-hidden="true" />
            {watched ? '已加入自选' : '加入自选'}
          </button>
        )}
      </div>
      {quotes.error && <div className="quote-update-status stock-quote-status">
        <span role="status">{quotes.error}</span>
        <button className="text-link" type="button" onClick={quotes.retry}>刷新行情</button>
      </div>}
      {live && <p className="stock-metrics-note muted">成交额等指标为 {snapshotDate} 收盘数据</p>}
      <Metrics metrics={[
        { label: '成交额', value: cny(quote.amount) },
        { label: '换手率', value: percent(quote.turnover) },
        { label: '量比', value: quote.volumeRatio == null ? '—' : `${number(quote.volumeRatio)} 倍` },
        { label: '总市值', value: cny(quote.marketCap) },
        { label: '近 5 日', value: percent(quote.returns.d5, true), tone: direction(quote.returns.d5) },
        { label: '近 20 日', value: percent(quote.returns.d20, true), tone: direction(quote.returns.d20) },
        { label: '近 60 日', value: percent(quote.returns.d60, true), tone: direction(quote.returns.d60) },
        { label: '年初至今', value: percent(quote.returns.ytd, true), tone: direction(quote.returns.ytd) },
      ]} />
    </section>
  )
}

function StockIntradayChart({ code, name }: { code: string; name: string }) {
  const intraday = useStockIntraday(code)
  const { date } = getIntradaySession(intraday.now)
  const series = intraday.data?.series?.tradingDate === date ? intraday.data.series : undefined
  const last = series?.points.at(-1)
  return <section className="panel stock-intraday" aria-label="当日分时走势">
    <SectionHeading title="当日分时走势" meta="腾讯证券 · 分钟行情（北京时间）"
      action={intraday.error && <button className="button" type="button" onClick={intraday.retry}>重试分时</button>} />
    {intraday.error && <p role="status" className="quote-update-status">
      {series ? '分时更新失败，显示最近可用走势。' : intraday.error}
    </p>}
    {series && last ? <>
      <IntradayTrend points={series.points} tradingDate={series.tradingDate} previousClose={series.previousClose}
        label={`${name} ${series.tradingDate} 当日分时走势，虚线为昨收参考价`} />
      <div className="chart-caption">
        <span>分时截至 <time dateTime={`${series.tradingDate}T${last.time}:00+08:00`}>{series.tradingDate} {last.time}</time></span>
        <span>昨收参考 {number(series.previousClose)}</span>
      </div>
    </> : <EmptyState>{intraday.loading ? '正在读取当日分时…' : '暂无当日分时行情。'}</EmptyState>}
  </section>
}

function Score({ label, value }: { label: string; value: Value }) {
  return <div className="stock-score">
    <span>{label}</span>
    <strong>{number(value, 0)}{value != null && <small>/100</small>}</strong>
    <div aria-hidden="true"><i style={{ width: value == null ? 0 : `${Math.max(0, Math.min(100, value))}%` }} /></div>
  </div>
}

function safeNewsUrl(url: string) {
  try {
    const parsed = new URL(url)
    return ['https:', 'http:'].includes(parsed.protocol) ? parsed.href : null
  } catch {
    return null
  }
}

function StockResearch({ detail, isIndex }: { detail: StockDetail; isIndex: boolean }) {
  const hasFinancial = detail.growth != null
  const hasValuation = [detail.pe, detail.pb, detail.dividendYield].some((value) => value != null)
  return (
    <>
      <div className="stock-module-row stock-technical-row">
        <section className="panel stock-module">
          <SectionHeading title="技术评分" meta="基于前复权价格、均线偏离及区间涨跌幅 · 满分 100" />
          <div className="stock-score-grid">
            <Score label="短期" value={detail.score.short} />
            <Score label="中期" value={detail.score.medium} />
            <Score label="长期" value={detail.score.long} />
          </div>
          {detail.score.signals.length > 0
            ? <ul className="stock-signals" aria-label="技术信号">
                {detail.score.signals.map((signal, index) => <li key={`${signal}-${index}`}>{signal}</li>)}
              </ul>
            : <p className="stock-no-data muted">当前快照暂无技术信号。</p>}
        </section>
        <section className="panel stock-module">
          <SectionHeading title="关键价位" meta={`按前复权行情计算 · 单位为${isIndex ? '点' : '元'}`} />
          <Metrics metrics={[
            { label: '参考支撑', value: number(detail.levels.support) },
            { label: '参考压力', value: number(detail.levels.resistance) },
            { label: '20 日最高', value: number(detail.levels.high20) },
            { label: '20 日最低', value: number(detail.levels.low20) },
          ]} />
          <p className="stock-no-data muted">支撑和压力参考截至上一交易日的近 20 日区间。</p>
        </section>
      </div>
      {!isIndex && <>
        <div className="stock-module-row">
          <section className="panel stock-module">
            <SectionHeading title="财务与估值" />
            {hasFinancial || hasValuation
              ? <Metrics metrics={[
                  { label: '市盈率', value: number(detail.pe) },
                  { label: '市净率', value: number(detail.pb) },
                  { label: '股息率', value: percent(detail.dividendYield) },
                  { label: '净利润同比', value: percent(detail.growth) },
                ]} />
              : <EmptyState>当前快照暂无可用的财务与估值字段。</EmptyState>}
            {hasValuation && !hasFinancial && <p className="stock-no-data muted">当前快照暂无净利润同比。</p>}
          </section>
          <section className="panel stock-module">
            <SectionHeading title="资金流向" />
            {detail.netFlow != null
              ? <Metrics metrics={[{ label: '当日净流入', value: cny(detail.netFlow), tone: direction(detail.netFlow) }]} />
              : <EmptyState>当前快照暂无个股资金净流入数据。</EmptyState>}
          </section>
        </div>
        <section className="panel stock-module">
          <SectionHeading title="个股资讯" />
          {detail.news.length > 0 ? <ul className="stock-news">
            {detail.news.map(({ title, date, url }, index) => {
              const href = safeNewsUrl(url)
              return <li key={`${index}-${title}`}>
                {href ? <a href={href} target="_blank" rel="noreferrer">{title}<ArrowUpRight size={14} aria-hidden="true" /></a> : <span>{title}</span>}
                <time>{date}</time>
              </li>
            })}
          </ul> : <EmptyState>当前快照暂无个股资讯。</EmptyState>}
        </section>
      </>}
    </>
  )
}

export function StockPage({ code, market, watched = false, toggleWatch }: StockPageProps) {
  const indexQuote = market.indices.find((item) => item.code === code)
  const snapshotQuote = indexQuote ?? market.stocks.find((item) => item.code === code)
  const { data, error, loading, stale, retry } = useStock(snapshotQuote ? code : '', market.meta.snapshotId)

  if (!snapshotQuote) return <section className="panel missing-route">
    <h1>当前快照未收录该证券</h1>
    <p className="muted">证券代码 {code.toUpperCase()} · 快照日期 {market.meta.tradingDate}</p>
    <a className="button" href="#/screener">查看已收录股票</a>
  </section>

  return (
    <div className="stock-page">
      <div className="stock-breadcrumb">
        <a href="#/"><ArrowLeft size={15} aria-hidden="true" /> 行情总览</a>
        {data && <span className="muted">{data.meta.tradingDate} · {data.meta.source}</span>}
      </div>
      <StockQuote quote={data ?? snapshotQuote} code={code} watched={watched} toggleWatch={toggleWatch}
        snapshotDate={indexQuote ? undefined : data?.meta.tradingDate ?? market.meta.tradingDate} />
      {!indexQuote && <StockIntradayChart code={code} name={snapshotQuote.name} />}
      {loading && <Loading label={indexQuote ? '正在读取指数数据' : '正在读取个股数据'} />}
      {error && <DataError error={error} retry={retry} />}
      {stale && data && <div className="notice notice--warning" role="status">
        <div>
          <strong>正在显示历史快照</strong>
          <p>{data.meta.tradingDate} · 更新于 {chinaDateTime(data.meta.generatedAt)}</p>
        </div>
        <button className="button" type="button" onClick={retry}>重试</button>
      </div>}
      {data && (
        <>
          <KlineChart candles={data.candles} key={data.code} />
          <StockResearch detail={data} isIndex={!!indexQuote} />
        </>
      )}
      {!loading && !error && !data && <div className="panel"><EmptyState>当前快照没有可用的证券详情。</EmptyState></div>}
    </div>
  )
}
