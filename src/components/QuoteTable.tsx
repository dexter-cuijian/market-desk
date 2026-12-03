import { Star } from 'lucide-react';
import type { IntradayQuote } from '../data/intraday';
import type { Quote } from '../data/types';
import { cny, direction, number, percent } from '../utils/format';

export function QuoteTable({ rows, watched, toggleWatch, returns = false, intraday }: {
  rows: Quote[];
  watched: string[];
  toggleWatch: (code: string) => void;
  returns?: boolean;
  intraday?: {
    date: string;
    snapshotDate: string;
    quotes: Partial<Record<string, IntradayQuote>>;
  };
}) {
  return <div className="table-scroll" tabIndex={0} aria-label="证券报价表，可横向滚动">
    <table className="data-table quote-table">
      <thead><tr>
        <th scope="col">证券</th><th scope="col">最新价</th><th scope="col">日涨跌</th>
        {returns && <><th scope="col">5 日</th><th scope="col">20 日</th><th scope="col">60 日</th><th scope="col">年初至今</th></>}
        <th scope="col">成交额</th><th scope="col">量比</th><th scope="col">换手率</th><th scope="col">短期评分</th><th scope="col" aria-label="自选"></th>
      </tr></thead>
      <tbody>{rows.map(row => {
        const active = watched.includes(row.code);
        const observed = intraday?.quotes[row.code];
        const live = observed && observed.tradingDate === intraday?.date ? observed : undefined;
        const change = live ? live.price / live.previousClose - 1 : row.change;
        return <tr key={row.code}>
          <th scope="row"><a className="quote-name" href={`#/stock/${row.code}`}><strong>{row.name}</strong><span>{row.code.toUpperCase()}</span></a></th>
          <td>{number(live?.price ?? row.price)}
            {intraday && (live ? <time className="quote-observed-at" dateTime={`${live.tradingDate}T${live.time}+08:00`}>{live.time}</time>
              : <span className="quote-observed-at"><time dateTime={intraday.snapshotDate} title={intraday.snapshotDate}>{intraday.snapshotDate.slice(5)}</time> 收盘</span>)}</td>
          <td className={direction(change)}>{percent(change, true)}</td>
          {returns && [row.returns.d5, row.returns.d20, row.returns.d60, row.returns.ytd].map((value, index) =>
            <td className={direction(value)} key={index}>{percent(value, true)}</td>)}
          <td>{cny(row.amount)}</td><td>{number(row.volumeRatio)}{row.volumeRatio != null && '×'}</td>
          <td>{percent(row.turnover)}</td><td>{number(row.score.short, 0)}</td>
          <td><button className={`icon-button star-button ${active ? 'is-watched' : ''}`} aria-pressed={active}
            aria-label={`${active ? '移除自选' : '加入自选'} ${row.name}`} onClick={() => toggleWatch(row.code)}>
            <Star size={17} fill={active ? 'currentColor' : 'none'} aria-hidden="true" />
          </button></td>
        </tr>;
      })}</tbody>
    </table>
  </div>;
}
