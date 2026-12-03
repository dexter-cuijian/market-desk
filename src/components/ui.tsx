import type { ReactNode } from 'react';
import { CircleAlert, RefreshCw } from 'lucide-react';

export function SectionHeading({ title, meta, action }: { title: string; meta?: ReactNode; action?: ReactNode }) {
  return <div className="panel-header">
    <div><h2>{title}</h2>{meta && <p className="muted">{meta}</p>}</div>
    {action}
  </div>;
}

export function EmptyState({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return <div className="empty-state"><p>{children}</p>{action}</div>;
}

export function Loading({ label = '正在读取静态快照' }: { label?: string }) {
  return <div className="panel loading-panel" role="status">
    <span>{label}…</span>
    <div className="loading-bars" aria-hidden="true"><i /><i /><i /></div>
  </div>;
}

export function DataError({ error, retry }: { error: string; retry: () => void }) {
  return <div className="notice notice--warning" role="status">
    <CircleAlert size={18} aria-hidden="true" />
    <div><strong>暂时无法读取数据</strong><p>{error}</p></div>
    <button className="button" onClick={retry}><RefreshCw size={15} /> 重试</button>
  </div>;
}
