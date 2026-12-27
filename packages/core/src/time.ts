import { MemoriumError } from './errors.js';

export const MS_PER_DAY = 86_400_000;

export function nowIso(date: Date = new Date()): string {
  return date.toISOString();
}

export function addDaysIso(iso: string, days: number): string {
  return new Date(Date.parse(iso) + days * MS_PER_DAY).toISOString();
}

export function addHoursIso(iso: string, hours: number): string {
  return new Date(Date.parse(iso) + hours * 3_600_000).toISOString();
}

export function daysBetween(fromIso: string, toIso: string): number {
  return (Date.parse(toIso) - Date.parse(fromIso)) / MS_PER_DAY;
}

export function parseIsoTimestamp(value: string): string {
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) {
    throw new MemoriumError(
      'invalid_argument',
      'Invalid timestamp.',
      'Use an ISO-8601 date or timestamp such as YYYY-MM-DD or YYYY-MM-DDTHH:mm:ssZ.',
    );
  }
  return new Date(ms).toISOString();
}

export function isIsoBefore(a: string, b: string): boolean {
  return Date.parse(a) < Date.parse(b);
}
