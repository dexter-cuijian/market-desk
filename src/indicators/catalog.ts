import { useLocalState } from '../stores/local'

export type IndicatorGroup = '趋势' | '动量' | '波动率' | '量价' | '情绪' | '筹码'

type Parameter = {
  key: string
  label: string
  value: number
  min?: number
  max?: number
  step?: number
}

type IndicatorDefinition = {
  id: string
  name: string
  group: IndicatorGroup
  placement: 'overlay' | 'pane' | 'unavailable'
  description: string
  formula: string
  caution: string
  defaultEnabled?: boolean
  parameters: readonly Parameter[]
}

const period = (value: number, key = 'period', label = '周期'): Parameter => ({ key, label, value, min: 2, max: 250 })

export const indicatorCatalog = [
  {
    id: 'sma', name: 'SMA 简单移动平均线', group: '趋势', placement: 'overlay', defaultEnabled: true,
    description: '平滑收盘价，便于观察价格中枢与趋势方向。',
    formula: '连续 N 个收盘价的算术平均。',
    caution: '震荡阶段频繁穿越均线，长周期均线反应较慢。',
    parameters: [period(5, 'short', '短周期'), period(20, 'long', '长周期')],
  },
  {
    id: 'ema', name: 'EMA 指数移动平均线', group: '趋势', placement: 'overlay',
    description: '向近期价格赋予更高权重，加快对走势变化的响应。',
    formula: 'EMA = 收盘价 × 2/(N+1) + 前一期 EMA × (1-2/(N+1))。首期以收盘价初始化。',
    caution: '越短的周期越敏感，短时波动也会更明显。',
    parameters: [period(20)],
  },
  {
    id: 'wma', name: 'WMA 加权移动平均线', group: '趋势', placement: 'overlay',
    description: '给最近的交易周期更高的线性权重。',
    formula: '窗口内由旧到新的收盘价分别乘以 1 至 N，再除以权重之和。',
    caution: '对窗口内的尖峰和急跌较为敏感。',
    parameters: [period(20)],
  },
  {
    id: 'macd', name: 'MACD 指数平滑异同移动平均线', group: '趋势', placement: 'pane', defaultEnabled: true,
    description: '对比长短 EMA，观察趋势与动量变化。',
    formula: 'DIF = 快速 EMA - 慢速 EMA。DEA = DIF 的 EMA。柱值 = 2 × (DIF - DEA)。',
    caution: '信号可能滞后，横盘频繁交叉时应结合价格结构。',
    parameters: [period(12, 'fast', '快速周期'), period(26, 'slow', '慢速周期'), period(9, 'signal', '信号周期')],
  },
  {
    id: 'dmi', name: 'DMI 趋向指标', group: '趋势', placement: 'pane',
    description: '使用高低点变动衡量买卖方向的相对强弱。',
    formula: '分别计算 +DM 与 -DM，用 Wilder 平滑后除以平滑真实波幅，得到 +DI 与 -DI。',
    caution: '单次交叉应结合 ADX 与实际价格方向判断。',
    parameters: [period(14)],
  },
  {
    id: 'adx', name: 'ADX 平均趋向指数', group: '趋势', placement: 'pane',
    description: '量化趋势强度，高低值本身不区分涨跌方向。',
    formula: 'DX = 100 × |+DI - -DI| / (+DI + -DI)，ADX 为 DX 的 Wilder 平滑。',
    caution: '趋势建立后指标仍可能上行，价格拐点常先于 ADX。',
    parameters: [period(14)],
  },
  {
    id: 'ichimoku', name: '一目均衡表', group: '趋势', placement: 'overlay',
    description: '结合多个区间中点观察趋势与潜在支撑压力。',
    formula: '转换线与基准线为相应周期最高最低价中点。两者均值得到先行 A，长周期中点得到先行 B。先行线向前位移，迟行线向后位移。',
    caution: '此图只绘制落在当前交易数据日期内的位移线段。',
    parameters: [period(9, 'conversion', '转换周期'), period(26, 'base', '基准周期'), period(52, 'span', '先行 B 周期')],
  },
  {
    id: 'rsi', name: 'RSI 相对强弱指标', group: '动量', placement: 'pane',
    description: '通过近期上涨和下跌幅度衡量价格动量。',
    formula: '用 Wilder 平滑涨幅和跌幅，RSI = 100 - 100/(1 + 平滑涨幅/平滑跌幅)。',
    caution: '参考区间通常为 30 与 70，趋势中极值可以持续。',
    parameters: [period(14)],
  },
  {
    id: 'kdj', name: 'KDJ 随机指标', group: '动量', placement: 'pane',
    description: '观察收盘价在近期高低区间内的位置。',
    formula: 'RSV = 100 × (收盘 - 区间最低)/(区间最高 - 区间最低)。从 50 开始以 1/3 系数递推 K、D，J = 3K - 2D。',
    caution: 'J 可超出 0 至 100，连续急涨急跌时指标容易钝化。',
    parameters: [period(9)],
  },
  {
    id: 'cci', name: 'CCI 顺势指标', group: '动量', placement: 'pane',
    description: '衡量典型价格偏离近期平均水平的程度。',
    formula: '典型价格 = (高 + 低 + 收盘)/3。CCI = (典型价格 - 均值)/(0.015 × 平均绝对离差)。',
    caution: '±100 是常用观察线，突破也可能反映趋势延续。',
    parameters: [period(20)],
  },
  {
    id: 'wr', name: 'Williams %R 威廉指标', group: '动量', placement: 'pane',
    description: '衡量收盘距离近期高点的位置，取值在 -100 至 0。',
    formula: '%R = -100 × (区间最高 - 收盘)/(区间最高 - 区间最低)。',
    caution: '常用 -20 与 -80 观察极端位置，需结合趋势。',
    parameters: [period(14)],
  },
  {
    id: 'roc', name: 'ROC 变动率', group: '动量', placement: 'pane',
    description: '计算相对于 N 个周期前的收盘价变化百分比。',
    formula: 'ROC = 100 × (当前收盘 / N 期前收盘 - 1)。',
    caution: '前期低基数会放大百分比变化。',
    parameters: [period(12)],
  },
  {
    id: 'momentum', name: 'Momentum 动量', group: '动量', placement: 'pane',
    description: '用价格差观察上涨或下跌速度。',
    formula: 'Momentum = 当前收盘 - N 期前收盘。',
    caution: '绝对价格差适合观察同一标的，跨标的比较可使用 ROC。',
    parameters: [period(10)],
  },
  {
    id: 'boll', name: 'BOLL 布林带', group: '波动率', placement: 'overlay', defaultEnabled: true,
    description: '以均线和波动宽度观察价格的位置。',
    formula: '中轨为 N 期 SMA，上下轨为中轨加减 M 倍总体标准差。',
    caution: '触及轨道本身不足以确认反转，可结合带宽和趋势。',
    parameters: [period(20), { key: 'width', label: '标准差倍数', value: 2, min: 0.5, max: 5, step: 0.5 }],
  },
  {
    id: 'atr', name: 'ATR 平均真实波幅', group: '波动率', placement: 'pane',
    description: '将盘中波动与相对上一收盘的跳空纳入观察。',
    formula: 'TR 取高低价差、高价距前收、低价距前收绝对值三者中的最大值，ATR 为 TR 的 Wilder 平滑。',
    caution: 'ATR 衡量价格波幅，比较不同股价时需关注相对规模。',
    parameters: [period(14)],
  },
  {
    id: 'stddev', name: 'STD 标准差', group: '波动率', placement: 'pane',
    description: '统计近期收盘价围绕均值的离散程度。',
    formula: '对窗口内各收盘价与均值差的平方取平均，再取平方根。',
    caution: '标准差增加说明波动扩大，价格方向需另看。',
    parameters: [period(20)],
  },
  {
    id: 'obv', name: 'OBV 能量潮', group: '量价', placement: 'pane',
    description: '按收盘上涨或下跌对成交量进行累积。',
    formula: '相对前收上涨加成交量，下跌减成交量，平盘维持前值。所选数据首期从零开始。',
    caution: '重点观察斜率和背离，起始日会影响绝对值。',
    parameters: [],
  },
  {
    id: 'vma', name: 'VMA 成交量均线', group: '量价', placement: 'pane',
    description: '观察成交活跃度的平均变化。',
    formula: '对最近 N 个周期的成交量取算术平均。',
    caution: '交易日较少的周或月可能出现季节性的缩量。',
    parameters: [period(5)],
  },
  {
    id: 'relative-volume', name: '相对成交量', group: '量价', placement: 'pane',
    description: '比较本周期成交量和此前的平均成交量。',
    formula: '本期成交量 / 此前 N 期平均成交量。',
    caution: '按所选 K 线周期计算，未走完的周或月可能偏低。',
    parameters: [period(20)],
  },
  {
    id: 'turnover', name: '换手率', group: '量价', placement: 'pane',
    description: '观察成交量相对流通股本的规模。',
    formula: '使用数据源的日换手百分比，周线和月线按日累加。',
    caution: '缺少流通股本或日换手率时显示缺失。',
    parameters: [],
  },
  {
    id: 'bias', name: 'BIAS 乖离率', group: '情绪', placement: 'pane',
    description: '观察价格偏离均线的百分比。',
    formula: 'BIAS = 100 × (收盘 / N 期 SMA - 1)。',
    caution: '极值区间随市场与标的变化，正在形成的趋势可维持较大乖离。',
    parameters: [period(12)],
  },
  {
    id: 'psy', name: 'PSY 心理线', group: '情绪', placement: 'pane',
    description: '根据近期上涨周期的比例观察市场情绪。',
    formula: 'PSY = 100 × 窗口内收盘上涨周期数 / N。',
    caution: '上涨计数不区分具体涨幅。',
    parameters: [period(12)],
  },
  {
    id: 'vr', name: 'VR 成交量比率', group: '情绪', placement: 'pane',
    description: '比较上涨与下跌周期的成交量。',
    formula: 'VR = 100 × (上涨量 + 0.5 × 平量)/(下跌量 + 0.5 × 平量)。',
    caution: '无下跌量且无平盘量时分母为零，该点留空。',
    parameters: [period(26)],
  },
  {
    id: 'mfi', name: 'MFI 资金流量指标', group: '量价', placement: 'pane',
    description: '用典型价格和成交量估计买卖动量。',
    formula: '按典型价格方向归集典型价格 × 成交量。MFI = 100 - 100/(1 + 正向流量/负向流量)。',
    caution: '这是量价衍生指标，资金流统计另看个股资金流板块。',
    parameters: [period(14)],
  },
  {
    id: 'chip', name: '筹码分布', group: '筹码', placement: 'unavailable',
    description: '观察不同成交价格区间的持仓成本累积。',
    formula: '需要可验证的分价成交与持仓成本估算方法。',
    caution: '当前数据源未提供可核验的筹码分布，暂无图形。',
    parameters: [],
  },
] as const satisfies readonly IndicatorDefinition[]

export type IndicatorId = (typeof indicatorCatalog)[number]['id']
export type IndicatorSettings = Record<IndicatorId, { enabled: boolean; parameters: Record<string, number> }>

export const indicatorStorageKey = 'indicators'

export function defaultIndicators(): IndicatorSettings {
  const catalog: readonly IndicatorDefinition[] = indicatorCatalog
  return Object.fromEntries(catalog.map(({ id, parameters, defaultEnabled }) => [
    id,
    { enabled: defaultEnabled ?? false, parameters: Object.fromEntries(parameters.map(({ key, value }) => [key, value])) },
  ])) as IndicatorSettings
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isIndicatorSettings(value: unknown): value is IndicatorSettings {
  if (!isObject(value) || Object.keys(value).length !== indicatorCatalog.length) return false
  return indicatorCatalog.every(({ id, placement, parameters }) => {
    const item = value[id]
    if (!isObject(item) || typeof item.enabled !== 'boolean' || !isObject(item.parameters)) return false
    if (placement === 'unavailable' && item.enabled) return false
    const configured = item.parameters
    if (Object.keys(configured).length !== parameters.length) return false
    if (!parameters.every((parameter) => {
      const input = configured[parameter.key]
      if (typeof input !== 'number' || !Number.isFinite(input)) return false
      return input >= (parameter.min ?? 0) && input <= (parameter.max ?? Infinity) &&
        Number.isInteger(input / (parameter.step ?? 1))
    })) return false
    if (id === 'sma') return Number(configured.short) < Number(configured.long)
    if (id === 'macd') return Number(configured.fast) < Number(configured.slow)
    return true
  })
}

export function useIndicatorSettings() {
  return useLocalState(indicatorStorageKey, initialIndicators, isIndicatorSettings)
}

const initialIndicators = defaultIndicators()
