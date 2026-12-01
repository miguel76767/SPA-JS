import {
  getState,
  subscribe,
  addTransaction,
  updateTransaction,
  deleteTransaction,
  CATEGORIES,
} from '../store.js';
import { formatCurrency, formatDate, toISODate, toMonthKey } from '../utils/formatters.js';
import { escapeHtml, signedCurrency } from '../utils/ui.js';

const DEFAULT_FILTERS = { search: '', type: 'all', month: 'all', category: 'all' };
const FIELD_ORDER = ['description', 'amount', 'category', 'date'];
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const ICONS = {
  edit: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>',
  trash:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/></svg>',
  empty:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3z"/><path d="M9 8h6M9 12h6"/></svg>',
};

/* ============================================================
   Helpers puros
   ============================================================ */

/** Minúsculas e sem acentos, para busca tolerante ("cafe" encontra "Café"). */
function normalizeText(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

/** Arredonda para centavos e evita "-0". */
function roundCents(n) {
  return Math.round(n * 100) / 100 || 0;
}

/** 'YYYY-MM' -> 'MM/AAAA' */
function formatMonthKey(key) {
  const [year, month] = key.split('-');
  return `${month}/${year}`;
}

function sumByType(list, type) {
  return roundCents(
    list.reduce((total, t) => (t.type === type ? total + (Number(t.amount) || 0) : total), 0)
  );
}

function sortRecentFirst(list) {
  return list
    .map((tx, index) => ({ tx, index }))
    .sort(
      (a, b) =>
        String(b.tx.date ?? '').localeCompare(String(a.tx.date ?? '')) || b.index - a.index
    )
    .map(({ tx }) => tx);
}

function applyFilters(list, filters) {
  const term = normalizeText(filters.search.trim());
  return list.filter(
    (t) =>
      (filters.type === 'all' || t.type === filters.type) &&
      (filters.month === 'all' || toMonthKey(t.date) === filters.month) &&
      (filters.category === 'all' || t.category === filters.category) &&
      (!term || normalizeText(t.description).includes(term))
  );
}

function getMonthKeys(list) {
  const keys = new Set(list.map((t) => toMonthKey(t.date)).filter((key) => /^\d{4}-\d{2}$/.test(key)));
  return [...keys].sort().reverse();
}

/** Categorias padrão + as que já existem nas transações, filtradas pelo tipo. */
function getCategoryOptions(list, type) {
  const types = type === 'all' ? ['income', 'expense'] : [type];
  const names = new Set();
  types.forEach((tp) => CATEGORIES[tp].forEach((name) => names.add(name)));
  list.forEach((t) => {
    if (types.includes(t.type) && t.category) names.add(t.category);
  });
  return [...names].sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

/* ============================================================
   Templates
   ============================================================ */

function shellHTML() {
  return `
    <header class="page-header page-header--actions">
      <div>
        <h1 class="page-header__title">Transações</h1>
        <p class="page-header__subtitle">Receitas e despesas do período</p>
      </div>
      <button type="button" class="btn" data-action="new">+ Nova Transação</button>
    </header>

    <section id="tx-summary" class="summary-strip" aria-label="Resumo do filtro atual"></section>

    <form id="tx-filters" class="filters" role="search" aria-label="Filtros de transações" autocomplete="off">
      <div class="field filters__search">
        <label class="field__label" for="f-search">Buscar na descrição</label>
        <input class="input" id="f-search" data-filter="search" type="search" placeholder="Ex.: aluguel, mercado…" />
      </div>
      <div class="field">
        <label class="field__label" for="f-type">Tipo</label>
        <select class="input" id="f-type" data-filter="type">
          <option value="all">Todos</option>
          <option value="income">Receitas</option>
          <option value="expense">Despesas</option>
        </select>
      </div>
      <div class="field">
        <label class="field__label" for="f-month">Mês</label>
        <select class="input" id="f-month" data-filter="month"></select>
      </div>
      <div class="field">
        <label class="field__label" for="f-category">Categoria</label>
        <select class="input" id="f-category" data-filter="category"></select>
      </div>
      <button type="button" class="btn btn--secondary filters__clear" data-action="clear-filters">Limpar filtros</button>
    </form>

    <section id="tx-list" aria-label="Lista de transações"></section>

    <dialog id="tx-modal" class="modal" aria-labelledby="tx-modal-title">
      <div id="tx-modal-panel" class="modal__panel"></div>
    </dialog>
  `;
}

function filterOptionsHTML(allLabel, options, selected) {
  const items = options.map(
    ({ value, label }) =>
      `<option value="${escapeHtml(value)}"${value === selected ? ' selected' : ''}>${escapeHtml(label)}</option>`
  );
  return `<option value="all">${allLabel}</option>${items.join('')}`;
}

function summaryHTML(rows) {
  const income = sumByType(rows, 'income');
  const expense = sumByType(rows, 'expense');
  const balance = roundCents(income - expense);
  const balanceTone =
    balance > 0 ? ' summary-item__value--income' : balance < 0 ? ' summary-item__value--expense' : '';

  return `
    <article class="summary-item">
      <p class="summary-item__label">Total de Receitas</p>
      <p class="summary-item__value summary-item__value--income">${formatCurrency(income)}</p>
    </article>
    <article class="summary-item">
      <p class="summary-item__label">Total de Despesas</p>
      <p class="summary-item__value summary-item__value--expense">${formatCurrency(expense)}</p>
    </article>
    <article class="summary-item summary-item--balance">
      <p class="summary-item__label">Saldo do Filtro</p>
      <p class="summary-item__value${balanceTone}">${formatCurrency(balance)}</p>
    </article>
  `;
}

function rowHTML(tx) {
  const kind = tx.type === 'income' ? 'income' : 'expense';
  const description = escapeHtml(tx.description);
  const id = escapeHtml(tx.id);

  return `
    <tr class="tx-row" role="row">
      <td class="tx-cell tx-cell--date" role="cell">${formatDate(tx.date)}</td>
      <td class="tx-cell tx-cell--desc" role="cell">${description}</td>
      <td class="tx-cell tx-cell--category" role="cell">
        <span class="badge badge--${kind}">${escapeHtml(tx.category)}</span>
      </td>
      <td class="tx-cell tx-cell--amount tx-amount tx-amount--${kind}" role="cell">${signedCurrency(tx)}</td>
      <td class="tx-cell tx-cell--actions" role="cell">
        <div class="tx-actions">
          <button type="button" class="icon-btn" data-action="edit" data-id="${id}"
                  aria-label="Editar transação: ${description}" title="Editar">${ICONS.edit}</button>
          <button type="button" class="icon-btn icon-btn--danger" data-action="delete" data-id="${id}"
                  aria-label="Excluir transação: ${description}" title="Excluir">${ICONS.trash}</button>
        </div>
      </td>
    </tr>
  `;
}

function listHTML(rows, totalCount) {
  return `
    <p class="results-info">Exibindo ${rows.length} de ${totalCount} ${totalCount === 1 ? 'transação' : 'transações'}</p>
    <div class="table-card">
      <table class="tx-table" role="table" aria-label="Transações">
        <thead role="rowgroup">
          <tr role="row">
            <th role="columnheader" scope="col">Data</th>
            <th role="columnheader" scope="col">Descrição</th>
            <th role="columnheader" scope="col">Categoria</th>
            <th role="columnheader" scope="col" class="tx-th--amount">Valor</th>
            <th role="columnheader" scope="col"><span class="visually-hidden">Ações</span></th>
          </tr>
        </thead>
        <tbody role="rowgroup">${rows.map((tx) => rowHTML(tx)).join('')}</tbody>
      </table>
    </div>
  `;
}

function emptyHTML(hasTransactions) {
  if (hasTransactions) {
    return `
      <div class="empty-state">
        <span class="empty-state__icon">${ICONS.empty}</span>
        <h2 class="empty-state__title">Nenhuma transação encontrada</h2>
        <p class="empty-state__text">Nenhum lançamento corresponde aos filtros atuais. Ajuste a busca ou limpe os filtros.</p>
        <button type="button" class="btn btn--secondary" data-action="clear-filters">Limpar filtros</button>
      </div>
    `;
  }
  return `
    <div class="empty-state">
      <span class="empty-state__icon">${ICONS.empty}</span>
      <h2 class="empty-state__title">Nenhuma transação ainda</h2>
      <p class="empty-state__text">Registre sua primeira receita ou despesa para começar a acompanhar suas finanças.</p>
      <button type="button" class="btn" data-action="new">+ Nova Transação</button>
    </div>
  `;
}

/**
 * `selected` marca a opção atual; `extra` inclui uma categoria personalizada
 * (que não está nas padrão) ao editar, para ela não se perder.
 */
function categoryOptionsHTML(type, selected = '', extra = '') {
  const list = [...CATEGORIES[type]];
  if (extra && !list.includes(extra)) list.push(extra);
  const hasSelection = list.includes(selected);
  const placeholder = `<option value="" disabled${hasSelection ? '' : ' selected'}>Selecione uma categoria</option>`;
  const items = list.map(
    (name) => `<option value="${escapeHtml(name)}"${name === selected ? ' selected' : ''}>${escapeHtml(name)}</option>`
  );
  return placeholder + items.join('');
}

function formHTML(tx) {
  const isEdit = Boolean(tx);
  const type = tx?.type === 'income' ? 'income' : 'expense';
  const category = tx?.category ?? '';
  const date = tx && ISO_DATE.test(String(tx.date)) ? tx.date : toISODate(new Date());

  return `
    <form id="tx-form" class="modal__form" novalidate>
      <h2 class="modal__title" id="tx-modal-title">${isEdit ? 'Editar transação' : 'Nova transação'}</h2>

      <fieldset class="field">
        <legend class="field__label">Tipo</legend>
        <div class="segmented">
          <label class="segmented__option segmented__option--income">
            <input type="radio" name="type" value="income"${type === 'income' ? ' checked' : ''} />
            <span>Receita</span>
          </label>
          <label class="segmented__option segmented__option--expense">
            <input type="radio" name="type" value="expense"${type === 'expense' ? ' checked' : ''} />
            <span>Despesa</span>
          </label>
        </div>
      </fieldset>

      <div class="field">
        <label class="field__label" for="tx-description">Descrição</label>
        <input class="input" id="tx-description" name="description" type="text" maxlength="80"
               autocomplete="off" autofocus value="${escapeHtml(tx?.description ?? '')}"
               aria-describedby="tx-description-error" />
        <p class="field__error" id="tx-description-error" data-error-for="description" hidden></p>
      </div>

      <div class="form-row">
        <div class="field">
          <label class="field__label" for="tx-amount">Valor (R$)</label>
          <input class="input" id="tx-amount" name="amount" type="number" step="0.01" min="0"
                 inputmode="decimal" placeholder="0,00" value="${tx ? escapeHtml(tx.amount) : ''}"
                 aria-describedby="tx-amount-error" />
          <p class="field__error" id="tx-amount-error" data-error-for="amount" hidden></p>
        </div>
        <div class="field">
          <label class="field__label" for="tx-date">Data</label>
          <input class="input" id="tx-date" name="date" type="date" value="${escapeHtml(date)}"
                 aria-describedby="tx-date-error" />
          <p class="field__error" id="tx-date-error" data-error-for="date" hidden></p>
        </div>
      </div>

      <div class="field">
        <label class="field__label" for="tx-category">Categoria</label>
        <select class="input" id="tx-category" name="category" aria-describedby="tx-category-error">
          ${categoryOptionsHTML(type, category, category)}
        </select>
        <p class="field__error" id="tx-category-error" data-error-for="category" hidden></p>
      </div>

      <div class="modal__actions">
        <button type="button" class="btn btn--secondary" data-action="close-modal">Cancelar</button>
        <button type="submit" class="btn">${isEdit ? 'Salvar alterações' : 'Adicionar'}</button>
      </div>
    </form>
  `;
}

function confirmHTML(tx) {
  return `
    <div class="modal__form">
      <h2 class="modal__title" id="tx-modal-title">Excluir transação?</h2>
      <p class="modal__text">
        Você vai excluir <strong>${escapeHtml(tx.description)}</strong>
        (${signedCurrency(tx)} em ${formatDate(tx.date)}). Esta ação não pode ser desfeita.
      </p>
      <div class="modal__actions">
        <button type="button" class="btn btn--secondary" data-action="close-modal" autofocus>Cancelar</button>
        <button type="button" class="btn btn--danger" data-action="confirm-delete" data-id="${escapeHtml(tx.id)}">Excluir</button>
      </div>
    </div>
  `;
}

/* ============================================================
   Validação do formulário
   ============================================================ */

function readForm(form) {
  const data = new FormData(form);
  const amountRaw = String(data.get('amount') ?? '').trim();
  const amount = amountRaw === '' ? NaN : Number(amountRaw);

  return {
    type: data.get('type') === 'income' ? 'income' : 'expense',
    description: String(data.get('description') ?? '').trim(),
    amount: Number.isFinite(amount) ? Math.round(amount * 100) / 100 : NaN,
    category: String(data.get('category') ?? ''),
    date: String(data.get('date') ?? ''),
  };
}

function validate(values) {
  const errors = {};
  if (!values.description) errors.description = 'Informe uma descrição.';
  if (!(values.amount > 0)) errors.amount = 'Informe um valor maior que zero.';
  if (!values.category) errors.category = 'Selecione uma categoria.';
  if (!ISO_DATE.test(values.date) || Number.isNaN(Date.parse(values.date))) {
    errors.date = 'Informe uma data válida.';
  }
  return errors;
}

/* ============================================================
   View
   ============================================================ */

/**
 * Monta a tela de Transações dentro de `container`.
 * Retorna a função de cleanup, chamada pelo router ao sair da rota.
 *
 * Todos os listeners ficam presos a um AbortController e usam delegação de
 * eventos no elemento raiz da view: nada é registrado em document/window e
 * trocar de rota não deixa nenhum listener para trás.
 */
export function mount(container) {
  const abort = new AbortController();
  const { signal } = abort;

  let transactions = getState().transactions;
  let filters = { ...DEFAULT_FILTERS };
  let editingId = null;
  let pressedOnBackdrop = false;

  const root = document.createElement('div');
  root.className = 'tx-view';
  root.innerHTML = shellHTML();
  container.replaceChildren(root);

  const $ = (selector) => root.querySelector(selector);
  const newButton = $('[data-action="new"]');
  const searchInput = $('[data-filter="search"]');
  const typeSelect = $('[data-filter="type"]');
  const monthSelect = $('[data-filter="month"]');
  const categorySelect = $('[data-filter="category"]');
  const summaryEl = $('#tx-summary');
  const listEl = $('#tx-list');
  const dialog = $('#tx-modal');
  const panel = $('#tx-modal-panel');

  /* ---------- Renderização ---------- */

  /** Sincroniza controles do filtro com o estado (e descarta filtros que não existem mais). */
  function syncFilterControls() {
    const months = getMonthKeys(transactions);
    if (filters.month !== 'all' && !months.includes(filters.month)) filters.month = 'all';

    const categories = getCategoryOptions(transactions, filters.type);
    if (filters.category !== 'all' && !categories.includes(filters.category)) filters.category = 'all';

    if (searchInput.value !== filters.search) searchInput.value = filters.search;
    typeSelect.value = filters.type;
    monthSelect.innerHTML = filterOptionsHTML(
      'Todos os meses',
      months.map((key) => ({ value: key, label: formatMonthKey(key) })),
      filters.month
    );
    categorySelect.innerHTML = filterOptionsHTML(
      'Todas as categorias',
      categories.map((name) => ({ value: name, label: name })),
      filters.category
    );
  }

  /** Atualiza só resumo + lista (a barra de filtros não é recriada, então o foco da busca é mantido). */
  function renderResults() {
    const rows = sortRecentFirst(applyFilters(transactions, filters));
    summaryEl.innerHTML = summaryHTML(rows);
    listEl.innerHTML = rows.length
      ? listHTML(rows, transactions.length)
      : emptyHTML(transactions.length > 0);
  }

  function resetFilters() {
    filters = { ...DEFAULT_FILTERS };
    syncFilterControls();
    renderResults();
  }

  /* ---------- Modal ---------- */

  function openForm(id = null) {
    const tx = id ? transactions.find((t) => t.id === id) : null;
    if (id && !tx) return;
    editingId = tx ? tx.id : null;
    panel.innerHTML = formHTML(tx);
    if (!dialog.open) dialog.showModal();
  }

  function openConfirm(id) {
    const tx = transactions.find((t) => t.id === id);
    if (!tx) return;
    panel.innerHTML = confirmHTML(tx);
    if (!dialog.open) dialog.showModal();
  }

  function closeModal() {
    if (dialog.open) dialog.close();
  }

  function setFieldError(name, message = '') {
    const errorEl = panel.querySelector(`[data-error-for="${name}"]`);
    const control = panel.querySelector(`#tx-form [name="${name}"]`);
    if (!errorEl || !control) return;
    errorEl.textContent = message;
    errorEl.hidden = !message;
    if (message) {
      control.setAttribute('aria-invalid', 'true');
    } else {
      control.removeAttribute('aria-invalid');
    }
  }

  function saveTransaction(form) {
    const values = readForm(form);
    const errors = validate(values);

    FIELD_ORDER.forEach((name) => setFieldError(name, errors[name]));
    const firstInvalid = FIELD_ORDER.find((name) => errors[name]);
    if (firstInvalid) {
      form.elements[firstInvalid].focus();
      return;
    }

    if (editingId) {
      updateTransaction(editingId, values);
    } else {
      addTransaction(values);
    }
    closeModal();
  }

  /* ---------- Handlers (delegação no root) ---------- */

  function handleInput(event) {
    const { target } = event;
    if (target.dataset.filter === 'search') {
      filters.search = target.value;
      renderResults();
      return;
    }
    if (target.closest('#tx-form')) setFieldError(target.name);
  }

  function handleChange(event) {
    const { target } = event;
    const filterKey = target.dataset.filter;

    if (filterKey && filterKey !== 'search') {
      filters[filterKey] = target.value;
      syncFilterControls();
      renderResults();
      return;
    }

    // Trocar Receita/Despesa no modal atualiza as categorias disponíveis
    if (target.name === 'type' && target.closest('#tx-form')) {
      const select = panel.querySelector('#tx-category');
      select.innerHTML = categoryOptionsHTML(target.value, select.value);
      setFieldError('category');
    }
  }

  function handleSubmit(event) {
    event.preventDefault(); // nenhum form da view deve recarregar a página
    if (event.target.id === 'tx-form') saveTransaction(event.target);
  }

  function handlePointerDown(event) {
    pressedOnBackdrop = event.target === dialog;
  }

  function handleClick(event) {
    const { target } = event;

    // Clique fora do modal (no backdrop). Exige que o clique também tenha
    // começado ali, para não fechar ao soltar o mouse depois de selecionar texto.
    if (target === dialog) {
      if (pressedOnBackdrop) closeModal();
      return;
    }

    const button = target.closest('[data-action]');
    if (!button) return;
    const { action, id } = button.dataset;

    switch (action) {
      case 'new':
        openForm();
        break;
      case 'edit':
        openForm(id);
        break;
      case 'delete':
        openConfirm(id);
        break;
      case 'confirm-delete':
        deleteTransaction(id);
        closeModal();
        break;
      case 'close-modal':
        closeModal();
        break;
      case 'clear-filters':
        resetFilters();
        break;
    }
  }

  // "close" não faz bubble, então escutamos na fase de captura.
  // Dispara para ESC, Cancelar, clique fora ou dialog.close().
  function handleDialogClose(event) {
    if (event.target !== dialog) return;
    panel.innerHTML = '';
    editingId = null;
    // Se o botão que abriu o modal saiu do DOM (ex.: item excluído), devolve o foco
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
    syncFilterControls();
    renderResults();
  });

  syncFilterControls();
  renderResults();

  /* ---------- Cleanup ---------- */

  return function cleanup() {
    unsubscribe();
    abort.abort(); // remove todos os listeners de uma vez
    if (dialog.open) dialog.close();
  };
}
