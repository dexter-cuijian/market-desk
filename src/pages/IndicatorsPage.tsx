import { useState, type FormEvent } from 'react'
import { Search, SlidersHorizontal } from 'lucide-react'
import {
  defaultIndicators, indicatorCatalog, isIndicatorSettings, useIndicatorSettings,
  type IndicatorGroup, type IndicatorId, type IndicatorSettings,
} from '../indicators/catalog'
import { EmptyState } from '../components/ui'
import '../charts/charts.css'

const groups: ('全部' | IndicatorGroup)[] = ['全部', '趋势', '动量', '波动率', '量价', '情绪', '筹码']

function IndicatorParameters({
  indicator, settings, onSave,
}: {
  indicator: (typeof indicatorCatalog)[number]
  settings: IndicatorSettings
  onSave: (parameters: Record<string, number>) => void
}) {
  const [message, setMessage] = useState('')
  if (indicator.parameters.length === 0) return null

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const parameters = Object.fromEntries(indicator.parameters.map(({ key }) => [key, Number(fields.get(key))]))
    const entry = { ...settings[indicator.id], parameters }
    if (!isIndicatorSettings({ ...settings, [indicator.id]: entry })) {
      setMessage('短周期须小于长周期。')
      return
    }
    onSave(parameters)
    setMessage('已保存')
  }

  return (
    <form className="indicator-parameters" onSubmit={submit} onChange={() => setMessage('')}>
      <div className="indicator-fields">
        {indicator.parameters.map(({ key, label, min, max, step }) => (
          <label key={key}>
            <span>{label}</span>
            <input type="number" name={key} min={min} max={max} step={step ?? 1} required
              defaultValue={settings[indicator.id].parameters[key]} />
          </label>
        ))}
      </div>
      <div className="indicator-parameter-actions">
        <button className="button" type="submit">保存参数</button>
        {message && <span className={message === '已保存' ? 'muted' : 'up'} role="status">{message}</span>}
      </div>
    </form>
  )
}

export function IndicatorsPage() {
  const [group, setGroup] = useState<(typeof groups)[number]>('全部')
  const [query, setQuery] = useState('')
  const [enabledOnly, setEnabledOnly] = useState(false)
  const [settings, setSettings] = useIndicatorSettings()
  const [resetVersion, setResetVersion] = useState(0)
  const search = query.trim().toLowerCase()
  const visible = indicatorCatalog.filter((entry) => (
    (group === '全部' || entry.group === group) &&
    (!enabledOnly || settings[entry.id].enabled) &&
    (!search || `${entry.id} ${entry.name} ${entry.description} ${entry.formula}`.toLowerCase().includes(search))
  ))
  const enabledCount = Object.values(settings).filter(({ enabled }) => enabled).length

  function changeIndicator(id: IndicatorId, update: Partial<IndicatorSettings[IndicatorId]>) {
    setSettings((previous) => ({ ...previous, [id]: { ...previous[id], ...update } }))
  }

  return (
    <div className="indicator-page">
      <header className="indicator-page-heading">
        <div>
          <h1>指标库</h1>
          <p className="muted">查阅公式和使用限制，配置个股图表的主图与副图。</p>
        </div>
        <button type="button" className="button" onClick={() => {
          setSettings(defaultIndicators())
          setResetVersion((version) => version + 1)
        }}><SlidersHorizontal size={16} aria-hidden="true" /> 恢复默认</button>
      </header>
      <section className="panel indicator-filters" aria-label="指标筛选">
        <div className="indicator-filter-top">
          <label className="indicator-search">
            <Search size={16} aria-hidden="true" />
            <input type="search" value={query} onChange={(event) => setQuery(event.currentTarget.value)} aria-label="搜索指标" placeholder="搜索名称、缩写或公式" />
          </label>
          <label className="indicator-filter-check">
            <input type="checkbox" checked={enabledOnly} onChange={(event) => setEnabledOnly(event.currentTarget.checked)} />
            仅显示已启用
          </label>
          <span className="muted">{enabledCount} 项已启用</span>
        </div>
        <div className="indicator-group-buttons" aria-label="按类别筛选">
          {groups.map((category) => <button type="button" className="chart-indicator-toggle" aria-pressed={group === category} onClick={() => setGroup(category)} key={category}>{category}</button>)}
        </div>
      </section>
      {visible.length === 0
        ? <section className="panel"><EmptyState action={<button className="button" type="button" onClick={() => { setGroup('全部'); setQuery(''); setEnabledOnly(false) }}>清除筛选</button>}>没有符合条件的指标</EmptyState></section>
        : <div className="indicator-grid">
            {visible.map((indicator) => (
              <article className="panel indicator-card" key={indicator.id}>
                <div className="indicator-card-top">
                  <div>
                    <p className="indicator-card-type">{indicator.group}<span> / </span>
                      {indicator.placement === 'overlay' ? '主图叠加' : indicator.placement === 'pane' ? '副图指标' : '数据待接入'}
                    </p>
                    <h2>{indicator.name}</h2>
                  </div>
                  {indicator.placement !== 'unavailable' && (
                    <label className="indicator-switch" title={settings[indicator.id].enabled ? '关闭指标' : '启用指标'}>
                      <input type="checkbox" role="switch" checked={settings[indicator.id].enabled}
                        aria-label={`启用 ${indicator.name}`}
                        onChange={(event) => changeIndicator(indicator.id, { enabled: event.currentTarget.checked })} />
                      <span aria-hidden="true" />
                    </label>
                  )}
                </div>
                <p>{indicator.description}</p>
                <dl className="indicator-explanation">
                  <div><dt>计算方式</dt><dd>{indicator.formula}</dd></div>
                  <div><dt>使用限制</dt><dd>{indicator.caution}</dd></div>
                </dl>
                <IndicatorParameters key={`${indicator.id}/${resetVersion}`} indicator={indicator} settings={settings}
                  onSave={(parameters) => changeIndicator(indicator.id, { parameters })} />
              </article>
            ))}
          </div>}
    </div>
  )
}
