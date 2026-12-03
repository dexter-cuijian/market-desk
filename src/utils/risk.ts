import type { Candle } from '../data/types';

interface RiskAsset {
  code: string;
  value: number;
  candles: Candle[];
}

interface DailyReturn {
  priorDate: string;
  date: string;
  change: number;
}

function dailyReturns(candles: Candle[]) {
  const prices = [...new Map(candles.map((candle) => [candle.date, candle])).values()]
    .sort((left, right) => left.date.localeCompare(right.date));
  const returns = new Map<string, DailyReturn>();

  prices.slice(1).forEach((candle, index) => {
    const prior = prices[index];
    if (!Number.isFinite(prior.close) || !Number.isFinite(candle.close) || prior.close <= 0 || candle.close <= 0) return;
    const change = candle.close / prior.close - 1;
    if (Number.isFinite(change)) {
      returns.set(`${prior.date}/${candle.date}`, { date: candle.date, priorDate: prior.date, change });
    }
  });

  return returns;
}

function mean(values: number[]) {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function covariance(left: number[], right: number[]) {
  const leftMean = mean(left);
  const rightMean = mean(right);
  return left.reduce((sum, value, index) => sum + (value - leftMean) * (right[index] - rightMean), 0) / (left.length - 1);
}

function compound(returns: number[]) {
  return returns.reduce((equity, change) => equity * (1 + change), 1) - 1;
}

export function calculatePortfolioRisk(assets: RiskAsset[], benchmark: Candle[] = []) {
  const total = assets.reduce((sum, asset) => sum + asset.value, 0);
  if (!assets.length || !Number.isFinite(total) || total <= 0 || assets.some((asset) => !Number.isFinite(asset.value) || asset.value <= 0)) return null;

  const weights = assets.map((asset) => asset.value / total);
  const returns = assets.map((asset) => dailyReturns(asset.candles));
  const commonDates = [...returns[0].keys()]
    .filter((date) => returns.every((series) => series.has(date)))
    .slice(-120);
  let commonStart = commonDates.length - 1;
  while (commonStart > 0 && returns[0].get(commonDates[commonStart])!.priorDate === returns[0].get(commonDates[commonStart - 1])!.date) commonStart--;
  const dates = commonDates.slice(Math.max(commonStart, 0));
  if (dates.length < 20) return null;

  const aligned = returns.map((series) => dates.map((date) => series.get(date)!.change));
  const combined = dates.map((_, index) => aligned.reduce((sum, series, assetIndex) => sum + series[index] * weights[assetIndex], 0));
  const variance = covariance(combined, combined);
  const contributions = assets.map((asset, index) => ({
    code: asset.code,
    weight: weights[index],
    share: variance > 1e-20 ? weights[index] * covariance(aligned[index], combined) / variance : null,
  }));

  let netValue = 1;
  let peak = 1;
  let maxDrawdown = 0;
  const equity = [{ date: returns[0].get(dates[0])!.priorDate, value: netValue }];
  combined.forEach((change, index) => {
    netValue *= 1 + change;
    peak = Math.max(peak, netValue);
    maxDrawdown = Math.min(maxDrawdown, netValue / peak - 1);
    equity.push({ date: returns[0].get(dates[index])!.date, value: netValue });
  });

  const benchmarkReturns = dailyReturns(benchmark);
  // A continuous window ensures a compounded benchmark still represents the full period in its label.
  let benchmarkStart = dates.length;
  while (benchmarkStart > 0 && benchmarkReturns.has(dates[benchmarkStart - 1])) benchmarkStart--;
  const comparableDates = dates.slice(benchmarkStart);
  const comparison = comparableDates.length >= 20 ? {
    start: benchmarkReturns.get(comparableDates[0])!.priorDate,
    end: benchmarkReturns.get(comparableDates[comparableDates.length - 1])!.date,
    observations: comparableDates.length,
    portfolioReturn: compound(combined.slice(benchmarkStart)),
    benchmarkReturn: compound(comparableDates.map((date) => benchmarkReturns.get(date)!.change)),
  } : null;

  return {
    equity,
    observations: dates.length,
    annualizedVolatility: Math.sqrt(variance * 252),
    maxDrawdown,
    contributions,
    comparison,
  };
}
