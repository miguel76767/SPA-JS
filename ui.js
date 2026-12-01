import { formatCurrency } from './formatters.js';

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Todo texto digitado pelo usuário passa por aqui antes de entrar no innerHTML. */
export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch]);
}

/**
 * 75 -> "75%", 99.96 -> "99,9%".
 * Trunca (nunca arredonda para cima) para que 99,96% não apareça como "100%"
 * enquanto o status ainda é "warning".
 */
export function formatPercent(value) {
  const n = Number.isFinite(value) ? value : 0;
  const truncated = Math.floor(n * 10 + 1e-9) / 10;
  return `${truncated.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
}

/** Receita: "+ R$ 10,00" / Despesa: "− R$ 10,00" (o sinal evita depender só da cor). */
export function signedCurrency(tx) {
  return `${tx.type === 'income' ? '+' : '−'} ${formatCurrency(tx.amount)}`;
}
