import { getState, subscribe, updateBudget, deleteBudget, EXPENSE_CATEGORIES } from '../store.js';
import {
  getAvailableMonths,
  getBudgetsProgress,
  getBudgetsTotals,
  getExpenseCategories,
  getMonthName,
} from '../analytics.js';
import { formatCurrency, toISODate } from '../utils/formatters.js';
import { escapeHtml, formatPercent } from '../utils/ui.js';

const FIELD_ORDER = ['category', 'limit'];

const STATUS_LABELS = {
  ok: 'Dentro do limite',
  warning: 'Atenção',
  exceeded: 'Limite excedido',
};

const ICONS = {
  edit: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>',
  trash:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/></svg>',
  alert:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l10 18H2L12 3z"/><path d="M12 10v5M12 18h.01"/></svg>',
  empty:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a9 9 0 1 0 9 9h-9V3z"/><path d="M15 3.5A9 9 0 0 1 20.5 9H15V3.5z"/></svg>',
};

/* ============================================================
   Templates
   ============================================================ */

function shellHTML() {
  return `
    <header class="page-header page-header--actions">
      <div>
        <h1 class="page-header__title">Orçamentos</h1>
        <p class="page-header__subtitle">Limites mensais por categoria</p>
      </div>
      <div class="page-header__controls">
        <div class="field month-picker">
          <label class="field__label" for="bud-month">Mês</label>
          <select class="input" id="bud-month"></select>
        </div>
        <button type="button" class="btn" data-action="new">+ Definir Orçamento</button>
      </div>
    </header>

    <section id="bud-summary" class="summary-strip" aria-label="Resumo dos orçamentos"></section>
    <section id="bud-list" aria-label="Orçamentos por categoria"></section>

    <dialog id="bud-modal" class="modal" aria-labelledby="bud-modal-title">
      <div id="bud-modal-panel" class="modal__panel"></div>
    </dialog>
  `;
}

function monthOptionsHTML(monthsDescending, selected) {
  return monthsDescending
    .map(
      (month) =>
        `<option value="${month}"${month === selected ? ' selected' : ''}>${escapeHtml(getMonthName(month))}</option>`
    )
    .join('');
}

function summaryHTML(totals) {
  const exceeded = totals.remaining < 0;
  const tone = exceeded ? 'expense' : totals.remaining > 0 ? 'income' : '';

  return `
    <article class="summary-item">
      <p class="summary-item__label">Total Orçado</p>
      <p class="summary-item__value">${formatCurrency(totals.limit)}</p>
    </article>
    <article class="summary-item">
      <p class="summary-item__label">Total Gasto</p>
      <p class="summary-item__value">${formatCurrency(totals.spent)}</p>
    </article>
    <article class="summary-item summary-item--balance">
      <p class="summary-item__label">${exceeded ? 'Excedido' : 'Saldo Disponível'}</p>
      <p class="summary-item__value${tone ? ` summary-item__value--${tone}` : ''}">${formatCurrency(Math.abs(totals.remaining))}</p>
    </article>
  `;
}

function cardHTML(item) {
  const { category, limit, spent, remaining, percentage, status } = item;
  const name = escapeHtml(category);
  const barWidth = Math.min(100, percentage);

  const note =
    status === 'exceeded'
      ? `<p class="budget-card__note budget-card__note--exceeded">${ICONS.alert}Excedeu em ${formatCurrency(Math.abs(remaining))}</p>`
      : `<p class="budget-card__note">Restam ${formatCurrency(remaining)}</p>`;

  return `
    <article class="budget-card budget-card--${status}">
      <header class="budget-card__header">
        <h3 class="budget-card__title">${name}</h3>
        <div class="tx-actions">
          <button type="button" class="icon-btn" data-action="edit" data-category="${name}"
                  aria-label="Editar orçamento de ${name}" title="Editar limite">${ICONS.edit}</button>
          <button type="button" class="icon-btn icon-btn--danger" data-action="delete" data-category="${name}"
                  aria-label="Excluir orçamento de ${name}" title="Excluir orçamento">${ICONS.trash}</button>
        </div>
      </header>

      <div class="budget-card__amounts">
        <p><strong>${formatCurrency(spent)}</strong> <span>de ${formatCurrency(limit)}</span></p>
        <span class="status-badge status-badge--${status}">${STATUS_LABELS[status]}</span>
      </div>

      <div class="progress progress--${status}" role="progressbar" aria-valuemin="0" aria-valuemax="100"
           aria-valuenow="${Math.round(barWidth)}" aria-label="Uso do orçamento de ${name}">
        <div class="progress__bar" style="width: ${barWidth.toFixed(1)}%"></div>
      </div>

      <div class="budget-card__footer">
        <p class="budget-card__percent">${formatPercent(percentage)} usado</p>
        ${note}
      </div>
    </article>
  `;
}

function emptyHTML() {
  return `
    <div class="empty-state">
      <span class="empty-state__icon">${ICONS.empty}</span>
      <h2 class="empty-state__title">Nenhum orçamento definido</h2>
      <p class="empty-state__text">Defina um limite mensal para uma categoria de despesa e acompanhe quanto já foi gasto.</p>
      <button type="button" class="btn" data-action="new">+ Definir Orçamento</button>
    </div>
  `;
}

function formHTML({ editingCategory, limit, available }) {
  const isEdit = editingCategory !== null;

  if (!isEdit && available.length === 0) {
    return `
      <div class="modal__form">
        <h2 class="modal__title" id="bud-modal-title">Definir orçamento</h2>
        <p class="modal__text">Todas as categorias de despesa já possuem orçamento. Edite um existente para ajustar o limite.</p>
        <div class="modal__actions">
          <button type="button" class="btn" data-action="close-modal" autofocus>Entendi</button>
        </div>
      </div>
    `;
  }

  const options = isEdit
    ? `<option value="${escapeHtml(editingCategory)}" selected>${escapeHtml(editingCategory)}</option>`
    : `<option value="" disabled selected>Selecione uma categoria</option>${available
        .map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`)
        .join('')}`;

  return `
    <form id="bud-form" class="modal__form" novalidate>
      <h2 class="modal__title" id="bud-modal-title">${isEdit ? 'Editar orçamento' : 'Definir orçamento'}</h2>

      <div class="field">
        <label class="field__label" for="bud-category">Categoria de despesa</label>
        <select class="input" id="bud-category" name="category"${isEdit ? ' disabled' : ''}
                aria-describedby="bud-category-error">${options}</select>
        <p class="field__error" id="bud-category-error" data-error-for="category" hidden></p>
      </div>

      <div class="field">
        <label class="field__label" for="bud-limit">Limite mensal (R$)</label>
        <input class="input" id="bud-limit" name="limit" type="number" step="0.01" min="0"
               inputmode="decimal" placeholder="0,00" autofocus value="${isEdit ? escapeHtml(limit) : ''}"
               aria-describedby="bud-limit-error" />
        <p class="field__error" id="bud-limit-error" data-error-for="limit" hidden></p>
      </div>

      <div class="modal__actions">
        <button type="button" class="btn btn--secondary" data-action="close-modal">Cancelar</button>
        <button type="submit" class="btn">${isEdit ? 'Salvar alterações' : 'Definir orçamento'}</button>
      </div>
    </form>
  `;
}

function confirmHTML(category) {
  return `
    <div class="modal__form">
      <h2 class="modal__title" id="bud-modal-title">Excluir orçamento?</h2>
      <p class="modal__text">
        O limite mensal de <strong>${escapeHtml(category)}</strong> será removido.
        Suas transações não são afetadas.
      </p>
      <div class="modal__actions">
        <button type="button" class="btn btn--secondary" data-action="close-modal" autofocus>Cancelar</button>
        <button type="button" class="btn btn--danger" data-action="confirm-delete" data-category="${escapeHtml(category)}">Excluir</button>
      </div>
    </div>
  `;
}

function currentMonthKey() {
  return toISODate(new Date()).slice(0, 7);
}

/* ============================================================
   View
   ============================================================ */

/**
 * Monta a tela de Orçamentos. Mesmo padrão da tela de Transações:
 * delegação de eventos no root + AbortController + unsubscribe no cleanup.
 */
export function mount(container) {
  const abort = new AbortController();
  const { signal } = abort;

  let { transactions, budgets } = getState();
  let selectedMonth = null;
  let editingCategory = null;
  let pressedOnBackdrop = false;

  const root = document.createElement('div');
  root.className = 'budgets-view';
  root.innerHTML = shellHTML();
  container.replaceChildren(root);

  const $ = (selector) => root.querySelector(selector);
  const newButton = $('[data-action="new"]');
  const monthSelect = $('#bud-month');
  const summaryEl = $('#bud-summary');
  const listEl = $('#bud-list');
  const dialog = $('#bud-modal');
  const panel = $('#bud-modal-panel');

  /* ---------- Renderização ---------- */

  function renderMonthSelect() {
    // Mais recente primeiro; sem transações, usa o mês atual para a tela não ficar sem seletor
    const months = getAvailableMonths(transactions).reverse();
    const options = months.length ? months : [currentMonthKey()];
    if (!selectedMonth || !options.includes(selectedMonth)) selectedMonth = options[0];
    monthSelect.innerHTML = monthOptionsHTML(options, selectedMonth);
  }

  function renderResults() {
    const progress = getBudgetsProgress(transactions, budgets, selectedMonth).sort(
      (a, b) => b.percentage - a.percentage || a.category.localeCompare(b.category, 'pt-BR')
    );

    summaryEl.innerHTML = summaryHTML(getBudgetsTotals(progress));
    listEl.innerHTML = progress.length
      ? `<div class="budget-grid">${progress.map((item) => cardHTML(item)).join('')}</div>`
      : emptyHTML();
  }

  /* ---------- Modal ---------- */

  function openForm(category = null) {
    let limit = '';
    if (category !== null) {
      const budget = budgets.find((b) => b.category === category);
      if (!budget) return;
      limit = budget.monthlyLimit;
    }

    editingCategory = category;
    const taken = new Set(budgets.map((b) => b.category));
    const available = getExpenseCategories(transactions, EXPENSE_CATEGORIES).filter((name) => !taken.has(name));

    panel.innerHTML = formHTML({ editingCategory, limit, available });
    if (!dialog.open) dialog.showModal();
  }

  function openConfirm(category) {
    if (!budgets.some((b) => b.category === category)) return;
    panel.innerHTML = confirmHTML(category);
    if (!dialog.open) dialog.showModal();
  }

  function closeModal() {
    if (dialog.open) dialog.close();
  }

  function setFieldError(name, message = '') {
    const errorEl = panel.querySelector(`[data-error-for="${name}"]`);
    const control = panel.querySelector(`#bud-form [name="${name}"]`);
    if (!errorEl || !control) return;
    errorEl.textContent = message;
    errorEl.hidden = !message;
    if (message) {
      control.setAttribute('aria-invalid', 'true');
    } else {
      control.removeAttribute('aria-invalid');
    }
  }

  function saveBudget(form) {
    const data = new FormData(form);
    // Em edição o <select> fica desabilitado (não entra no FormData): a categoria vem do estado
    const category = editingCategory ?? String(data.get('category') ?? '');
    const raw = String(data.get('limit') ?? '').trim();
    const parsed = raw === '' ? NaN : Number(raw);
    const limit = Number.isFinite(parsed) ? Math.round(parsed * 100) / 100 : NaN;

    const errors = {};
    if (!category) errors.category = 'Selecione uma categoria.';
    if (!(limit > 0)) errors.limit = 'Informe um limite maior que zero.';

    FIELD_ORDER.forEach((name) => setFieldError(name, errors[name]));
    const firstInvalid = FIELD_ORDER.find((name) => errors[name]);
    if (firstInvalid) {
      form.elements[firstInvalid].focus();
      return;
    }

    updateBudget(category, limit); // cria se não existir, atualiza se já existir
    closeModal();
  }

  /* ---------- Handlers (delegação no root) ---------- */

  function handleChange(event) {
    if (event.target.id === 'bud-month') {
      selectedMonth = event.target.value;
      renderResults();
    }
  }

  function handleInput(event) {
    if (event.target.closest('#bud-form')) setFieldError(event.target.name);
  }

  function handleSubmit(event) {
    event.preventDefault();
    if (event.target.id === 'bud-form') saveBudget(event.target);
  }

  function handlePointerDown(event) {
    pressedOnBackdrop = event.target === dialog;
  }

  function handleClick(event) {
    const { target } = event;

    if (target === dialog) {
      if (pressedOnBackdrop) closeModal();
      return;
    }

    const button = target.closest('[data-action]');
    if (!button) return;
    const { action, category } = button.dataset;

    switch (action) {
      case 'new':
        openForm();
        break;
      case 'edit':
        openForm(category);
        break;
      case 'delete':
        openConfirm(category);
        break;
      case 'confirm-delete':
        deleteBudget(category);
        closeModal();
        break;
      case 'close-modal':
        closeModal();
        break;
    }
  }

  function handleDialogClose(event) {
    if (event.target !== dialog) return;
    panel.innerHTML = '';
    editingCategory = null;
    if (!document.activeElement || document.activeElement === document.body) newButton.focus();
  }

  root.addEventListener('click', handleClick, { signal });
  root.addEventListener('input', handleInput, { signal });
  root.addEventListener('change', handleChange, { signal });
  root.addEventListener('submit', handleSubmit, { signal });
  root.addEventListener('pointerdown', handlePointerDown, { signal });
  root.addEventListener('close', handleDialogClose, { capture: true, signal });

  /* ---------- Store ---------- */

  const unsubscribe = subscribe((state) => {
    transactions = state.transactions;
    budgets = state.budgets;
    renderMonthSelect();
    renderResults();
  });

  renderMonthSelect();
  renderResults();

  /* ---------- Cleanup ---------- */

  return function cleanup() {
    unsubscribe();
    abort.abort();
    if (dialog.open) dialog.close();
  };
}
