import {
  getState,
  subscribe,
  addGoal,
  updateGoal,
  deleteGoal,
  contributeToGoal,
} from '../store.js';
import { getGoalProjection, getGoalsOverview } from '../analytics.js';
import { formatCurrency, formatDate, toISODate } from '../utils/formatters.js';
import { escapeHtml, formatPercent } from '../utils/ui.js';

const GOAL_FIELDS = ['title', 'target', 'current', 'deadline'];
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const ICONS = {
  spark:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z"/></svg>',
  empty:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/></svg>',
};

/* ============================================================
   Helpers
   ============================================================ */

/** '' -> NaN; '12.345' -> 12.35 (centavos). */
function parseMoney(raw) {
  const text = String(raw ?? '').trim();
  if (text === '') return NaN;
  const n = Number(text);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
}

function pluralMonths(n) {
  return `${n} ${n === 1 ? 'mês' : 'meses'}`;
}

/** Metas ativas primeiro (prazo mais próximo no topo); concluídas por último. */
function sortGoals(goals, projections) {
  return [...goals].sort(
    (a, b) =>
      Number(projections.get(a.id).isCompleted) - Number(projections.get(b.id).isCompleted) ||
      String(a.deadline).localeCompare(String(b.deadline)) ||
      String(a.title).localeCompare(String(b.title), 'pt-BR')
  );
}

/* ============================================================
   Templates
   ============================================================ */

function shellHTML() {
  return `
    <header class="page-header page-header--actions">
      <div>
        <h1 class="page-header__title">Metas de Economia</h1>
        <p class="page-header__subtitle">Acompanhe seus objetivos financeiros</p>
      </div>
      <button type="button" class="btn" data-action="new">+ Nova Meta</button>
    </header>

    <section id="goal-summary" class="summary-strip" aria-label="Resumo das metas"></section>
    <section id="goal-list" aria-label="Lista de metas"></section>

    <dialog id="goal-modal" class="modal" aria-labelledby="goal-modal-title">
      <div id="goal-modal-panel" class="modal__panel"></div>
    </dialog>
  `;
}

function summaryHTML(overview) {
  return `
    <article class="summary-item">
      <p class="summary-item__label">Total Acumulado</p>
      <p class="summary-item__value summary-item__value--income">${formatCurrency(overview.totalCurrent)}</p>
    </article>
    <article class="summary-item">
      <p class="summary-item__label">Soma dos Objetivos</p>
      <p class="summary-item__value">${formatCurrency(overview.totalTarget)}</p>
    </article>
    <article class="summary-item summary-item--balance">
      <p class="summary-item__label">Progresso Geral</p>
      <p class="summary-item__value">${formatPercent(overview.percentage)}</p>
    </article>
  `;
}

function forecastHTML(goal, projection) {
  const {
    isCompleted,
    isOverdue,
    onTrack,
    avgMonthlySavings,
    estimatedMonths,
    monthsUntilDeadline,
    requiredMonthlyForDeadline,
    remaining,
  } = projection;

  if (isCompleted) {
    return `
      <div class="forecast forecast--done">
        <p class="forecast__title">${ICONS.spark}Previsão Inteligente</p>
        <p class="forecast__status">Meta concluída! Você atingiu o objetivo.</p>
      </div>
    `;
  }

  const paceValue =
    estimatedMonths === null
      ? 'Sem ritmo positivo de economia'
      : `${formatCurrency(avgMonthlySavings)}/mês → ~${pluralMonths(estimatedMonths)}`;

  let requiredLabel = 'Para cumprir o prazo';
  let requiredValue = `${formatCurrency(requiredMonthlyForDeadline)}/mês`;
  if (isOverdue) {
    requiredLabel = 'Prazo vencido';
    requiredValue = `faltam ${formatCurrency(remaining)}`;
  } else if (monthsUntilDeadline === 0) {
    requiredLabel = 'Vence este mês';
    requiredValue = `faltam ${formatCurrency(remaining)}`;
  }

  let status = 'Abaixo do ritmo necessário para o prazo.';
  if (isOverdue) status = 'O prazo já passou. Considere ajustar a data limite.';
  else if (estimatedMonths === null) status = 'Com saldo médio mensal zerado ou negativo, não dá para estimar a conclusão.';
  else if (onTrack) status = 'No ritmo certo: você deve concluir dentro do prazo.';

  return `
    <div class="forecast forecast--${onTrack ? 'ontrack' : 'behind'}">
      <p class="forecast__title">${ICONS.spark}Previsão Inteligente</p>
      <div class="forecast__row">
        <span class="forecast__label">Ritmo atual</span>
        <span class="forecast__value">${paceValue}</span>
      </div>
      <div class="forecast__row">
        <span class="forecast__label">${requiredLabel}</span>
        <span class="forecast__value">${requiredValue}</span>
      </div>
      <p class="forecast__status">${status}</p>
    </div>
  `;
}

function cardHTML(goal, projection) {
  const { isCompleted, isOverdue, percentage } = projection;
  const title = escapeHtml(goal.title);
  const id = escapeHtml(goal.id);

  const badges = [
    isCompleted ? '<span class="status-badge status-badge--ok">Concluída</span>' : '',
    isOverdue ? '<span class="status-badge status-badge--exceeded">Prazo vencido</span>' : '',
  ].join('');

  return `
    <article class="goal-card${isCompleted ? ' goal-card--completed' : ''}">
      <header class="goal-card__header">
        <div>
          <h3 class="goal-card__title">${title}</h3>
          <p class="goal-card__deadline">Prazo: ${formatDate(goal.deadline)}</p>
        </div>
        <div class="goal-card__badges">${badges}</div>
      </header>

      <div class="budget-card__amounts">
        <p><strong>${formatCurrency(goal.currentAmount)}</strong> <span>de ${formatCurrency(goal.targetAmount)}</span></p>
        <span class="goal-card__percent">${formatPercent(percentage)}</span>
      </div>

      <div class="progress progress--ok" role="progressbar" aria-valuemin="0" aria-valuemax="100"
           aria-valuenow="${Math.round(percentage)}" aria-label="Progresso da meta ${title}">
        <div class="progress__bar" style="width: ${percentage.toFixed(1)}%"></div>
      </div>

      ${forecastHTML(goal, projection)}

      <div class="goal-card__actions">
        ${
          isCompleted
            ? ''
            : `<button type="button" class="btn btn--sm" data-action="contribute" data-id="${id}">+ Aportar</button>`
        }
        <button type="button" class="btn btn--sm btn--secondary" data-action="edit" data-id="${id}">Editar</button>
        <button type="button" class="btn btn--sm btn--outline-danger" data-action="delete" data-id="${id}">Excluir</button>
      </div>
    </article>
  `;
}

function emptyHTML() {
  return `
    <div class="empty-state">
      <span class="empty-state__icon">${ICONS.empty}</span>
      <h2 class="empty-state__title">Nenhuma meta criada</h2>
      <p class="empty-state__text">Defina um objetivo, como uma reserva de emergência ou uma viagem, e acompanhe o progresso e a previsão de conclusão.</p>
      <button type="button" class="btn" data-action="new">+ Nova Meta</button>
    </div>
  `;
}

function goalFormHTML(goal) {
  const isEdit = Boolean(goal);

  return `
    <form id="goal-form" class="modal__form" novalidate>
      <h2 class="modal__title" id="goal-modal-title">${isEdit ? 'Editar meta' : 'Nova meta'}</h2>

      <div class="field">
        <label class="field__label" for="goal-title">Título</label>
        <input class="input" id="goal-title" name="title" type="text" maxlength="60" autocomplete="off"
               autofocus placeholder="Ex.: Reserva de emergência" value="${escapeHtml(goal?.title ?? '')}"
               aria-describedby="goal-title-error" />
        <p class="field__error" id="goal-title-error" data-error-for="title" hidden></p>
      </div>

      <div class="form-row">
        <div class="field">
          <label class="field__label" for="goal-target">Valor objetivo (R$)</label>
          <input class="input" id="goal-target" name="target" type="number" step="0.01" min="0"
                 inputmode="decimal" placeholder="0,00" value="${isEdit ? escapeHtml(goal.targetAmount) : ''}"
                 aria-describedby="goal-target-error" />
          <p class="field__error" id="goal-target-error" data-error-for="target" hidden></p>
        </div>
        <div class="field">
          <label class="field__label" for="goal-current">Valor atual (R$)</label>
          <input class="input" id="goal-current" name="current" type="number" step="0.01" min="0"
                 inputmode="decimal" placeholder="0,00" value="${isEdit ? escapeHtml(goal.currentAmount) : '0'}"
                 aria-describedby="goal-current-error" />
          <p class="field__error" id="goal-current-error" data-error-for="current" hidden></p>
        </div>
      </div>

      <div class="field">
        <label class="field__label" for="goal-deadline">Data limite</label>
        <input class="input" id="goal-deadline" name="deadline" type="date" value="${escapeHtml(goal?.deadline ?? '')}"
               aria-describedby="goal-deadline-error" />
        <p class="field__error" id="goal-deadline-error" data-error-for="deadline" hidden></p>
      </div>

      <div class="modal__actions">
        <button type="button" class="btn btn--secondary" data-action="close-modal">Cancelar</button>
        <button type="submit" class="btn">${isEdit ? 'Salvar alterações' : 'Criar meta'}</button>
      </div>
    </form>
  `;
}

function contributeHTML(goal, projection) {
  return `
    <form id="contribute-form" class="modal__form" novalidate>
      <h2 class="modal__title" id="goal-modal-title">Aportar na meta</h2>
      <p class="modal__text">
        <strong>${escapeHtml(goal.title)}</strong><br />
        Acumulado ${formatCurrency(goal.currentAmount)} de ${formatCurrency(goal.targetAmount)}.
        Faltam ${formatCurrency(projection.remaining)}.
      </p>

      <div class="field">
        <label class="field__label" for="contribute-amount">Valor do aporte (R$)</label>
        <input class="input" id="contribute-amount" name="amount" type="number" step="0.01" min="0"
               inputmode="decimal" placeholder="0,00" autofocus aria-describedby="contribute-amount-error" />
        <p class="field__error" id="contribute-amount-error" data-error-for="amount" hidden></p>
      </div>

      <div class="modal__actions">
        <button type="button" class="btn btn--secondary" data-action="close-modal">Cancelar</button>
        <button type="submit" class="btn">Aportar</button>
      </div>
    </form>
  `;
}

function confirmHTML(goal) {
  return `
    <div class="modal__form">
      <h2 class="modal__title" id="goal-modal-title">Excluir meta?</h2>
      <p class="modal__text">
        Você vai excluir <strong>${escapeHtml(goal.title)}</strong>, que tem ${formatCurrency(goal.currentAmount)}
        acumulados. Esta ação não pode ser desfeita.
      </p>
      <div class="modal__actions">
        <button type="button" class="btn btn--secondary" data-action="close-modal" autofocus>Cancelar</button>
        <button type="button" class="btn btn--danger" data-action="confirm-delete" data-id="${escapeHtml(goal.id)}">Excluir</button>
      </div>
    </div>
  `;
}

/* ============================================================
   View
   ============================================================ */

/**
 * Monta a tela de Metas. Mesmo padrão das outras telas com ciclo de vida:
 * delegação de eventos no root + AbortController + unsubscribe no cleanup.
 * Todos os cálculos vêm de analytics.js; aqui só há apresentação.
 */
export function mount(container) {
  const abort = new AbortController();
  const { signal } = abort;

  let { goals, transactions } = getState();
  let editingId = null; // id da meta em edição / aporte
  let pressedOnBackdrop = false;

  const root = document.createElement('div');
  root.className = 'goals-view';
  root.innerHTML = shellHTML();
  container.replaceChildren(root);

  const $ = (selector) => root.querySelector(selector);
  const newButton = $('[data-action="new"]');
  const summaryEl = $('#goal-summary');
  const listEl = $('#goal-list');
  const dialog = $('#goal-modal');
  const panel = $('#goal-modal-panel');

  /* ---------- Renderização ---------- */

  function projectionsFor(list) {
    const projections = new Map();
    list.forEach((goal) => projections.set(goal.id, getGoalProjection(goal, transactions)));
    return projections;
  }

  function renderAll() {
    const projections = projectionsFor(goals);
    summaryEl.innerHTML = summaryHTML(getGoalsOverview(goals));
    listEl.innerHTML = goals.length
      ? `<div class="goal-grid">${sortGoals(goals, projections)
          .map((goal) => cardHTML(goal, projections.get(goal.id)))
          .join('')}</div>`
      : emptyHTML();
  }

  /* ---------- Modal ---------- */

  const findGoal = (id) => goals.find((g) => g.id === id) ?? null;

  function openGoalForm(id = null) {
    const goal = id ? findGoal(id) : null;
    if (id && !goal) return;
    editingId = goal ? goal.id : null;
    panel.innerHTML = goalFormHTML(goal);
    if (!dialog.open) dialog.showModal();
  }

  function openContribute(id) {
    const goal = findGoal(id);
    if (!goal) return;
    editingId = goal.id;
    panel.innerHTML = contributeHTML(goal, getGoalProjection(goal, transactions));
    if (!dialog.open) dialog.showModal();
  }

  function openConfirm(id) {
    const goal = findGoal(id);
    if (!goal) return;
    panel.innerHTML = confirmHTML(goal);
    if (!dialog.open) dialog.showModal();
  }

  function closeModal() {
    if (dialog.open) dialog.close();
  }

  function setFieldError(name, message = '') {
    const errorEl = panel.querySelector(`[data-error-for="${name}"]`);
    const control = panel.querySelector(`form [name="${name}"]`);
    if (!errorEl || !control) return;
    errorEl.textContent = message;
    errorEl.hidden = !message;
    if (message) {
      control.setAttribute('aria-invalid', 'true');
    } else {
      control.removeAttribute('aria-invalid');
    }
  }

  function saveGoal(form) {
    const data = new FormData(form);
    const original = editingId ? findGoal(editingId) : null;

    const title = String(data.get('title') ?? '').trim();
    const target = parseMoney(data.get('target'));
    const currentRaw = String(data.get('current') ?? '').trim();
    const current = currentRaw === '' ? 0 : parseMoney(currentRaw);
    const deadline = String(data.get('deadline') ?? '');

    const errors = {};
    if (!title) errors.title = 'Informe um título.';
    if (!(target > 0)) errors.target = 'Informe um valor maior que zero.';
    if (!(current >= 0)) errors.current = 'Informe um valor igual ou maior que zero.';
    if (!ISO_DATE.test(deadline) || Number.isNaN(Date.parse(deadline))) {
      errors.deadline = 'Informe uma data válida.';
    } else if (deadline < toISODate(new Date()) && (!original || deadline !== original.deadline)) {
      // Prazo antigo já salvo pode ser mantido ao editar; datas novas não podem estar no passado
      errors.deadline = 'A data limite não pode estar no passado.';
    }

    GOAL_FIELDS.forEach((name) => setFieldError(name, errors[name]));
    const firstInvalid = GOAL_FIELDS.find((name) => errors[name]);
    if (firstInvalid) {
      form.elements[firstInvalid].focus();
      return;
    }

    const values = { title, targetAmount: target, currentAmount: current, deadline };
    const saved = original ? updateGoal(original.id, values) : addGoal(values);
    if (!saved) {
      setFieldError('title', 'Não foi possível salvar. Verifique os dados.');
      return;
    }
    closeModal();
  }

  function saveContribution(form) {
    const amount = parseMoney(new FormData(form).get('amount'));
    if (!(amount > 0)) {
      setFieldError('amount', 'Informe um valor maior que zero.');
      form.elements.amount.focus();
      return;
    }
    if (!contributeToGoal(editingId, amount)) {
      setFieldError('amount', 'Não foi possível registrar o aporte.');
      return;
    }
    closeModal();
  }

  /* ---------- Handlers (delegação no root) ---------- */

  function handleInput(event) {
    const { target } = event;
    if (target.closest('form') && target.name) setFieldError(target.name);
  }

  function handleSubmit(event) {
    event.preventDefault();
    if (event.target.id === 'goal-form') saveGoal(event.target);
    else if (event.target.id === 'contribute-form') saveContribution(event.target);
  }

  function handlePointerDown(event) {
    pressedOnBackdrop = event.target === dialog;
  }

  function handleClick(event) {
    const { target } = event;

    // Clique fora do modal: só fecha se o clique também começou no backdrop
    if (target === dialog) {
      if (pressedOnBackdrop) closeModal();
      return;
    }

    const button = target.closest('[data-action]');
    if (!button) return;
    const { action, id } = button.dataset;

    switch (action) {
      case 'new':
        openGoalForm();
        break;
      case 'edit':
        openGoalForm(id);
        break;
      case 'contribute':
        openContribute(id);
        break;
      case 'delete':
        openConfirm(id);
        break;
      case 'confirm-delete':
        deleteGoal(id);
        closeModal();
        break;
      case 'close-modal':
        closeModal();
        break;
    }
  }

  // "close" não faz bubble: capturamos no root. Cobre ESC, Cancelar, clique fora e dialog.close().
  function handleDialogClose(event) {
    if (event.target !== dialog) return;
    panel.innerHTML = '';
    editingId = null;
    if (!document.activeElement || document.activeElement === document.body) newButton.focus();
  }

  root.addEventListener('click', handleClick, { signal });
  root.addEventListener('input', handleInput, { signal });
  root.addEventListener('submit', handleSubmit, { signal });
  root.addEventListener('pointerdown', handlePointerDown, { signal });
  root.addEventListener('close', handleDialogClose, { capture: true, signal });

  /* ---------- Store ---------- */

  const unsubscribe = subscribe((state) => {
    goals = state.goals;
    transactions = state.transactions;
    renderAll();
  });

  renderAll();

  /* ---------- Cleanup ---------- */

  return function cleanup() {
    unsubscribe();
    abort.abort();
    if (dialog.open) dialog.close();
  };
}
