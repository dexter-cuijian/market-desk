import type { Value } from '../data/types';

export const number = (value: Value | undefined, digits = 2) =>
  value == null || !Number.isFinite(value) ? '—'
    : value.toLocaleString('zh-CN', { minimumFractionDigits: digits, maximumFractionDigits: digits });

export const percent = (value: Value | undefined, signed = false, digits = 2) =>
  value == null || !Number.isFinite(value) ? '—'
    : `${signed && value > 0 ? '+' : ''}${number(value * 100, digits)}%`;

export function cny(value: Value | undefined, digits = 2): string {
  if (value == null || !Number.isFinite(value)) return '—';
  if (Math.abs(value) >= 1e12) return `${number(value / 1e12, digits)} 万亿`;
  if (Math.abs(value) >= 1e8) return `${number(value / 1e8, digits)} 亿`;
  if (Math.abs(value) >= 1e4) return `${number(value / 1e4, digits)} 万`;
  return number(value, digits);
}

export const direction = (value: Value | undefined) => value == null || value === 0 ? '' : value > 0 ? 'up' : 'down';

export function chinaDateTime(value?: string): string {
  if (!value || Number.isNaN(Date.parse(value))) return '—';
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', dateStyle: 'medium', timeStyle: 'short',
  }).format(new Date(value));
}
