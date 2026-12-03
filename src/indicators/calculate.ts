import type { Candle, Value } from '../data/types'
import type { IndicatorId } from './catalog'

export type Plot = {
  label: string
  values: Value[]
  color?: string
  kind?: 'line' | 'histogram'
  format?: 'price' | 'volume' | 'percent'
}

type WindowValue = (values: number[]) => number | null

function rolling(values: Value[], period: number, calculate: WindowValue): Value[] {
  return values.map((_, index) => {
    if (index + 1 < period) return null
    const window = values.slice(index + 1 - period, index + 1)
    return window.every((value): value is number => value !== null) ? calculate(window) : null
  })
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)
const average = (values: number[]) => sum(values) / values.length
const stddev = (values: number[]) => {
  const mean = average(values)
  return Math.sqrt(average(values.map((value) => (value - mean) ** 2)))
}

function smooth(values: Value[], period: number, alpha: number): Value[] {
  let current: Value = null
  let count = 0
  let initial = 0
  return values.map((value) => {
    if (value === null) return null
    if (current !== null) {
      current += alpha * (value - current)
    } else {
      initial += value
      count += 1
      if (count === period) current = initial / count
    }
    return current
  })
}

function ema(values: number[], period: number): number[] {
  let current = values[0]
  const alpha = 2 / (period + 1)
  return values.map((value) => {
    current += alpha * (value - current)
    return current
  })
}

const wilder = (values: Value[], period: number) => smooth(values, period, 1 / period)

function trueRanges(candles: Candle[]) {
  return candles.map(({ high, low }, index) => {
    if (index === 0) return high - low
    const previousClose = candles[index - 1].close
    return Math.max(high - low, Math.abs(high - previousClose), Math.abs(low - previousClose))
  })
}

function directionIndicators(candles: Candle[], period: number) {
  const up = wilder(candles.map(({ high, low }, index) => {
    if (index === 0) return 0
    const gain = high - candles[index - 1].high
    const loss = candles[index - 1].low - low
    return gain > loss ? Math.max(gain, 0) : 0
  }), period)
  const down = wilder(candles.map(({ high, low }, index) => {
    if (index === 0) return 0
    const gain = high - candles[index - 1].high
    const loss = candles[index - 1].low - low
    return loss > gain ? Math.max(loss, 0) : 0
  }), period)
  const range = wilder(trueRanges(candles), period)
  const direction = (moves: Value[]) => moves.map((value, index) => {
    const divisor = range[index]
    return value === null || divisor === null ? null : divisor === 0 ? 0 : 100 * value / divisor
  })
  const positive = direction(up)
  const negative = direction(down)
  const dx = positive.map((value, index) => {
    const opposite = negative[index]
    if (value === null || opposite === null) return null
    return value + opposite === 0 ? 0 : 100 * Math.abs(value - opposite) / (value + opposite)
  })
  return { positive, negative, adx: wilder(dx, period) }
}

function extremes(candles: Candle[], period: number, index: number) {
  const window = candles.slice(index + 1 - period, index + 1)
  return {
    high: Math.max(...window.map(({ high }) => high)),
    low: Math.min(...window.map(({ low }) => low)),
  }
}

function positionInRange(candles: Candle[], period: number) {
  return candles.map(({ close }, index) => {
    if (index + 1 < period) return null
    const { high, low } = extremes(candles, period, index)
    return high === low ? 50 : 100 * (close - low) / (high - low)
  })
}

export function calculateIndicator(id: IndicatorId, candles: Candle[], parameters: Record<string, number>): Plot[] {
  const close = candles.map((candle) => candle.close)
  const volume = candles.map((candle) => candle.volume)
  const period = parameters.period
  switch (id) {
    case 'sma':
      return [
        { label: `SMA ${parameters.short}`, color: '#edc783', values: rolling(close, parameters.short, average) },
        { label: `SMA ${parameters.long}`, color: '#8ab8fc', values: rolling(close, parameters.long, average) },
      ]
    case 'ema':
      return [{ label: `EMA ${period}`, color: '#c2a9ff', values: ema(close, period) }]
    case 'wma':
      return [{
        label: `WMA ${period}`, color: '#f7ad98',
        values: rolling(close, period, (values) => 2 * sum(values.map((value, index) => value * (index + 1))) / (period * (period + 1))),
      }]
    case 'macd': {
      const fast = ema(close, parameters.fast)
      const slow = ema(close, parameters.slow)
      const dif = fast.map((value, index) => value - slow[index])
      const dea = ema(dif, parameters.signal)
      return [
        { label: 'MACD', kind: 'histogram', values: dif.map((value, index) => 2 * (value - dea[index])) },
        { label: 'DIF', color: '#edc783', values: dif },
        { label: 'DEA', color: '#8ab8fc', values: dea },
      ]
    }
    case 'dmi': {
      const { positive, negative } = directionIndicators(candles, period)
      return [{ label: '+DI', color: '#ff827e', values: positive }, { label: '-DI', color: '#62d8a4', values: negative }]
    }
    case 'adx':
      return [{ label: `ADX ${period}`, values: directionIndicators(candles, period).adx }]
    case 'ichimoku': {
      const midpoint = (lookback: number) => candles.map((_, index) => {
        if (index + 1 < lookback) return null
        const { high, low } = extremes(candles, lookback, index)
        return (high + low) / 2
      })
      const conversion = midpoint(parameters.conversion)
      const base = midpoint(parameters.base)
      const spanA = conversion.map((value, index) => value === null || base[index] === null ? null : (value + base[index]!) / 2)
      const spanB = midpoint(parameters.span)
      const shift = (values: Value[], amount: number) => values.map((_, index) => values[index - amount] ?? null)
      return [
        { label: '转换线', color: '#edc783', values: conversion },
        { label: '基准线', color: '#8ab8fc', values: base },
        { label: '先行 A', color: '#8abfb2', values: shift(spanA, parameters.base) },
        { label: '先行 B', color: '#dba4c0', values: shift(spanB, parameters.base) },
        { label: '迟行线', color: '#a5a494', values: shift(close, -parameters.base) },
      ]
    }
    case 'rsi': {
      const moves = close.map((value, index) => index === 0 ? null : value - close[index - 1])
      const gains = wilder(moves.map((value) => value === null ? null : Math.max(value, 0)), period)
      const losses = wilder(moves.map((value) => value === null ? null : -Math.min(value, 0)), period)
      return [{
        label: `RSI ${period}`, values: gains.map((gain, index) => {
          const loss = losses[index]
          if (gain === null || loss === null) return null
          return loss === 0 ? (gain === 0 ? 50 : 100) : 100 - 100 / (1 + gain / loss)
        }),
      }]
    }
    case 'kdj': {
      let k = 50
      let d = 50
      const kLine: Value[] = []
      const dLine: Value[] = []
      const jLine: Value[] = []
      for (const value of positionInRange(candles, period)) {
        if (value !== null) {
          k += (value - k) / 3
          d += (k - d) / 3
        }
        kLine.push(value === null ? null : k)
        dLine.push(value === null ? null : d)
        jLine.push(value === null ? null : 3 * k - 2 * d)
      }
      return [
        { label: 'K', color: '#edc783', values: kLine },
        { label: 'D', color: '#8ab8fc', values: dLine },
        { label: 'J', color: '#c2a9ff', values: jLine },
      ]
    }
    case 'cci': {
      const typical = candles.map(({ high, low, close }) => (high + low + close) / 3)
      return [{
        label: `CCI ${period}`, values: rolling(typical, period, (window) => {
          const mean = average(window)
          const deviation = average(window.map((value) => Math.abs(value - mean)))
          return deviation === 0 ? 0 : (window[window.length - 1] - mean) / (0.015 * deviation)
        }),
      }]
    }
    case 'wr':
      return [{ label: `%R ${period}`, values: positionInRange(candles, period).map((value) => value === null ? null : value - 100) }]
    case 'roc':
      return [{
        label: `ROC ${period}`, format: 'percent',
        values: close.map((value, index) => index < period || close[index - period] === 0 ? null : 100 * (value / close[index - period] - 1)),
      }]
    case 'momentum':
      return [{ label: `Momentum ${period}`, values: close.map((value, index) => index < period ? null : value - close[index - period]) }]
    case 'boll': {
      const middle = rolling(close, period, average)
      const band = rolling(close, period, stddev)
      const offset = (direction: number) => middle.map((value, index) =>
        value === null || band[index] === null ? null : value + direction * parameters.width * band[index]!)
      return [
        { label: 'BOLL 上轨', color: '#849773', values: offset(1) },
        { label: 'BOLL 中轨', color: '#687a59', values: middle },
        { label: 'BOLL 下轨', color: '#849773', values: offset(-1) },
      ]
    }
    case 'atr':
      return [{ label: `ATR ${period}`, values: wilder(trueRanges(candles), period) }]
    case 'stddev':
      return [{ label: `STD ${period}`, values: rolling(close, period, stddev) }]
    case 'obv': {
      let total = 0
      return [{
        label: 'OBV', format: 'volume',
        values: close.map((value, index) => {
          if (index > 0) total += Math.sign(value - close[index - 1]) * volume[index]
          return total
        }),
      }]
    }
    case 'vma':
      return [{ label: `VMA ${period}`, format: 'volume', values: rolling(volume, period, average) }]
    case 'relative-volume': {
      const means = rolling(volume, period, average)
      return [{
        label: `相对成交量 ${period}`, values: volume.map((value, index) => {
          const mean = means[index - 1]
          return mean ? value / mean : null
        }),
      }]
    }
    case 'turnover':
      return [{ label: '换手率', format: 'percent', values: candles.map(({ turnover }) => turnover == null ? null : 100 * turnover) }]
    case 'bias': {
      const means = rolling(close, period, average)
      return [{ label: `BIAS ${period}`, format: 'percent', values: close.map((value, index) => means[index] ? 100 * (value / means[index]! - 1) : null) }]
    }
    case 'psy':
      return [{
        label: `PSY ${period}`, format: 'percent',
        values: rolling(close.map((value, index) => index === 0 ? null : Number(value > close[index - 1])), period,
          (window) => 100 * average(window)),
      }]
    case 'vr': {
      const up = rolling(volume.map((value, index) => index === 0 ? null : value * (close[index] > close[index - 1] ? 1 : close[index] === close[index - 1] ? 0.5 : 0)), period, sum)
      const down = rolling(volume.map((value, index) => index === 0 ? null : value * (close[index] < close[index - 1] ? 1 : close[index] === close[index - 1] ? 0.5 : 0)), period, sum)
      return [{ label: `VR ${period}`, format: 'percent', values: up.map((value, index) => value === null || !down[index] ? null : 100 * value / down[index]!) }]
    }
    case 'mfi': {
      const typical = candles.map(({ high, low, close }) => (high + low + close) / 3)
      const positive = rolling(typical.map((value, index) => index === 0 ? null : value > typical[index - 1] ? value * volume[index] : 0), period, sum)
      const negative = rolling(typical.map((value, index) => index === 0 ? null : value < typical[index - 1] ? value * volume[index] : 0), period, sum)
      return [{
        label: `MFI ${period}`, values: positive.map((value, index) => {
          const opposite = negative[index]
          if (value === null || opposite === null) return null
          return opposite === 0 ? (value === 0 ? 50 : 100) : 100 - 100 / (1 + value / opposite)
        }),
      }]
    }
    case 'chip':
      return []
  }
}
