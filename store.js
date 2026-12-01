import { createSeed } from './seed.js';

const STORAGE_KEY = 'finansee_state_v1';

/* ---------- Categorias padrão (coerentes com o seed) ---------- */

export const INCOME_CATEGORIES = Object.freeze([
  'Salário',
  'Freelance',
  'Investimentos',
  'Outras receitas',
]);

export const EXPENSE_CATEGORIES = Object.freeze([
  'Moradia',
  'Alimentação',
  'Transporte',
  'Lazer',
  'Saúde',
  'Educação',
  'Outras despesas',
]);

/** Acesso por tipo: CATEGORIES.income / CATEGORIES.expense */
export const CATEGORIES = Object.freeze({
  income: INCOME_CATEGORIES,
  expense: EXPENSE_CATEGORIES,
});

const EDITABLE_TRANSACTION_FIELDS = ['type', 'amount', 'category', 'description', 'date'];

const listeners = new Set();
let state = loadInitialState();

/* ---------- Persistência ---------- */

function isValidState(candidate) {
  return (
    candidate !== null &&
    typeof candidate === 'object' &&
    Array.isArray(candidate.transactions) &&
    Array.isArray(candidate.budgets) &&
    Array.isArray(candidate.goals)
  );
}

function loadInitialState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (isValidState(parsed)) return parsed;
    }
  } catch (error) {
    console.warn('[FinanSee] Estado salvo inválido, carregando seed.', error);
  }
  const seed = createSeed();
  persist(seed);
  return seed;
}

/** Salva no localStorage. Retorna true se gravou, false se falhou (cota cheia, bloqueado etc.). */
function persist(nextState) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(nextState));
    return true;
  } catch (error) {
    console.error('[FinanSee] Não foi possível salvar no localStorage.', error);
    return false;
  }
}

/* ---------- Pub/Sub ---------- */

function setState(nextState) {
  state = nextState;
  persist(state);
  const snapshot = getState();
  listeners.forEach((fn) => {
    try {
      fn(snapshot);
    } catch (error) {
      console.error('[FinanSee] Erro em subscriber.', error);
    }
  });
}

function generateId(prefix) {
  const uid = globalThis.crypto?.randomUUID
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  return `${prefix}-${uid}`;
}

/* ---------- API pública ---------- */

/** Retorna uma cópia do estado (mutações externas não afetam o store). */
export function getState() {
  return structuredClone(state);
}

/** Registra um listener. Retorna a função de unsubscribe. */
export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function addTransaction({ type, amount, category, description, date }) {
  const transaction = {
    id: generateId('t'),
    type,
    amount: Number(amount),
    category,
    description,
    date,
  };
  setState({ ...state, transactions: [...state.transactions, transaction] });
  return transaction;
}

/**
 * Atualiza campos de uma transação existente (o id nunca muda).
 * Retorna a transação atualizada, ou null se o id não existir.
 */
export function updateTransaction(id, updatedData = {}) {
  const index = state.transactions.findIndex((t) => t.id === id);
  if (index === -1) return null;

  const patch = {};
  for (const key of EDITABLE_TRANSACTION_FIELDS) {
    if (key in updatedData) patch[key] = updatedData[key];
  }
  if ('amount' in patch) patch.amount = Number(patch.amount);

  const updated = { ...state.transactions[index], ...patch };
  const transactions = state.transactions.map((t, i) => (i === index ? updated : t));
  setState({ ...state, transactions });
  return { ...updated };
}

export function deleteTransaction(id) {
  setState({
    ...state,
    transactions: state.transactions.filter((t) => t.id !== id),
  });
}

/**
 * Cria o orçamento da categoria ou, se ela já tiver um, atualiza o limite.
 * Retorna o orçamento salvo, ou null se os dados forem inválidos
 * (categoria vazia ou limite que não seja um número maior que zero).
 */
export function updateBudget(category, monthlyLimit) {
  const name = typeof category === 'string' ? category.trim() : '';
  const limit = Number(monthlyLimit);
  if (!name || !Number.isFinite(limit) || limit <= 0) return null;

  const exists = state.budgets.some((b) => b.category === name);
  const budgets = exists
    ? state.budgets.map((b) => (b.category === name ? { ...b, monthlyLimit: limit } : b))
    : [...state.budgets, { category: name, monthlyLimit: limit }];
  setState({ ...state, budgets });
  return { category: name, monthlyLimit: limit };
}

/** Remove o limite mensal de uma categoria. Retorna true se ele existia. */
export function deleteBudget(category) {
  if (!state.budgets.some((b) => b.category === category)) return false;
  setState({ ...state, budgets: state.budgets.filter((b) => b.category !== category) });
  return true;
}

/* ---------- Metas ---------- */

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const EDITABLE_GOAL_FIELDS = ['title', 'targetAmount', 'currentAmount', 'deadline'];

const roundCents = (n) => Math.round(n * 100) / 100;

/** Data de calendário real em YYYY-MM-DD (rejeita 2026-02-31, 2026-13-01 etc.). */
function isRealISODate(value) {
  if (typeof value !== 'string' || !ISO_DATE.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

/**
 * Valida e normaliza os campos de uma meta. Retorna null se algo for inválido:
 * título vazio, objetivo <= 0, valor atual < 0 ou data fora do formato YYYY-MM-DD.
 */
function sanitizeGoalFields({ title, targetAmount, currentAmount = 0, deadline } = {}) {
  const name = typeof title === 'string' ? title.trim() : '';
  const target = Number(targetAmount);
  const current = Number(currentAmount);
  const validDeadline = isRealISODate(deadline);

  if (!name || !Number.isFinite(target) || target <= 0) return null;
  if (!Number.isFinite(current) || current < 0 || !validDeadline) return null;

  return {
    title: name,
    targetAmount: roundCents(target),
    currentAmount: roundCents(current),
    deadline,
  };
}

/** Cria uma meta. Retorna a meta criada, ou null se os dados forem inválidos. */
export function addGoal(goalData = {}) {
  const fields = sanitizeGoalFields(goalData);
  if (!fields) return null;

  const goal = { id: generateId('g'), ...fields };
  setState({ ...state, goals: [...state.goals, goal] });
  return goal;
}

/**
 * Atualiza campos de uma meta (o id nunca muda).
 * Retorna a meta atualizada, ou null se o id não existir ou o resultado ficar inválido.
 */
export function updateGoal(id, updatedData = {}) {
  const index = state.goals.findIndex((g) => g.id === id);
  if (index === -1) return null;

  const patch = {};
  for (const key of EDITABLE_GOAL_FIELDS) {
    if (key in updatedData) patch[key] = updatedData[key];
  }

  const fields = sanitizeGoalFields({ ...state.goals[index], ...patch });
  if (!fields) return null;

  const updated = { ...state.goals[index], ...fields };
  setState({ ...state, goals: state.goals.map((g, i) => (i === index ? updated : g)) });
  return { ...updated };
}

/** Remove uma meta. Retorna true se ela existia. */
export function deleteGoal(id) {
  if (!state.goals.some((g) => g.id === id)) return false;
  setState({ ...state, goals: state.goals.filter((g) => g.id !== id) });
  return true;
}

/**
 * Soma um aporte (> 0) ao valor atual da meta e persiste.
 * Retorna a meta atualizada, ou null se o id não existir ou o valor for inválido.
 */
export function contributeToGoal(id, amount) {
  const cents = Math.round(Number(amount) * 100);
  if (!Number.isFinite(cents) || cents <= 0) return null;

  const index = state.goals.findIndex((g) => g.id === id);
  if (index === -1) return null;

  const goal = state.goals[index];
  const updated = { ...goal, currentAmount: (Math.round((Number(goal.currentAmount) || 0) * 100) + cents) / 100 };
  setState({ ...state, goals: state.goals.map((g, i) => (i === index ? updated : g)) });
  return { ...updated };
}

export function resetToSeed() {
  setState(createSeed());
}

/* ---------- Importação de backup ---------- */

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isNonEmptyString = (value) => typeof value === 'string' && value.trim() !== '';
const isPositiveNumber = (value) => typeof value === 'number' && Number.isFinite(value) && value > 0;

const failure = (error) => ({ ok: false, error });

/**
 * Valida dados vindos de fora (JSON já convertido em objeto) SEM tocar no estado.
 * Exige arrays em transactions/budgets/goals e os campos obrigatórios de cada item
 * (contrato de dados). Devolve só os campos do contrato, em objetos novos: chaves
 * extras ou perigosas (como __proto__) do arquivo nunca chegam ao estado.
 * Retorna { ok: true, state, counts } ou { ok: false, error } com a primeira falha encontrada.
 */
export function validateStateData(data) {
  if (!isPlainObject(data)) return failure('O arquivo não contém um objeto de dados válido.');

  for (const key of ['transactions', 'budgets', 'goals']) {
    if (!Array.isArray(data[key])) return failure(`O campo "${key}" está ausente ou não é uma lista.`);
  }

  const transactions = [];
  const transactionIds = new Set();
  for (const [index, item] of data.transactions.entries()) {
    const at = `Transação nº ${index + 1}`;
    if (!isPlainObject(item)) return failure(`${at}: formato inválido.`);

    const idOk = isNonEmptyString(item.id) || (typeof item.id === 'number' && Number.isFinite(item.id));
    if (!idOk) return failure(`${at}: "id" ausente ou inválido.`);
    const id = String(item.id);
    if (transactionIds.has(id)) return failure(`${at}: "id" duplicado (${id}).`);
    transactionIds.add(id);

    if (item.type !== 'income' && item.type !== 'expense') return failure(`${at}: "type" deve ser "income" ou "expense".`);
    if (!isPositiveNumber(item.amount)) return failure(`${at}: "amount" deve ser um número maior que zero.`);
    if (!isNonEmptyString(item.category)) return failure(`${at}: "category" ausente.`);
    if (!isNonEmptyString(item.description)) return failure(`${at}: "description" ausente.`);
    if (!isRealISODate(item.date)) return failure(`${at}: "date" deve ser uma data válida no formato AAAA-MM-DD.`);

    transactions.push({
      id,
      type: item.type,
      amount: roundCents(item.amount),
      category: item.category.trim(),
      description: item.description.trim(),
      date: item.date,
    });
  }

  const budgets = [];
  const budgetCategories = new Set();
  for (const [index, item] of data.budgets.entries()) {
    const at = `Orçamento nº ${index + 1}`;
    if (!isPlainObject(item)) return failure(`${at}: formato inválido.`);
    if (!isNonEmptyString(item.category)) return failure(`${at}: "category" ausente.`);
    if (!isPositiveNumber(item.monthlyLimit)) return failure(`${at}: "monthlyLimit" deve ser um número maior que zero.`);

    const category = item.category.trim();
    if (budgetCategories.has(category)) return failure(`${at}: categoria duplicada (${category}).`);
    budgetCategories.add(category);
    budgets.push({ category, monthlyLimit: roundCents(item.monthlyLimit) });
  }

  const goals = [];
  const goalIds = new Set();
  for (const [index, item] of data.goals.entries()) {
    const at = `Meta nº ${index + 1}`;
    if (!isPlainObject(item)) return failure(`${at}: formato inválido.`);

    const idOk = isNonEmptyString(item.id) || (typeof item.id === 'number' && Number.isFinite(item.id));
    if (!idOk) return failure(`${at}: "id" ausente ou inválido.`);
    const id = String(item.id);
    if (goalIds.has(id)) return failure(`${at}: "id" duplicado (${id}).`);
    goalIds.add(id);

    if (!isNonEmptyString(item.title)) return failure(`${at}: "title" ausente.`);
    if (!isPositiveNumber(item.targetAmount)) return failure(`${at}: "targetAmount" deve ser um número maior que zero.`);
    if (typeof item.currentAmount !== 'number' || !Number.isFinite(item.currentAmount) || item.currentAmount < 0) {
      return failure(`${at}: "currentAmount" deve ser um número igual ou maior que zero.`);
    }
    if (!isRealISODate(item.deadline)) return failure(`${at}: "deadline" deve ser uma data válida no formato AAAA-MM-DD.`);

    goals.push({
      id,
      title: item.title.trim(),
      targetAmount: roundCents(item.targetAmount),
      currentAmount: roundCents(item.currentAmount),
      deadline: item.deadline,
    });
  }

  return {
    ok: true,
    state: { transactions, budgets, goals },
    counts: { transactions: transactions.length, budgets: budgets.length, goals: goals.length },
  };
}

/**
 * Substitui TODO o estado pelos dados importados, mas só depois de validar e de
 * conseguir gravar no localStorage. Se algo falhar, o estado atual fica intocado.
 * Retorna { ok: true, counts } ou { ok: false, error }.
 */
export function importState(parsedData) {
  const result = validateStateData(parsedData);
  if (!result.ok) return failure(result.error);

  if (!persist(result.state)) {
    return failure('Não foi possível salvar os dados no navegador (armazenamento cheio ou bloqueado). Nada foi alterado.');
  }

  setState(result.state);
  return { ok: true, counts: result.counts };
}
