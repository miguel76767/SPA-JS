import { getState, subscribe, importState, resetToSeed, validateStateData } from '../store.js';
import { getAvailableMonths, getMonthlyReport, getMonthName } from '../analytics.js';
import { formatCurrency, formatDate, toISODate } from '../utils/formatters.js';
import { escapeHtml, formatPercent } from '../utils/ui.js';
import {
  buildTransactionsCsv,
  buildBackupJson,
  csvFilename,
  backupFilename,
  downloadFile,
} from '../utils/exporters.js';

const MAX_BACKUP_BYTES = 5 * 1024 * 1024; // 5 MB: muito além do que o app gera

const STATUS_LABELS = { ok: 'Dentro do limite', warning: 'Em atenção', exceeded: 'Excedido' };
const TYPE_LABELS = { income: 'receita', expense: 'despesa' };

/* ============================================================
   Helpers de apresentação (nenhum cálculo de negócio aqui)
   ============================================================ */

function currentMonthKey() {
  return toISODate(new Date()).slice(0, 7);
}

/** 12.3 -> "12,3%"; -12.3 -> "−12,3%"; null -> "—" (formatPercent trunca valores positivos). */
function formatRate(rate) {
  if (rate === null || !Number.isFinite(rate)) return '—';
  return `${rate < 0 ? '−' : ''}${formatPercent(Math.abs(rate))}`;
}

/**
 * Badge de variação vs. mês anterior. `goodWhen`: 'up' (receita, balanço) ou 'down' (despesa).
 * Sem base percentual (mês anterior = 0) mostra a diferença em reais.
 */
function deltaHTML(metric, goodWhen, previousLabel) {
  if (!metric) return '';
  const { diff, percentChange } = metric;

  if (diff === 0) {
    return `<span class="delta delta--neutral">sem variação vs. ${escapeHtml(previousLabel)}</span>`;
  }

  const up = diff > 0;
  const good = goodWhen === 'up' ? up : !up;
  const amount =
    percentChange === null ? formatCurrency(Math.abs(diff)) : formatPercent(Math.abs(percentChange));

  return `
    <span class="delta delta--${good ? 'good' : 'bad'}" title="${up ? 'Aumento' : 'Redução'} de ${formatCurrency(Math.abs(diff))} em relação a ${escapeHtml(previousLabel)}">
      <span aria-hidden="true">${up ? '▲' : '▼'}</span> ${up ? '+' : '−'}${amount} vs. ${escapeHtml(previousLabel)}
    </span>`;
}

/* ============================================================
   Templates
   ============================================================ */

function shellHTML() {
  return `
    <header class="page-header page-header--actions no-print">
      <div>
        <h1 class="page-header__title">Relatórios Mensais</h1>
        <p class="page-header__subtitle">Fechamento completo do mês, pronto para exportar e imprimir</p>
      </div>
      <div class="page-header__controls report-actions no-print">
        <div class="field month-picker">
          <label class="field__label" for="rep-month">Mês</label>
          <select class="input" id="rep-month"></select>
        </div>
        <button type="button" class="btn btn--secondary" data-action="export-csv">Exportar CSV</button>
        <button type="button" class="btn" data-action="print">Imprimir / Salvar PDF</button>
      </div>
    </header>

    <div id="report-area"></div>

    <section class="data-card no-print" aria-labelledby="data-title">
      <div>
        <h2 class="data-card__title" id="data-title">Gerenciamento de Dados</h2>
        <p class="data-card__text">Seus dados ficam salvos apenas neste navegador. Exporte um backup para guardar ou levar para outro aparelho.</p>
      </div>
      <div class="data-card__actions">
        <button type="button" class="btn btn--sm btn--secondary" data-action="export-backup">Exportar Backup (.json)</button>
        <label class="btn btn--sm btn--secondary file-btn">
          Importar Backup (.json)
          <input class="file-btn__input" id="backup-file" type="file" accept=".json,application/json" />
        </label>
        <button type="button" class="btn btn--sm btn--outline-danger" data-action="reset-seed">Restaurar Dados de Exemplo</button>
      </div>
      <p class="feedback" id="data-feedback" role="status" aria-live="polite" hidden></p>
    </section>

    <dialog id="data-modal" class="modal no-print" aria-labelledby="data-modal-title">
      <div id="data-modal-panel" class="modal__panel"></div>
    </dialog>
  `;
}

function monthOptionsHTML(months, selected) {
  return months
    .map(
      (month) =>
        `<option value="${month}"${month === selected ? ' selected' : ''}>${escapeHtml(getMonthName(month))}</option>`
    )
    .join('');
}

function emptyHTML(label) {
  return `
    <div class="empty-state">
      <h2 class="empty-state__title">Sem transações em ${escapeHtml(label)}</h2>
      <p class="empty-state__text">Não há lançamentos neste mês para gerar o relatório. Registre receitas e despesas para ver o fechamento aqui.</p>
      <a class="btn" href="#/transacoes">Ir para Transações</a>
    </div>
  `;
}

function statHTML({ label, value, tone = '', delta = '', hint = '' }) {
  return `
    <article class="report-stat">
      <p class="report-stat__label">${label}</p>
      <p class="report-stat__value${tone ? ` report-stat__value--${tone}` : ''}">${value}</p>
      ${delta ? `<p class="report-stat__delta">${delta}</p>` : ''}
      ${hint ? `<p class="report-stat__hint">${escapeHtml(hint)}</p>` : ''}
    </article>
  `;
}

function summarySectionHTML(report) {
  const { summary, previousComparison: prev } = report;
  const prevLabel = prev?.shortLabel ?? '';
  const balanceTone = summary.balance > 0 ? 'income' : summary.balance < 0 ? 'expense' : '';
  const rateTone = summary.savingsRate === null ? '' : summary.savingsRate < 0 ? 'expense' : 'income';

  return `
    <section class="report-section" aria-labelledby="rep-summary-title">
      <h2 class="report-section__title" id="rep-summary-title">Resumo Executivo do Mês</h2>
      <div class="report-stats">
        ${statHTML({ label: 'Receitas', value: formatCurrency(summary.income), tone: 'income', delta: deltaHTML(prev?.income, 'up', prevLabel) })}
        ${statHTML({ label: 'Despesas', value: formatCurrency(summary.expense), tone: 'expense', delta: deltaHTML(prev?.expense, 'down', prevLabel) })}
        ${statHTML({ label: 'Balanço Final', value: formatCurrency(summary.balance), tone: balanceTone, delta: deltaHTML(prev?.balance, 'up', prevLabel) })}
        ${statHTML({
          label: 'Taxa de Economia',
          value: formatRate(summary.savingsRate),
          tone: rateTone,
          hint: summary.savingsRate === null ? 'Sem receitas no mês' : 'do total de receitas',
        })}
      </div>
      ${prev ? '' : '<p class="report-note">Não há transações no mês anterior, então a comparação não está disponível.</p>'}
    </section>
  `;
}

function categoriesSectionHTML(report) {
  const items = report.expensesByCategory;
  const body = items.length
    ? `
      <div class="table-scroll">
        <table class="report-table">
          <thead>
            <tr>
              <th scope="col">Categoria</th>
              <th scope="col" class="num">Valor</th>
              <th scope="col" class="num">% do Total</th>
              <th scope="col"><span class="visually-hidden">Proporção</span></th>
            </tr>
          </thead>
          <tbody>
            ${items
              .map(
                (item) => `
              <tr>
                <td>${escapeHtml(item.category)}</td>
                <td class="num">${formatCurrency(item.total)}</td>
                <td class="num">${formatPercent(item.percentage)}</td>
                <td class="report-table__bar"><div class="mini-bar" aria-hidden="true"><div class="mini-bar__fill" style="width: ${Math.min(100, item.percentage).toFixed(1)}%"></div></div></td>
              </tr>`
              )
              .join('')}
          </tbody>
          <tfoot>
            <tr>
              <td>Total de despesas</td>
              <td class="num">${formatCurrency(report.summary.expense)}</td>
              <td class="num">100%</td>
              <td></td>
            </tr>
          </tfoot>
        </table>
      </div>`
    : '<p class="report-empty">Nenhuma despesa registrada neste mês.</p>';

  return `
    <section class="report-section" aria-labelledby="rep-cat-title">
      <h2 class="report-section__title" id="rep-cat-title">Distribuição de Gastos por Categoria</h2>
      ${body}
    </section>
  `;
}

function topExpensesSectionHTML(report) {
  const items = report.topExpenses;
  const body = items.length
    ? `
      <div class="table-scroll">
        <table class="report-table">
          <thead>
            <tr>
              <th scope="col">Data</th>
              <th scope="col">Descrição</th>
              <th scope="col">Categoria</th>
              <th scope="col" class="num">Valor</th>
            </tr>
          </thead>
          <tbody>
            ${items
              .map(
                (tx) => `
              <tr>
                <td class="nowrap">${formatDate(tx.date)}</td>
                <td class="wrap">${escapeHtml(tx.description)}</td>
                <td><span class="badge badge--expense">${escapeHtml(tx.category)}</span></td>
                <td class="num tx-amount--expense">${formatCurrency(tx.amount)}</td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>`
    : '<p class="report-empty">Nenhuma despesa registrada neste mês.</p>';

  return `
    <section class="report-section" aria-labelledby="rep-top-title">
      <h2 class="report-section__title" id="rep-top-title">Top 5 Maiores Despesas do Mês</h2>
      ${body}
    </section>
  `;
}

function budgetsSectionHTML(report) {
  const { budgetsProgress: items, budgetsSummary: s } = report;

  const body = items.length
    ? `
      <div class="budget-chips">
        <span class="budget-chip budget-chip--ok">${s.ok} dentro do limite</span>
        <span class="budget-chip budget-chip--warning">${s.warning} em atenção</span>
        <span class="budget-chip budget-chip--exceeded">${s.exceeded} ${s.exceeded === 1 ? 'excedido' : 'excedidos'}</span>
      </div>
      <div class="table-scroll">
        <table class="report-table">
          <thead>
            <tr>
              <th scope="col">Categoria</th>
              <th scope="col" class="num">Gasto</th>
              <th scope="col" class="num">Limite</th>
              <th scope="col" class="num">Uso</th>
              <th scope="col">Situação</th>
            </tr>
          </thead>
          <tbody>
            ${items
              .map(
                (item) => `
              <tr>
                <td>${escapeHtml(item.category)}</td>
                <td class="num">${formatCurrency(item.spent)}</td>
                <td class="num">${formatCurrency(item.limit)}</td>
                <td class="num">${formatPercent(item.percentage)}</td>
                <td><span class="status-badge status-badge--${item.status}">${STATUS_LABELS[item.status]}</span></td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>`
    : '<p class="report-empty">Nenhum orçamento definido. Crie limites em Orçamentos para acompanhá-los aqui.</p>';

  return `
    <section class="report-section" aria-labelledby="rep-bud-title">
      <h2 class="report-section__title" id="rep-bud-title">Desempenho dos Orçamentos</h2>
      ${body}
    </section>
  `;
}

const INSIGHT_ICONS = {
  warning: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l10 18H2L12 3z"/><path d="M12 10v5M12 18h.01"/></svg>',
  positive: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.7 2.7L16 9.5"/></svg>',
  info: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>',
};

function insightsSectionHTML(report) {
  const items = report.insights;
  const body = items.length
    ? `<div class="report-insights">${items
        .map((insight) => {
          const type = INSIGHT_ICONS[insight.type] ? insight.type : 'info';
          return `
          <article class="insight insight--${type}">
            <span class="insight__icon">${INSIGHT_ICONS[type]}</span>
            <div class="insight__body">
              <h3 class="insight__title">${escapeHtml(insight.title)}</h3>
              <p class="insight__text">${escapeHtml(insight.message)}</p>
            </div>
          </article>`;
        })
        .join('')}</div>`
    : '<p class="report-empty">Sem insights para este mês.</p>';

  return `
    <section class="report-section" aria-labelledby="rep-ins-title">
      <h2 class="report-section__title" id="rep-ins-title">Insights e Recomendações do Mês</h2>
      ${body}
    </section>
  `;
}

function sheetHTML(report) {
  const generatedAt = formatDate(toISODate(new Date()));
  return `
    <article class="report-sheet" aria-label="Relatório de ${escapeHtml(report.label)}">
      <header class="report-sheet__header">
        <div>
          <p class="report-sheet__brand"><span class="report-sheet__mark" aria-hidden="true">F</span>FinanSee · Relatório Mensal</p>
          <h2 class="report-sheet__title">${escapeHtml(report.label)}</h2>
        </div>
        <p class="report-sheet__meta">
          ${report.transactionCount} ${report.transactionCount === 1 ? 'transação' : 'transações'}<br />
          Gerado em ${generatedAt}
        </p>
      </header>

      ${summarySectionHTML(report)}
      ${categoriesSectionHTML(report)}
      ${topExpensesSectionHTML(report)}
      ${budgetsSectionHTML(report)}
      ${insightsSectionHTML(report)}
    </article>
  `;
}

function resetConfirmHTML() {
  return `
    <div class="modal__form">
      <h2 class="modal__title" id="data-modal-title">Restaurar dados de exemplo?</h2>
      <p class="modal__text">
        Todas as suas transações, orçamentos e metas atuais serão <strong>substituídos</strong> pelos dados de exemplo.
        Se quiser guardar o que existe hoje, exporte um backup antes.
      </p>
      <div class="modal__actions">
        <button type="button" class="btn btn--secondary" data-action="close-modal" autofocus>Cancelar</button>
        <button type="button" class="btn btn--danger" data-action="confirm-reset">Restaurar</button>
      </div>
    </div>
  `;
}

function importConfirmHTML(fileName, counts) {
  return `
    <div class="modal__form">
      <h2 class="modal__title" id="data-modal-title">Importar este backup?</h2>
      <p class="modal__text">
        O arquivo <strong>${escapeHtml(fileName)}</strong> contém ${counts.transactions}
        ${counts.transactions === 1 ? 'transação' : 'transações'}, ${counts.budgets}
        ${counts.budgets === 1 ? 'orçamento' : 'orçamentos'} e ${counts.goals} ${counts.goals === 1 ? 'meta' : 'metas'}.
        Ao continuar, seus dados atuais serão <strong>substituídos</strong>.
      </p>
      <div class="modal__actions">
        <button type="button" class="btn btn--secondary" data-action="close-modal" autofocus>Cancelar</button>
        <button type="button" class="btn btn--danger" data-action="confirm-import">Substituir dados</button>
      </div>
    </div>
  `;
}

/* ============================================================
   View
   ============================================================ */

/**
 * Monta a tela de Relatórios. Mesmo padrão das demais: delegação de eventos
 * no root + AbortController (inclui os listeners em `window`) + unsubscribe no cleanup.
 */
export function mount(container) {
  const abort = new AbortController();
  const { signal } = abort;

  let { transactions, budgets, goals } = getState();
  let selectedMonth = null;
  let pendingImport = null; // { data, fileName, counts } aguardando confirmação
  let titleBeforePrint = null;
  let pressedOnBackdrop = false;

  const root = document.createElement('div');
  root.className = 'reports-view';
  root.innerHTML = shellHTML();
  container.replaceChildren(root);

  const $ = (selector) => root.querySelector(selector);
  const monthSelect = $('#rep-month');
  const csvButton = $('[data-action="export-csv"]');
  const printButton = $('[data-action="print"]');
  const reportArea = $('#report-area');
  const feedbackEl = $('#data-feedback');
  const fileInput = $('#backup-file');
  const dialog = $('#data-modal');
  const panel = $('#data-modal-panel');

  /* ---------- Renderização ---------- */

  function renderMonthSelect() {
    const months = getAvailableMonths(transactions).reverse(); // mais recente primeiro
    const options = months.length ? months : [currentMonthKey()];
    if (!selectedMonth || !options.includes(selectedMonth)) selectedMonth = options[0];
    monthSelect.innerHTML = monthOptionsHTML(options, selectedMonth);
  }

  function renderReport() {
    const report = getMonthlyReport({ transactions, budgets, goals }, selectedMonth);
    const hasData = report.transactionCount > 0;
    reportArea.innerHTML = hasData ? sheetHTML(report) : emptyHTML(report.label);
    csvButton.disabled = !hasData;
    printButton.disabled = !hasData;
  }

  function showFeedback(type, message) {
    feedbackEl.textContent = message;
    feedbackEl.className = `feedback feedback--${type}`;
    feedbackEl.setAttribute('role', type === 'error' ? 'alert' : 'status');
    feedbackEl.hidden = false;
  }

  /* ---------- Modal ---------- */

  function openModal(html) {
    panel.innerHTML = html;
    if (!dialog.open) dialog.showModal();
  }

  function closeModal() {
    if (dialog.open) dialog.close();
  }

  /* ---------- Ações ---------- */

  function exportCsv() {
    if (csvButton.disabled) return;
    downloadFile(
      csvFilename(selectedMonth),
      buildTransactionsCsv(transactions, selectedMonth),
      'text/csv;charset=utf-8'
    );
  }

  function exportBackup() {
    downloadFile(backupFilename(), buildBackupJson({ transactions, budgets, goals }), 'application/json');
    showFeedback('success', 'Backup exportado. Guarde o arquivo em um lugar seguro.');
  }

  async function handleFileSelected(file) {
    if (!file) return;

    if (file.size > MAX_BACKUP_BYTES) {
      showFeedback('error', 'O arquivo é grande demais para ser um backup do FinanSee (limite de 5 MB).');
      return;
    }

    let text;
    try {
      text = await file.text();
    } catch {
      if (!signal.aborted) showFeedback('error', 'Não foi possível ler o arquivo selecionado.');
      return;
    }
    if (signal.aborted) return; // o usuário saiu da tela durante a leitura

    let data;
    try {
      data = JSON.parse(text);
    } catch {
      showFeedback('error', 'O arquivo não é um JSON válido. Seus dados não foram alterados.');
      return;
    }

    // Valida antes de pedir confirmação: nada é gravado ainda
    const result = validateStateData(data);
    if (!result.ok) {
      showFeedback('error', `Backup inválido: ${result.error} Seus dados não foram alterados.`);
      return;
    }

    pendingImport = { data, fileName: file.name, counts: result.counts };
    openModal(importConfirmHTML(file.name, result.counts));
  }

  function confirmImport() {
    if (!pendingImport) return;
    const { data } = pendingImport;
    closeModal();

    const result = importState(data); // valida de novo e só então grava
    if (result.ok) {
      const { transactions: t, budgets: b, goals: g } = result.counts;
      showFeedback(
        'success',
        `Backup importado com sucesso: ${t} ${t === 1 ? 'transação' : 'transações'}, ` +
          `${b} ${b === 1 ? 'orçamento' : 'orçamentos'} e ${g} ${g === 1 ? 'meta' : 'metas'}.`
      );
    } else {
      showFeedback('error', `${result.error} Seus dados não foram alterados.`);
    }
  }

  function confirmReset() {
    closeModal();
    resetToSeed();
    showFeedback('success', 'Dados de exemplo restaurados.');
  }

  /* ---------- Handlers (delegação no root) ---------- */

  function handleClick(event) {
    const { target } = event;

    if (target === dialog) {
      if (pressedOnBackdrop) closeModal();
      return;
    }

    const button = target.closest('[data-action]');
    if (!button || button.disabled) return;

    switch (button.dataset.action) {
      case 'export-csv':
        exportCsv();
        break;
      case 'print':
        window.print();
        break;
      case 'export-backup':
        exportBackup();
        break;
      case 'reset-seed':
        openModal(resetConfirmHTML());
        break;
      case 'confirm-reset':
        confirmReset();
        break;
      case 'confirm-import':
        confirmImport();
        break;
      case 'close-modal':
        closeModal();
        break;
    }
  }

  function handleChange(event) {
    const { target } = event;
    if (target.id === 'rep-month') {
      selectedMonth = target.value;
      renderReport();
    } else if (target.id === 'backup-file') {
      const [file] = target.files;
      target.value = ''; // permite escolher o mesmo arquivo de novo depois
      handleFileSelected(file);
    }
  }

  function handlePointerDown(event) {
    pressedOnBackdrop = event.target === dialog;
  }

  // "close" não faz bubble: capturamos no root (ESC, Cancelar, clique fora, dialog.close())
  function handleDialogClose(event) {
    if (event.target !== dialog) return;
    panel.innerHTML = '';
    pendingImport = null;
  }

  root.addEventListener('click', handleClick, { signal });
  root.addEventListener('change', handleChange, { signal });
  root.addEventListener('pointerdown', handlePointerDown, { signal });
  root.addEventListener('close', handleDialogClose, { capture: true, signal });

  // Nome padrão do PDF vem do título da página (também vale para Ctrl+P).
  // Estes listeners ficam em `window`, então também dependem do AbortController.
  window.addEventListener(
    'beforeprint',
    () => {
      if (titleBeforePrint === null) titleBeforePrint = document.title;
      document.title = `finansee-relatorio-${selectedMonth}`;
    },
    { signal }
  );
  window.addEventListener(
    'afterprint',
    () => {
      if (titleBeforePrint !== null) {
        document.title = titleBeforePrint;
        titleBeforePrint = null;
      }
    },
    { signal }
  );

  /* ---------- Store ---------- */

  const unsubscribe = subscribe((state) => {
    transactions = state.transactions;
    budgets = state.budgets;
    goals = state.goals;
    renderMonthSelect();
    renderReport();
  });

  renderMonthSelect();
  renderReport();

  /* ---------- Cleanup ---------- */

  return function cleanup() {
    unsubscribe();
    abort.abort();
    if (titleBeforePrint !== null) document.title = titleBeforePrint;
    if (dialog.open) dialog.close();
    // Ao sair da tela, nenhum arquivo pendente continua referenciado
    pendingImport = null;
    fileInput.value = '';
  };
}
