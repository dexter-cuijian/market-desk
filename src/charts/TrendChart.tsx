import { useEffect, useRef } from 'react'
import { AreaSeries, ColorType, CrosshairMode, createChart } from 'lightweight-charts'
import './charts.css'

type TrendChartProps = {
  points: { date: string; value: number }[]
  height?: number
  color?: string
  label?: string
}

export function TrendChart({ points, height = 162, color = '#c9f37b', label = '趋势图' }: TrendChartProps) {
  const container = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!container.current || points.length === 0) return
    const chart = createChart(container.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: '#95a199', attributionLogo: false },
      crosshair: { mode: CrosshairMode.Normal, vertLine: { color: '#506257' }, horzLine: { color: '#506257' } },
      grid: { vertLines: { visible: false }, horzLines: { color: '#26302a', visible: height >= 110 } },
      rightPriceScale: { visible: height >= 110, borderVisible: false, scaleMargins: { top: 0.14, bottom: 0.12 } },
      timeScale: { visible: height >= 110, borderVisible: false, rightOffset: 1, minBarSpacing: 0.25 },
      handleScroll: false,
      handleScale: false,
    })
    const area = chart.addSeries(AreaSeries, {
      lineColor: color,
      topColor: /^#[0-9a-f]{6}$/i.test(color) ? `${color}2c` : '#c9f37b2c',
      bottomColor: 'transparent',
      lineWidth: 2,
      lastValueVisible: false,
      priceLineVisible: false,
    })
    const dates = new Map(points.filter(({ value }) => Number.isFinite(value)).map(({ date, value }) => [date, value]))
    area.setData([...dates].sort(([first], [second]) => first.localeCompare(second)).map(([time, value]) => ({ time, value })))
    chart.timeScale().fitContent()
    return () => chart.remove()
  }, [points, height, color])

  return points.length > 0
    ? <div ref={container} className="trend-chart" role="img" aria-label={label} style={{ height }} />
    : <div className="empty-state chart-empty" style={{ minHeight: height }}>暂无趋势数据</div>
}
