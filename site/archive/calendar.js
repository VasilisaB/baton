// Calendar arithmetic uses UTC calendar days, never a camera or browser timezone.
export function shiftDay(day, amount) {
  const date = new Date(day + 'T12:00:00Z');
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

export function shiftMonth(month, amount) {
  const date = new Date(month + '-01T12:00:00Z');
  date.setUTCMonth(date.getUTCMonth() + amount);
  return date.toISOString().slice(0, 7);
}

export function monthDays(month) {
  const first = new Date(month + '-01T12:00:00Z');
  const next = new Date(first);
  next.setUTCMonth(next.getUTCMonth() + 1);
  next.setUTCDate(0);
  return {
    offset: (first.getUTCDay() + 6) % 7,
    days: Array.from({ length: next.getUTCDate() }, (_, i) => month + '-' + String(i + 1).padStart(2, '0')),
  };
}

export function chooseDay(view, day) {
  if (view.date !== 'range' || !view.from || view.to) return { ...view, date: 'range', from: day, to: '' };
  return { ...view, date: 'range', from: day < view.from ? day : view.from, to: day < view.from ? view.from : day };
}
