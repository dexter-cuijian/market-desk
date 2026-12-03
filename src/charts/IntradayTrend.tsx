import { useEffect, useRef } from 'react';
import {
  ColorType, CrosshairMode, LineSeries, LineStyle, createChart,
  type AutoscaleInfo, type IChartApi, type ISeriesApi, type Time, type UTCTimestamp,
} from 'lightweight-charts';
import './charts.css';

const sessionClock = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function formatTime(time: Time) {
  return typeof time === 'number' ? sessionClock.format(time * 1000) : '';
}

export function IntradayTrend({ points, tradingDate, previousClose, label }: {
  points: { time: string; price: number }[];
  tradingDate: string;
  previousClose: number;
  label: string;
}) {
  const container = useRef<HTMLDivElement>(null);
  const chartApi = useRef<{ chart: IChartApi; series: ISeriesApi<'Line'> }>(null);

  useEffect(() => {
    if (!container.current) return;
    const style = getComputedStyle(container.current);
    const accent = style.getPropertyValue('--accent').trim();
    const muted = style.getPropertyValue('--faint').trim();
    const rules = style.getPropertyValue('--rule').trim();
    const chart = createChart(container.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: muted, attributionLogo: false },
      localization: { timeFormatter: formatTime },
      crosshair: { mode: CrosshairMode.Normal },
      grid: { vertLines: { visible: false }, horzLines: { color: rules } },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.14, bottom: 0.12 } },
      timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false, tickMarkFormatter: formatTime, rightOffset: 1, minBarSpacing: 0.25 },
      handleScroll: false,
      handleScale: false,
    });
    const series = chart.addSeries(LineSeries, {
      color: accent,
      lineWidth: 2,
      lastValueVisible: true,
      priceLineVisible: false,
      autoscaleInfoProvider: (base: () => AutoscaleInfo | null) => {
        const info = base();
        return info?.priceRange ? { ...info, priceRange: {
          minValue: Math.min(info.priceRange.minValue, previousClose),
          maxValue: Math.max(info.priceRange.maxValue, previousClose),
        } } : info;
      },
    });
    series.createPriceLine({
      price: previousClose,
      color: muted,
      lineStyle: LineStyle.Dashed,
      axisLabelVisible: false,
    });
    chartApi.current = { chart, series };
    return () => {
      chartApi.current = null;
      chart.remove();
    };
  }, [previousClose]);

  useEffect(() => {
    if (!chartApi.current) return;
    const { chart, series } = chartApi.current;
    series.applyOptions({ pointMarkersVisible: points.length === 1 });
    series.setData(points.map(({ time, price }) => ({
      time: (Date.parse(`${tradingDate}T${time}:00+08:00`) / 1000) as UTCTimestamp,
      value: price,
    })));
    chart.timeScale().fitContent();
  }, [points, previousClose, tradingDate]);

  return <div className="trend-chart dashboard-intraday-chart" ref={container} role="img" aria-label={label} />;
}
