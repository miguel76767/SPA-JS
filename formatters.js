const currencyFormatter = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
});

/** 1234.5 -> "R$ 1.234,50" */
export function formatCurrency(value) {
  const n = Number(value);
  return currencyFormatter.format(Number.isFinite(n) ? n : 0);
}

/** 'YYYY-MM-DD' -> 'DD/MM/AAAA' (sem usar Date, evitando bugs de fuso horário) */
export function formatDate(isoDate) {
  if (typeof isoDate !== 'string') return '';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!match) return '';
  const [, year, month, day] = match;
  return `${day}/${month}/${year}`;
}

/** Date -> 'YYYY-MM-DD' no fuso local */
export function toISODate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** 'YYYY-MM-DD' -> 'YYYY-MM' (chave de mês, útil para agrupar) */
export function toMonthKey(isoDate) {
  return typeof isoDate === 'string' ? isoDate.slice(0, 7) : '';
}
