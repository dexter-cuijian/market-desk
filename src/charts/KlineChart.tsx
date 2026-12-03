import { useEffect, useMemo, useRef, useState } from 'react'
import {
  CandlestickSeries, ColorType, CrosshairMode, HistogramSeries, LineSeries, LineStyle, createChart,
  type LogicalRange, type MouseEventParams, type Time,
} from 'lightweight-charts'
import type { Adjustment, Candle } from '../data/types'
import { indicatorCatalog, useIndicatorSettings, type IndicatorId } from '../indicators/catalog'
import { calculateIndicator, type Plot } from '../indicators/calculate'
import { groupCandles, type Period } from './periods'
import './charts.css'

type Props = { candles: Record<Adjustment, Candle[]> }

const mint = '#c9f37b'
const up = '#ff827e'
const down = '#62d8a4'
const volumeUp = '#945756'
const volumeDown = '#39725b'
const periods: { id: Period; label: string }[] = [
  { id: 'day', label: '日线' }, { id: 'week', label: '周线' }, { id: 'month', label: '月线' },
]
const numberFormat = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

function compact(value: number | null | undefined) {
  if (value == null) return '—'
  if (Math.abs(value) >= 1e8) return `${numberFormat.format(value / 1e8)}亿`
  if (Math.abs(value) >= 1e4) return `${numberFormat.format(value / 1e4)}万`
  return numberFormat.format(value)
}

function plotValue(value: number | null | undefined, format: Plot['format']) {
  if (value == null) return '—'
  if (format === 'volume') return compact(value)
  return `${numberFormat.format(value)}${format === 'percent' ? '%' : ''}`
}

export function KlineChart({ candles }: Props) {
  const container = useRef<HTMLDivElement>(null)
  const retainedRange = useRef<{ bars: Candle[]; range: LogicalRange } | null>(null)
  const [period, setPeriod] = useState<Period>('day')
  const [adjustment, setAdjustment] = useState<Adjustment>('qfq')
  const [volumeType, setVolumeType] = useState<'volume' | 'amount'>('volume')
  const [settings, setSettings] = useIndicatorSettings()
  const [hoveredDate, setHoveredDate] = useState<string | null>(null)
  const chosenAdjustment = candles[adjustment].length > 0 ? adjustment : adjustment === 'qfq' ? 'raw' : 'qfq'
  const bars = useMemo(() => groupCandles(candles[chosenAdjustment], period), [candles, chosenAdjustment, period])
  const volumeTitle = volumeType === 'volume' ? '成交量' : '成交额'
  const active = useMemo(() => indicatorCatalog
    .filter(({ id, placement }) => placement !== 'unavailable' && settings[id].enabled)
    .map((definition) => ({
      ...definition,
      plots: calculateIndicator(definition.id, bars, settings[definition.id].parameters),
    })), [bars, settings])
  const chartHeight = 448 + 112 * active.filter(({ placement }) => placement === 'pane').length
  const hoverIndex = hoveredDate ? bars.findIndex(({ date }) => date === hoveredDate) : -1
  const displayIndex = hoverIndex === -1 ? bars.length - 1 : hoverIndex
  const displayBar = bars[displayIndex]
  const missingAmount = volumeType === 'amount' && bars.every(({ amount }) => amount === null)

  function toggle(id: IndicatorId) {
    setSettings((previous) => ({ ...previous, [id]: { ...previous[id], enabled: !previous[id].enabled } }))
  }

  useEffect(() => {
    if (!container.current || bars.length === 0) return
    const chart = createChart(container.current, {
      autoSize: true,
      localization: { locale: 'zh-CN' },
      layout: {
        background: { type: ColorType.Solid, color: '#131a16' },
        textColor: '#a0ada3',
        fontFamily: 'system-ui, sans-serif',
        panes: { separatorColor: '#303934', separatorHoverColor: '#495a4e', enableResize: false },
      },
      grid: { vertLines: { color: '#202b23' }, horzLines: { color: '#26302a' } },
      handleScroll: { vertTouchDrag: false },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: '#68796c', labelBackgroundColor: '#34443a' },
        horzLine: { color: '#68796c', labelBackgroundColor: '#34443a' },
      },
      rightPriceScale: { borderColor: '#303934', minimumWidth: 58, scaleMargins: { top: 0.13, bottom: 0.1 } },
      timeScale: { borderColor: '#303934', rightOffset: 3, minBarSpacing: 0.7 },
    })

    const priceSeries = chart.addSeries(CandlestickSeries, {
      upColor: up, downColor: down, borderVisible: false, wickUpColor: up, wickDownColor: down,
      priceLineStyle: LineStyle.Dotted,
    })
    priceSeries.setData(bars.map(({ date: time, open, high, low, close }) => ({ time, open, high, low, close })))

    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'custom', minMove: 1, formatter: compact },
      priceLineVisible: false, lastValueVisible: false, title: volumeTitle,
    }, 1)
    volumeSeries.setData(bars.map((candle) => {
      const value = candle[volumeType]
      if (value == null) return { time: candle.date }
      return { time: candle.date, value, color: candle.close >= candle.open ? volumeUp : volumeDown }
    }))

    let paneIndex = 1
    const paneLabels = [missingAmount ? '成交额 · 暂无数据' : volumeTitle]
    for (const definition of active) {
      const pane = definition.placement === 'pane' ? ++paneIndex : 0
      if (pane > 0) {
        const hasValues = definition.plots.some(({ values }) => values.some((value) => value !== null))
        const label = definition.plots.map(({ label }) => label).join(' / ')
        paneLabels.push(hasValues ? label : `${label} · 暂无数据`)
      }
      for (const { label, values, color = mint, kind, format } of definition.plots) {
        const data = bars.map(({ date }, index) => {
          const value = values[index]
          return value === null || !Number.isFinite(value) ? { time: date } : { time: date, value }
        })
        const options = {
          title: label, priceLineVisible: false, lastValueVisible: false,
          priceFormat: { type: 'custom' as const, minMove: 0.01, formatter: (value: number) => plotValue(value, format) },
        }
        if (kind === 'histogram') {
          const series = chart.addSeries(HistogramSeries, options, pane)
          series.setData(data.map((point) => 'value' in point && point.value !== undefined
            ? { ...point, color: point.value >= 0 ? volumeUp : volumeDown }
            : point))
        } else {
          const series = chart.addSeries(LineSeries, { ...options, color, lineWidth: 1, crosshairMarkerRadius: 3 }, pane)
          series.setData(data)
        }
      }
    }

    const labelFrame = requestAnimationFrame(() => {
      chart.panes().slice(1).forEach((pane, index) => {
        const row = pane.getHTMLElement()
        if (!row) return
        const label = document.createElement('div')
        label.className = 'chart-pane-label'
        label.textContent = paneLabels[index]
        row.style.position = 'relative'
        row.append(label)
      })
    })
    chart.panes()[0].setStretchFactor(3.4)

    const scale = chart.timeScale()
    const visibleBars = Math.min(92, Math.max(36, Math.floor((container.current.clientWidth - 58) / 6)))
    if (retainedRange.current?.bars === bars) {
      scale.setVisibleLogicalRange(retainedRange.current.range)
    } else if (bars.length > visibleBars) {
      scale.setVisibleLogicalRange({ from: bars.length - visibleBars, to: bars.length + 2 })
    } else {
      scale.fitContent()
    }

    const crosshairMoved = (event: MouseEventParams<Time>) => {
      setHoveredDate(event.point && event.logical !== undefined ? bars[Math.round(event.logical)]?.date ?? null : null)
    }
    chart.subscribeCrosshairMove(crosshairMoved)
    return () => {
      const range = scale.getVisibleLogicalRange()
      if (range) retainedRange.current = { bars, range }
      cancelAnimationFrame(labelFrame)
      chart.unsubscribeCrosshairMove(crosshairMoved)
      chart.remove()
    }
  }, [active, bars, missingAmount, volumeTitle, volumeType])

  return (
    <section className="panel kline-panel" aria-label="技术图表">
      <div className="kline-header">
        <h2>技术图表</h2>
        <div className="kline-controls">
          <div className="segmented chart-segment" aria-label="K 线周期">
            {periods.map(({ id, label }) => <button type="button" aria-pressed={period === id} onClick={() => { setHoveredDate(null); setPeriod(id) }} key={id}>{label}</button>)}
          </div>
          <div className="segmented chart-segment" aria-label="复权方式">
            <button type="button" aria-pressed={chosenAdjustment === 'qfq'} disabled={candles.qfq.length === 0} onClick={() => { setHoveredDate(null); setAdjustment('qfq') }}>前复权</button>
            <button type="button" aria-pressed={chosenAdjustment === 'raw'} disabled={candles.raw.length === 0} onClick={() => { setHoveredDate(null); setAdjustment('raw') }}>不复权</button>
          </div>
          <div className="segmented chart-segment" aria-label="成交统计">
            <button type="button" aria-pressed={volumeType === 'volume'} onClick={() => setVolumeType('volume')}>成交量</button>
            <button type="button" aria-pressed={volumeType === 'amount'} onClick={() => setVolumeType('amount')}>成交额</button>
          </div>
        </div>
      </div>
      <details className="chart-indicator-picker">
        <summary>
          <span>技术指标 <span className="muted">{active.length} 项已启用</span></span>
        </summary>
        <div className="chart-indicator-content">
          {(['overlay', 'pane'] as const).map((placement) => (
            <div className="chart-indicator-row" key={placement}>
              <span className="muted">{placement === 'overlay' ? '主图叠加' : '副图指标'}</span>
              <div className="chart-toggle-list">
                {indicatorCatalog.filter((indicator) => indicator.placement === placement).map((indicator) => (
                  <button className="chart-indicator-toggle" type="button" key={indicator.id} aria-pressed={settings[indicator.id].enabled} onClick={() => toggle(indicator.id)}>
                    {indicator.name.split(' ')[0]}
                  </button>
                ))}
              </div>
            </div>
          ))}
          <div className="chart-indicator-footer"><span className="muted">筹码分布暂无可用数据</span><a href="#/indicators">指标说明与参数 ↗</a></div>
        </div>
      </details>
      {displayBar ? (
        <>
          <div className="chart-readout">
            <time dateTime={displayBar.date}>{displayBar.date}</time>
            <span>开 <b>{numberFormat.format(displayBar.open)}</b></span>
            <span>高 <b>{numberFormat.format(displayBar.high)}</b></span>
            <span>低 <b>{numberFormat.format(displayBar.low)}</b></span>
            <span>收 <b>{numberFormat.format(displayBar.close)}</b></span>
            <span>{volumeTitle} <b>{compact(displayBar[volumeType])}</b></span>
          </div>
          <div className="chart-legend">
            {active.filter(({ placement }) => placement === 'overlay').flatMap(({ id, plots }) => plots.map(({ label, color = mint, values, format }) => (
              <span key={`${id}-${label}`} style={{ color }}><i />{label} <b>{plotValue(values[displayIndex], format)}</b></span>
            )))}
          </div>
          <div className="stock-chart-canvas" ref={container} aria-label="价格 K 线及技术指标" role="img" style={{ height: chartHeight }} />
          <div className="chart-footnote muted">
            <span>拖动查看历史 · 滚动缩放</span>
            <span>{bars.length} 根{periods.find(({ id }) => id === period)?.label} · {chosenAdjustment === 'qfq' ? '前复权' : '不复权'}</span>
          </div>
        </>
      ) : <div className="empty-state chart-empty">暂无价格历史</div>}
    </section>
  )
}
