/**
 * Ponte entre o FinanSee e o Chart.js (carregado via CDN como global `Chart`).
 * Centraliza o ciclo de vida: toda criação passa por createChart(), que
 * derruba qualquer instância presa ao mesmo <canvas> (evita "Canvas is already in use"),
 * e toda destruição passa por destroyChart().
 */

const DOUGHNUT_PALETTE = [
  '#059669', '#0ea5e9', '#f59e0b', '#8b5cf6', '#e11d48',
  '#14b8a6', '#64748b', '#f97316', '#84cc16', '#ec4899',
];

export const compactCurrencyFormatter = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
  maximumFractionDigits: 0,
});

let defaultsApplied = false;

function cssVar(name, fallback) {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

/** false se o CDN não carregou (offline, bloqueado etc.). As views devem tratar esse caso. */
export function isChartJsAvailable() {
  return typeof globalThis.Chart === 'function';
}

/** Cores lidas das variáveis CSS, para os gráficos acompanharem o tema. */
export function getChartColors() {
  return {
    income: cssVar('--color-income', '#059669'),
    expense: cssVar('--color-expense', '#e11d48'),
    grid: cssVar('--color-border', '#e5eae8'),
    surface: cssVar('--color-surface', '#ffffff'),
    palette: DOUGHNUT_PALETTE,
  };
}

function applyDefaults() {
  if (defaultsApplied) return;
  const { Chart } = globalThis;
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
  Chart.defaults.font.size = 12;
  Chart.defaults.color = cssVar('--color-text-muted', '#5f6f68');
  defaultsApplied = true;
}

/** Cria um gráfico no canvas, destruindo antes qualquer instância já associada a ele. */
export function createChart(canvas, config) {
  applyDefaults();
  globalThis.Chart.getChart(canvas)?.destroy();
  return new globalThis.Chart(canvas, config);
}

/** Destrói com segurança e devolve null, para usar como `chart = destroyChart(chart)`. */
export function destroyChart(chart) {
  if (chart) {
    try {
      chart.destroy();
    } catch (error) {
      console.warn('[FinanSee] Falha ao destruir gráfico.', error);
    }
  }
  return null;
}
