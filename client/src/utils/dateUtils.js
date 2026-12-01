/**
 * Shared IST (Asia/Kolkata) date & time helpers.
 */

export function getTodayIST() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

export function getCurrentMonthIST() {
  return getTodayIST().slice(0, 7);
}

export function getPreviousMonthIST() {
  const [year, month] = getCurrentMonthIST().split('-').map(Number);
  const d = new Date(Date.UTC(year, month - 2, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function normalizeMonthYear(val) {
  const s = String(val || '').trim();
  if (/^\d{4}-\d{2}$/.test(s)) return s;
  const mmYyyy = s.match(/^(\d{2})-(\d{4})$/);
  if (mmYyyy) return `${mmYyyy[2]}-${mmYyyy[1]}`;
  return s;
}

export function formatMonthYearLabel(val) {
  const normalized = normalizeMonthYear(val);
  if (!/^\d{4}-\d{2}$/.test(normalized)) return val || '--';
  const [year, month] = normalized.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function formatTimeIST(isoString) {
  if (!isoString) return null;
  try {
    const date = new Date(isoString);
    if (Number.isNaN(date.getTime())) {
      if (/^\d{2}:\d{2}/.test(isoString)) {
        const [h, m] = isoString.split(':').map(Number);
        const ampm = h >= 12 ? 'PM' : 'AM';
        const hour12 = h % 12 || 12;
        return `${String(hour12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${ampm}`;
      }
      return isoString;
    }
    return date
      .toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
        timeZone: 'Asia/Kolkata',
      })
      .toUpperCase();
  } catch {
    return isoString;
  }
}
