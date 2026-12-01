import { getState, subscribe } from '../store.js';
import {
  getAvailableMonths,
  getMonthSummary,
  getTotalBalance,
  getExpensesByCategory,
  getMonthlyEvolution,
  getRecentTransactions,
  getMonthName,
  generateInsights,
  selectTopInsights,
} from '../analytics.js';
import { formatCurrency, formatDate } from '../utils/formatters.js';
import { escapeHtml, formatPercent, signedCurrency } from '../utils/ui.js';
import {
  isChartJsAvailable,
  getChartColors,
  createChart,
  destroyChart,
  compactCurrencyFormatter,
} from '../utils/charts.js';

const RECENT_LIMIT = 5;
const INSIGHTS_LIMIT = 5;

const INSIGHT_ICONS = {
  warning:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l10 18H2L12 3z"/><path d="M12 10v5M12 18h.01"/></svg>',
  positive:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.7 2.7L16 9.5"/></svg>',
  info: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>',
};

/* ============================================================
   Templates
   ============================================================ */

function toneOf(value) {
  if (value > 0) return 'income';
  if (value < 0) return 'expense';
  return '';
}

function shellHTML() {
  return `
    <header class="page-header page-header--actions">
      <div>
        <h1 class="page-header__title">Dashboard</h1>
        <p class="page-header__subtitle">Visão geral das suas finanças</p>
      </div>
      <div class="page-header__controls">
        <div class="field month-picker">
          <label class="field__label" for="dash-month">Mês</label>
          <select class="input" id="dash-month"></select>
        </div>
      </div>
    </header>

    <section id="dash-kpis" class="kpi-grid" aria-label="Indicadores principais"></section>

    <section class="insights-section" aria-labelledby="insights-title">
      <header class="insights-section__header">
        <h2 class="insights-section__title" id="insights-title">Insights Inteligentes</h2>
        <p class="chart-card__subtitle" id="insights-subtitle"></p>
      </header>
      <div id="dash-insights" class="insights-grid"></div>
    </section>

    <section class="dashboard-charts" aria-label="Gráficos">
      <article class="card chart-card">
        <header class="chart-card__header">
          <div>
            <h2 class="chart-card__title">Evolução Financeira</h2>
            <p class="chart-card__subtitle">Receitas vs. despesas mês a mês</p>
          </div>
        </header>
        <div id="chart-evolution"></div>
      </article>

      <article class="card chart-card">
        <header class="chart-card__header">
          <div>
            <h2 class="chart-card__title">Despesas por Categoria</h2>
            <p class="chart-card__subtitle" id="chart-categories-subtitle"></p>
          </div>
        </header>
        <div id="chart-categories"></div>
      </article>
    </section>

    <article class="card recent-card" id="dash-recent" aria-label="Transações recentes"></article>
  `;
}

function kpiHTML({ label, value, tone = '', hint = '' }) {
  return `
    <article class="kpi">
      <p class="kpi__label">${label}</p>
      <p class="kpi__value${tone ? ` kpi__value--${tone}` : ''}">${value}</p>
      ${hint ? `<p class="kpi__hint">${escapeHtml(hint)}</p>` : ''}
    </article>
  `;
}

function monthOptionsHTML(monthsAscending, selected) {
  if (monthsAscending.length === 0) return '<option value="">Sem dados</option>';
  return [...monthsAscending]
    .reverse()
    .map(
      (month) =>
        `<option value="${month}"${month === selected ? ' selected' : ''}>${escapeHtml(getMonthName(month))}</option>`
    )
    .join('');
}

function emptyInlineHTML(message, { tall = false } = {}) {
  return `<div class="empty-inline${tall ? ' empty-inline--chart' : ''}"><p>${escapeHtml(message)}</p></div>`;
}

function recentItemHTML(tx) {
  const kind = tx.type === 'income' ? 'income' : 'expense';
  return `
    <li class="recent-item">
      <div class="recent-item__main">
        <p class="recent-item__desc">${escapeHtml(tx.description)}</p>
        <p class="recent-item__meta">
          <span>${formatDate(tx.date)}</span>
          <span class="badge badge--${kind}">${escapeHtml(tx.category)}</span>
        </p>
      </div>
      <p class="tx-amount tx-amount--${kind}">${signedCurrency(tx)}</p>
    </li>
  `;
}

function recentHTML(items, yearMonth) {
  const subtitle = yearMonth
    ? `Últimas ${RECENT_LIMIT} de ${getMonthName(yearMonth)}`
    : 'Nenhum mês selecionado';

  return `
    <header class="chart-card__header">
      <div>
        <h2 class="chart-card__title">Transações Recentes</h2>
        <p class="chart-card__subtitle">${escapeHtml(subtitle)}</p>
      </div>
      <a class="link-action" href="#/transacoes">Ver todas →</a>
    </header>
    ${
      items.length
        ? `<ul class="recent-list">${items.map((tx) => recentItemHTML(tx)).join('')}</ul>`
        : emptyInlineHTML('Nenhuma transação neste mês.')
    }
  `;
}

/** title/message trazem texto do usuário (categoria, título de meta): sempre escapados. */
function insightHTML(insight) {
  const type = INSIGHT_ICONS[insight.type] ? insight.type : 'info';
  return `
    <article class="insight insight--${type}">
      <span class="insight__icon">${INSIGHT_ICONS[type]}</span>
      <div class="insight__body">
        <h3 class="insight__title">${escapeHtml(insight.title)}</h3>
        <p class="insight__text">${escapeHtml(insight.message)}</p>
      </div>
    </article>
  `;
}

/* ============================================================
   Configuração dos gráficos
   ============================================================ */

function evolutionConfig(series) {
  const colors = getChartColors();

  return {
    type: 'bar',
    data: {
      labels: series.map((point) => point.label),
      datasets: [
        {
          label: 'Receitas',
          data: series.map((point) => point.income),
          backgroundColor: colors.income,
          borderRadius: 4,
          maxBarThickness: 36,
        },
        {
          label: 'Despesas',
          data: series.map((point) => point.expense),
          backgroundColor: colors.expense,
          borderRadius: 4,
          maxBarThickness: 36,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { position: 'top', align: 'end', labels: { usePointStyle: true, boxWidth: 8 } },
        tooltip: {
          callbacks: {
            label: (context) => ` ${context.dataset.label}: ${formatCurrency(context.parsed.y)}`,
            afterBody: (items) => `Balanço: ${formatCurrency(series[items[0].dataIndex].balance)}`,
          },
        },
      },
      scales: {
        x: { grid: { display: false } },
        y: {
          beginAtZero: true,
          border: { display: false },
          grid: { color: colors.grid },
          ticks: { callback: (value) => compactCurrencyFormatter.format(value) },
        },
      },
    },
  };
}

function categoriesConfig(items) {
  const colors = getChartColors();

  return {
    type: 'doughnut',
    data: {
      labels: items.map((item) => item.category),
      datasets: [
        {
          data: items.map((item) => item.total),
          backgroundColor: items.map((_, index) => colors.palette[index % colors.palette.length]),
          borderColor: colors.surface,
          borderWidth: 2,
          hoverOffset: 6,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '62%',
      plugins: {
        legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, padding: 14 } },
        tooltip: {
          callbacks: {
            label: (context) =>
              ` ${context.label}: ${formatCurrency(context.parsed)} (${formatPercent(items[context.dataIndex].percentage)})`,
          },
        },
      },
    },
  };
}

function describeCategories(items) {
  return items
    .slice(0, 5)
    .map((item) => `${item.category} ${formatPercent(item.percentage)}`)
    .join(', ');
}

/* ============================================================
   View
   ============================================================ */

/**
 * Monta o Dashboard. O cleanup retornado destrói os gráficos, remove os
 * listeners (AbortController) e cancela a assinatura do store.
 */
export function mount(container) {
  const abort = new AbortController();
  const { signal } = abort;

  let { transactions, budgets, goals } = getState();
  let selectedMonth = null;
  const charts = { evolution: null, categories: null };

  const root = document.createElement('div');
  root.className = 'dashboard-view';
  root.innerHTML = shellHTML();
  container.replaceChildren(root);

  const $ = (selector) => root.querySelector(selector);
  const monthSelect = $('#dash-month');
  const kpisEl = $('#dash-kpis');
  const evolutionEl = $('#chart-evolution');
  const categoriesEl = $('#chart-categories');
  const categoriesSubtitleEl = $('#chart-categories-subtitle');
  const recentEl = $('#dash-recent');
  const insightsEl = $('#dash-insights');
  const insightsSubtitleEl = $('#insights-subtitle');

  /* ---------- Renderização ---------- */

  function renderMonthSelect(monthsAscending) {
    // Mantém a escolha do usuário se o mês ainda existir; senão, o mais recente
    if (!selectedMonth || !monthsAscending.includes(selectedMonth)) {
      selectedMonth = monthsAscending.length ? monthsAscending[monthsAscending.length - 1] : null;
    }
    monthSelect.innerHTML = monthOptionsHTML(monthsAscending, selectedMonth);
    monthSelect.disabled = monthsAscending.length === 0;
  }

  function renderKpis() {
    const summary = getMonthSummary(transactions, selectedMonth);
    const total = getTotalBalance(transactions);
    const monthName = selectedMonth ? getMonthName(selectedMonth) : 'Sem dados';

    kpisEl.innerHTML = [
      kpiHTML({ label: 'Saldo Acumulado', value: formatCurrency(total), tone: toneOf(total), hint: 'Todas as transações' }),
      kpiHTML({ label: 'Receitas do Mês', value: formatCurrency(summary.income), tone: 'income', hint: monthName }),
      kpiHTML({ label: 'Despesas do Mês', value: formatCurrency(summary.expense), tone: 'expense', hint: monthName }),
      kpiHTML({ label: 'Balanço do Mês', value: formatCurrency(summary.balance), tone: toneOf(summary.balance), hint: 'Receitas − Despesas' }),
    ].join('');
  }

  // Regra do ciclo de vida: destruir o gráfico ANTES de mexer no DOM do canvas.
  function renderEvolution() {
    charts.evolution = destroyChart(charts.evolution);

    const series = getMonthlyEvolution(transactions);
    if (series.length === 0) {
      evolutionEl.innerHTML = emptyInlineHTML('Ainda não há transações para exibir a evolução.', { tall: true });
      return;
    }
    if (!isChartJsAvailable()) {
      evolutionEl.innerHTML = emptyInlineHTML('Não foi possível carregar a biblioteca de gráficos. Verifique sua conexão.', { tall: true });
      return;
    }

    const first = series[0].label;
    const last = series[series.length - 1].label;
    evolutionEl.innerHTML = `
      <div class="chart-box">
        <canvas role="img" aria-label="Gráfico de barras com receitas e despesas de cada mês, de ${first} a ${last}"></canvas>
      </div>`;
    charts.evolution = createChart(evolutionEl.querySelector('canvas'), evolutionConfig(series));
  }

  function renderCategories() {
    charts.categories = destroyChart(charts.categories);

    const items = getExpensesByCategory(transactions, selectedMonth);
    const { expense } = getMonthSummary(transactions, selectedMonth);
    categoriesSubtitleEl.textContent = items.length
      ? `${getMonthName(selectedMonth)} · Total ${formatCurrency(expense)}`
      : selectedMonth
        ? getMonthName(selectedMonth)
        : 'Nenhum mês selecionado';

    if (items.length === 0) {
      categoriesEl.innerHTML = emptyInlineHTML('Nenhuma despesa registrada neste mês.', { tall: true });
      return;
    }
    if (!isChartJsAvailable()) {
      categoriesEl.innerHTML = emptyInlineHTML('Não foi possível carregar a biblioteca de gráficos. Verifique sua conexão.', { tall: true });
      return;
    }

    categoriesEl.innerHTML = `
      <div class="chart-box">
        <canvas role="img" aria-label="Gráfico de rosca das despesas por categoria: ${escapeHtml(describeCategories(items))}"></canvas>
      </div>`;
    charts.categories = createChart(categoriesEl.querySelector('canvas'), categoriesConfig(items));
  }

  function renderRecent() {
    recentEl.innerHTML = recentHTML(getRecentTransactions(transactions, selectedMonth, RECENT_LIMIT), selectedMonth);
  }

  function renderInsights() {
    insightsSubtitleEl.textContent = selectedMonth
      ? `Análise de ${getMonthName(selectedMonth)} com base nos seus dados`
      : 'Nenhum mês selecionado';

    const insights = selectTopInsights(
      generateInsights({ transactions, budgets, goals }, selectedMonth),
      INSIGHTS_LIMIT
    );

    insightsEl.innerHTML = insights.length
      ? insights.map((insight) => insightHTML(insight)).join('')
      : emptyInlineHTML('Ainda não há histórico suficiente para gerar insights. Registre transações para começar.');
  }

  function renderAll() {
    renderMonthSelect(getAvailableMonths(transactions));
    renderKpis();
    renderInsights();
    renderEvolution();
    renderCategories();
    renderRecent();
  }

  /* ---------- Eventos (delegação no root) ---------- */

  root.addEventListener(
    'change',
    (event) => {
      if (event.target.id !== 'dash-month') return;
      selectedMonth = event.target.value || null;
      // A evolução mensal não depende do mês escolhido, então não é recriada
      renderKpis();
      renderInsights();
      renderCategories();
      renderRecent();
    },
    { signal }
  );

  const unsubscribe = subscribe((state) => {
    transactions = state.transactions;
    budgets = state.budgets;
    goals = state.goals;
    renderAll();
  });

  renderAll();

  /* ---------- Cleanup ---------- */

  return function cleanup() {
    unsubscribe();
    abort.abort();
    charts.evolution = destroyChart(charts.evolution);
    charts.categories = destroyChart(charts.categories);
  };
}
