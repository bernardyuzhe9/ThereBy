import { t, lang, LOCALE } from './i18n.js';
// All times are Malaysian (UTC+8, no daylight saving), whatever the device is set to.
const OFF = 8 * 3600e3;
export function myNow(ms = Date.now()) {
  const d = new Date(ms + OFF);
  return { date: d.toISOString().slice(0, 10), sec: d.getUTCHours() * 3600 + d.getUTCMinutes() * 60 + d.getUTCSeconds() };
}
export const addDays = (date, n) => new Date(Date.parse(date + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
export const weekday = (date) => new Date(date + 'T00:00:00Z').getUTCDay();
export function clock(sec) {
  const m = Math.round(sec / 60) % 1440, h = Math.floor(m / 60);
  return `${h % 12 || 12}:${String(m % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}
export function span(sec) {
  const m = Math.max(1, Math.round(sec / 60));
  return t(m < 60 ? '{m} min' : m % 60 ? '{h} hr {m} min' : '{h} hr', { h: Math.floor(m / 60), m: m < 60 ? m : m % 60 });
}
export function dayLabel(date, today) {
  if (date === today) return t('today');
  if (date === addDays(today, 1)) return t('tomorrow');
  return new Date(date + 'T00:00:00Z').toLocaleDateString(LOCALE[lang], { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
}
