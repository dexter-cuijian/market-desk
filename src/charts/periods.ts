import type { Candle } from '../data/types'

export type Period = 'day' | 'week' | 'month'

function periodKey(date: string, period: Exclude<Period, 'day'>) {
  if (period === 'month') return date.slice(0, 7)
  const monday = new Date(`${date}T00:00:00Z`)
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7)
  return monday.toISOString().slice(0, 10)
}

export function groupCandles(candles: Candle[], period: Period): Candle[] {
  const dates = new Map(candles.map((candle) => [candle.date, candle]))
  const ordered = [...dates.values()].sort((first, second) => first.date.localeCompare(second.date))
  if (period === 'day') return ordered
  const groups = new Map<string, Candle>()
  for (const candle of ordered) {
    const key = periodKey(candle.date, period)
    const group = groups.get(key)
    if (!group) {
      groups.set(key, { ...candle })
      continue
    }
    group.date = candle.date
    group.close = candle.close
    group.high = Math.max(group.high, candle.high)
    group.low = Math.min(group.low, candle.low)
    group.volume += candle.volume
    group.amount = group.amount == null || candle.amount == null ? null : group.amount + candle.amount
    group.turnover = group.turnover == null || candle.turnover == null ? null : group.turnover + candle.turnover
  }
  return [...groups.values()]
}
