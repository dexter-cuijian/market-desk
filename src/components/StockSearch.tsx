import { ArrowUpRight, Search, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { Quote } from '../data/types';

export function matchQuotes(quotes: Quote[], input: string) {
  const term = input.trim().toLowerCase();
  return term ? quotes.filter(q => [q.code, q.name, q.industry].some(field => field?.toLowerCase().includes(term))) : quotes;
}

export function StockSearch({ quotes }: { quotes: Quote[] }) {
  const [input, setInput] = useState('');
  const [open, setOpen] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const resultsId = useId();
  const matches = matchQuotes(quotes, input).slice(0, 7);
  const hasTerm = input.trim().length > 0;
  const visible = open && hasTerm;

  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        field.current?.focus();
      }
    }
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, []);

  function clear() {
    setInput('');
    setOpen(false);
  }

  return <form className="stock-search" role="search" onSubmit={event => {
    event.preventDefault();
    if (!hasTerm || !matches[0]) return;
    window.location.hash = `/stock/${matches[0].code}`;
    clear();
    field.current?.blur();
  }} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }} onKeyDown={event => { if (event.key === 'Escape') clear(); }}>
    <Search size={17} aria-hidden="true" />
    <input ref={field} aria-label="搜索股票或指数" aria-controls={resultsId} type="search"
      placeholder="搜索股票、代码或指数" value={input}
      onFocus={() => setOpen(true)}
      onChange={event => { setInput(event.target.value); setOpen(true); }} />
    {hasTerm ? <button type="button" className="search-clear" aria-label="清空搜索" onClick={() => { clear(); field.current?.focus(); }}><X size={16} /></button>
      : <kbd aria-hidden="true">⌘ K</kbd>}
    <div id={resultsId} className="search-results" hidden={!visible}>
      {matches.length ? <ul>{matches.map(row => <li key={row.code}>
        <a href={`#/stock/${row.code}`} onClick={clear}>
          <span><strong>{row.name}</strong> <span className="muted">{row.code.toUpperCase()}</span></span><ArrowUpRight size={15} />
        </a>
      </li>)}</ul> : <p className="muted">当前快照中没有匹配证券。</p>}
    </div>
  </form>;
}
