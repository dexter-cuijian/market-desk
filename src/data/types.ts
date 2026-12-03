export const DISCLAIMER = '本站仅用于个人学习、研究和记录，不构成任何投资建议。行情数据可能存在延迟或错误，请以交易所和券商官方数据为准。回测结果不代表未来收益。';
export type Value = number | null;
export type Adjustment = 'qfq' | 'raw';
export type DataMode = 'live' | 'demo';

export interface SnapshotMeta {
  generatedAt: string;
  tradingDate: string;
  source: string;
  mode: DataMode;
  degraded: boolean;
  disclaimer: string;
  warnings?: string[];
  snapshotId?: string;
}

export interface Candle {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  amount: Value;
  turnover?: Value;
  adjustment?: Adjustment;
}

export interface ChangeWindows {
  d5: Value;
  d20: Value;
  d60: Value;
  ytd: Value;
}

export interface TechnicalScore {
  short: Value;
  medium: Value;
  long: Value;
  signals: string[];
}

export interface ScreeningFacts {
  bullishMA: boolean | null;
  macdCross: boolean | null;
  rsiOversold: boolean | null;
  volumeBreakout: boolean | null;
  high20: boolean | null;
  volumeExpansion: boolean | null;
  volatility20: Value;
}

export interface Quote {
  code: string;
  name: string;
  market: string;
  industry: string | null;
  price: Value;
  change: Value;
  amount: Value;
  turnover: Value;
  volumeRatio: Value;
  marketCap: Value;
  pe: Value;
  pb: Value;
  dividendYield: Value;
  growth: Value;
  netFlow: Value;
  returns: ChangeWindows;
  score: TechnicalScore;
  screen: ScreeningFacts;
  sparkline?: number[];
}

export interface MarketOverview {
  meta: SnapshotMeta;
  indices: Quote[];
  stocks: Quote[];
  breadth: { up: Value; down: Value; flat: Value; limitUp: Value; limitDown: Value };
  turnover: Value;
  turnoverChange: Value;
  northbound: Value;
  netFlow: Value;
  totalsSources?: { turnover?: string; netFlow?: string };
  sentiment: string | null;
  sectorSource?: string;
  sectors: { name: string; change: Value; amount: Value }[];
  signals: { code: string; name: string; label: string; tone: 'bullish' | 'bearish' | 'neutral' }[];
  benchmark: string;
}

export interface StrategyResult {
  id: string;
  name: string;
  equity: { date: string; value: number }[];
  annualized: Value;
  maxDrawdown: Value;
  winRate: Value;
  trades: number;
  sharpe: Value;
}

export interface StockDetail extends Quote {
  meta: SnapshotMeta;
  candles: Record<Adjustment, Candle[]>;
  indicators: Record<string, Value>;
  levels: { support: Value; resistance: Value; high20: Value; low20: Value };
  backtests: StrategyResult[];
  news: { title: string; url: string; date: string }[];
}

export interface UpdateStatus {
  attemptedAt: string;
  status: 'success' | 'failed';
  source?: string;
  message?: string;
}
