/**
 * Módulo de cálculos do FinanSee.
 *
 * Somente funções puras: recebem dados, devolvem dados. Nada aqui toca em DOM,
 * localStorage, store ou data atual, o que torna tudo testável isoladamente.
 * Os valores são somados em centavos (inteiros) para evitar erros de ponto
 * flutuante (0.1 + 0.2) e só voltam a reais na saída.
 */

import { toMonthKey, toISODate, formatCurrency, formatDate } from './utils/formatters.js';

const MONTH_KEY = /^\d{4}-(0[1-9]|1[0-2])$/;

const MONTH_SHORT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const MONTH_LONG = [
  'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
];

/** A partir deste percentual o orçamento entra em "warning". */
const WARNING_THRESHOLD_PERCENT = 75;

/** Acima deste intervalo (em meses) a evolução não preenche meses vazios. */
const MAX_FILLED_SPAN_MONTHS = 60;

/* ---------- Helpers internos ---------- */

const toCents = (value) => Math.round((Number(value) || 0) * 100);
const fromCents = (cents) => cents / 100;

function isMonthKey(value) {
  return typeof value === 'string' && MONTH_KEY.test(value);
}

/** 'YYYY-MM' da transação, ou null se a data for inválida. */
function monthOf(transaction) {
  const key = toMonthKey(transaction?.date);
  return isMonthKey(key) ? key : null;
}

function isCountable(transaction) {
  return transaction?.type === 'income' || transaction?.type === 'expense';
}

function splitMonth(yearMonth) {
  const [year, month] = yearMonth.split('-').map(Number);
  return { year, month };
}

/** Lista contínua de meses entre dois 'YYYY-MM' (inclusive), ou null se for longa demais. */
function buildMonthRange(first, last) {
  const a = splitMonth(first);
  const b = splitMonth(last);
  const span = (b.year - a.year) * 12 + (b.month - a.month) + 1;
  if (span < 1 || span > MAX_FILLED_SPAN_MONTHS) return null;

  const months = [];
  let { year, month } = a;
  for (let i = 0; i < span; i += 1) {
    months.push(`${year}-${String(month).padStart(2, '0')}`);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return months;
}

/* ---------- Rótulos de mês ---------- */

/** '2026-11' -> 'nov/26' (curto, para eixos de gráfico) */
export function getMonthLabel(yearMonth) {
  if (!isMonthKey(yearMonth)) return '';
  const { year, month } = splitMonth(yearMonth);
  return `${MONTH_SHORT[month - 1]}/${String(year).slice(-2)}`;
}

/** '2026-11' -> 'Novembro de 2026' (longo, para seletores e títulos) */
export function getMonthName(yearMonth) {
  if (!isMonthKey(yearMonth)) return '';
  const { year, month } = splitMonth(yearMonth);
  const name = MONTH_LONG[month - 1];
  return `${name.charAt(0).toUpperCase()}${name.slice(1)} de ${year}`;
}

/* ---------- Meses ---------- */

/** Meses que têm ao menos uma transação, em ordem cronológica (mais antigo primeiro). */
export function getAvailableMonths(transactions = []) {
  const months = new Set();
  for (const transaction of transactions) {
    const month = monthOf(transaction);
    if (month) months.add(month);
  }
  return [...months].sort();
}

/* ---------- Totais ---------- */

/** { income, expense, balance } do mês informado. Mês inválido/ausente devolve zeros. */
export function getMonthSummary(transactions = [], yearMonth) {
  let income = 0;
  let expense = 0;

  if (isMonthKey(yearMonth)) {
    for (const transaction of transactions) {
      if (!isCountable(transaction) || monthOf(transaction) !== yearMonth) continue;
      if (transaction.type === 'income') income += toCents(transaction.amount);
      else expense += toCents(transaction.amount);
    }
  }

  return {
    income: fromCents(income),
    expense: fromCents(expense),
    balance: fromCents(income - expense),
  };
}

/** Saldo acumulado de todas as transações (receitas − despesas). */
export function getTotalBalance(transactions = []) {
  let balance = 0;
  for (const transaction of transactions) {
    if (!isCountable(transaction)) continue;
    const cents = toCents(transaction.amount);
    balance += transaction.type === 'income' ? cents : -cents;
  }
  return fromCents(balance);
}

/* ---------- Despesas por categoria ---------- */

/**
 * Despesas do mês agrupadas por categoria, do maior para o menor gasto.
 * `percentage` é a fatia da categoria no total de despesas do mês (0–100, sem arredondar).
 */
export function getExpensesByCategory(transactions = [], yearMonth) {
  if (!isMonthKey(yearMonth)) return [];

  const byCategory = new Map();
  let grandTotal = 0;

  for (const transaction of transactions) {
    if (transaction?.type !== 'expense' || monthOf(transaction) !== yearMonth) continue;
    const cents = toCents(transaction.amount);
    const category = transaction.category || 'Sem categoria';
    byCategory.set(category, (byCategory.get(category) ?? 0) + cents);
    grandTotal += cents;
  }

  return [...byCategory.entries()]
    .map(([category, cents]) => ({
      category,
      total: fromCents(cents),
      percentage: grandTotal > 0 ? (cents / grandTotal) * 100 : 0,
    }))
    .sort((a, b) => b.total - a.total || a.category.localeCompare(b.category, 'pt-BR'));
}

/* ---------- Evolução mensal ---------- */

/**
 * Série cronológica mês a mês: { month, label, income, expense, balance }.
 * Meses sem movimento entre o primeiro e o último são incluídos com zeros,
 * para o gráfico não "pular" períodos (limitado a 60 meses de intervalo).
 * `balance` é o resultado do próprio mês, não o acumulado.
 */
export function getMonthlyEvolution(transactions = []) {
  const totals = new Map();

  for (const transaction of transactions) {
    const month = monthOf(transaction);
    if (!month || !isCountable(transaction)) continue;
    const entry = totals.get(month) ?? { income: 0, expense: 0 };
    entry[transaction.type] += toCents(transaction.amount);
    totals.set(month, entry);
  }

  if (totals.size === 0) return [];

  const existing = [...totals.keys()].sort();
  const timeline = buildMonthRange(existing[0], existing[existing.length - 1]) ?? existing;

  return timeline.map((month) => {
    const entry = totals.get(month) ?? { income: 0, expense: 0 };
    return {
      month,
      label: getMonthLabel(month),
      income: fromCents(entry.income),
      expense: fromCents(entry.expense),
      balance: fromCents(entry.income - entry.expense),
    };
  });
}

/* ---------- Orçamentos ---------- */

/**
 * Cruza os gastos do mês com os limites cadastrados.
 * status: 'ok' (< 75%), 'warning' (75% a 99,9%) ou 'exceeded' (>= 100%).
 * `remaining` fica negativo quando o limite foi ultrapassado.
 * A comparação usa centavos inteiros, então 75% exatos nunca caem em 'ok' por erro de float.
 */
export function getBudgetsProgress(transactions = [], budgets = [], yearMonth) {
  const spentByCategory = new Map();

  if (isMonthKey(yearMonth)) {
    for (const transaction of transactions) {
      if (transaction?.type !== 'expense' || monthOf(transaction) !== yearMonth) continue;
      const category = transaction.category;
      spentByCategory.set(category, (spentByCategory.get(category) ?? 0) + toCents(transaction.amount));
    }
  }

  return budgets.map((budget) => {
    const limitCents = toCents(budget.monthlyLimit);
    const spentCents = spentByCategory.get(budget.category) ?? 0;

    let percentage;
    let status;

    if (limitCents > 0) {
      percentage = (spentCents / limitCents) * 100;
      if (spentCents >= limitCents) status = 'exceeded';
      else if (spentCents * 100 >= limitCents * WARNING_THRESHOLD_PERCENT) status = 'warning';
      else status = 'ok';
    } else {
      // Limite zerado/inválido: qualquer gasto já conta como estouro
      percentage = spentCents > 0 ? 100 : 0;
      status = spentCents > 0 ? 'exceeded' : 'ok';
    }

    return {
      category: budget.category,
      limit: fromCents(limitCents),
      spent: fromCents(spentCents),
      remaining: fromCents(limitCents - spentCents),
      percentage,
      status,
    };
  });
}

/** Totais de uma lista de getBudgetsProgress: { limit, spent, remaining }. */
export function getBudgetsTotals(progress = []) {
  let limit = 0;
  let spent = 0;
  for (const item of progress) {
    limit += toCents(item.limit);
    spent += toCents(item.spent);
  }
  return {
    limit: fromCents(limit),
    spent: fromCents(spent),
    remaining: fromCents(limit - spent),
  };
}

/* ---------- Listagens ---------- */

/** Últimas transações do mês (data desc.; empate pela ordem de inclusão, mais nova primeiro). */
export function getRecentTransactions(transactions = [], yearMonth, limit = 5) {
  if (!isMonthKey(yearMonth)) return [];

  return transactions
    .map((transaction, index) => ({ transaction, index }))
    .filter(({ transaction }) => monthOf(transaction) === yearMonth)
    .sort(
      (a, b) =>
        String(b.transaction.date).localeCompare(String(a.transaction.date)) || b.index - a.index
    )
    .slice(0, limit)
    .map(({ transaction }) => ({ ...transaction }));
}

/**
 * Categorias de despesa disponíveis: as padrão (na ordem dada) mais as que
 * já aparecem nas transações (em ordem alfabética), sem repetição.
 */
export function getExpenseCategories(transactions = [], defaults = []) {
  const names = [];
  const seen = new Set();

  for (const name of defaults) {
    if (!seen.has(name)) {
      seen.add(name);
      names.push(name);
    }
  }

  const extras = new Set();
  for (const transaction of transactions) {
    if (transaction?.type === 'expense' && transaction.category && !seen.has(transaction.category)) {
      extras.add(transaction.category);
    }
  }

  return [...names, ...[...extras].sort((a, b) => a.localeCompare(b, 'pt-BR'))];
}


/* ============================================================
   SPRINT 4 — Variações mensais, projeção de metas e insights
   ============================================================
   Continua 100% puro: nada aqui lê DOM, store ou localStorage. As únicas
   funções que dependem de "hoje" (getGoalProjection e generateInsights)
   aceitam `{ today: Date }` como último argumento; sem ele usam new Date().
   Isso permite testar com datas fixas.
*/

/** Categoria só entra na comparação mensal se algum dos dois meses tiver ao menos este valor (R$). */
export const MIN_RELEVANT_EXPENSE = 20;
/** Variação mínima (em %) para virar insight. */
export const INSIGHT_MIN_CHANGE_PERCENT = 10;
/** A partir de quanto do limite (%) um orçamento gera alerta. */
export const BUDGET_ALERT_PERCENT = 80;
/** Taxa de economia (%) considerada boa. */
export const GOOD_SAVINGS_RATE_PERCENT = 20;

const ISO_DATE_PARTS = /^(\d{4})-(\d{2})-(\d{2})$/;

/* ---------- Helpers internos ---------- */

const pluralize = (n, singular, plural) => `${n} ${n === 1 ? singular : plural}`;

/** 23.56 -> "23,5%" (trunca, nunca arredonda para cima: 99,96% não vira "100%"). */
function formatPct(value) {
  const n = Number.isFinite(value) ? Math.abs(value) : 0;
  const truncated = Math.floor(n * 10 + 1e-9) / 10;
  return `${truncated.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
}

function validDate(date) {
  return date instanceof Date && !Number.isNaN(date.getTime());
}

function hasMonthData(transactions, yearMonth) {
  return transactions.some((t) => isCountable(t) && monthOf(t) === yearMonth);
}

/** Despesas do mês por categoria, em centavos. */
function expenseCentsByCategory(transactions, yearMonth) {
  const totals = new Map();
  for (const transaction of transactions) {
    if (transaction?.type !== 'expense' || monthOf(transaction) !== yearMonth) continue;
    const category = transaction.category || 'Sem categoria';
    totals.set(category, (totals.get(category) ?? 0) + toCents(transaction.amount));
  }
  return totals;
}

/** '2026-01' -> '2025-12' (mês calendário imediatamente anterior). Inválido -> ''. */
export function getPreviousMonth(yearMonth) {
  if (!isMonthKey(yearMonth)) return '';
  const { year, month } = splitMonth(yearMonth);
  return month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, '0')}`;
}

/* ---------- Variação mês a mês por categoria ---------- */

/**
 * Compara o gasto de cada categoria em `yearMonth` com o mês calendário anterior.
 * Retorna { category, current, previous, diff, percentChange } ordenado por |diff| (maior primeiro).
 *  - `diff` = current − previous (positivo = gastou mais).
 *  - `percentChange` é null quando previous === 0 (não existe base de comparação; sem divisão por zero).
 * Só entram categorias "relevantes": alguma das duas pontas >= MIN_RELEVANT_EXPENSE.
 */
export function getCategoryMoMVariations(transactions = [], yearMonth) {
  if (!isMonthKey(yearMonth)) return [];

  const currentTotals = expenseCentsByCategory(transactions, yearMonth);
  const previousTotals = expenseCentsByCategory(transactions, getPreviousMonth(yearMonth));
  const categories = new Set([...currentTotals.keys(), ...previousTotals.keys()]);

  const rows = [];
  for (const category of categories) {
    const current = currentTotals.get(category) ?? 0;
    const previous = previousTotals.get(category) ?? 0;
    if (Math.max(current, previous) < MIN_RELEVANT_EXPENSE * 100) continue;

    const diff = current - previous;
    rows.push({
      category,
      current: fromCents(current),
      previous: fromCents(previous),
      diff: fromCents(diff),
      percentChange: previous > 0 ? (diff / previous) * 100 : null,
    });
  }

  return rows.sort(
    (a, b) => Math.abs(b.diff) - Math.abs(a.diff) || a.category.localeCompare(b.category, 'pt-BR')
  );
}

/* ---------- Economia média ---------- */

/**
 * Média mensal do balanço (receitas − despesas) sobre os meses que existem nas
 * transações. Sem transações válidas devolve 0 (nunca NaN). Resultado em centavos exatos.
 */
export function getAverageMonthlySavings(transactions = []) {
  const balanceByMonth = new Map();

  for (const transaction of transactions) {
    const month = monthOf(transaction);
    if (!month || !isCountable(transaction)) continue;
    const cents = toCents(transaction.amount);
    balanceByMonth.set(
      month,
      (balanceByMonth.get(month) ?? 0) + (transaction.type === 'income' ? cents : -cents)
    );
  }

  if (balanceByMonth.size === 0) return 0;

  let total = 0;
  for (const cents of balanceByMonth.values()) total += cents;
  return fromCents(Math.round(total / balanceByMonth.size));
}

/* ---------- Metas ---------- */

/**
 * Visão geral de todas as metas: { totalCurrent, totalTarget, percentage, count, completedCount }.
 * `percentage` limita cada meta ao próprio objetivo, para um aporte extra numa meta
 * não "mascarar" o atraso das outras. Sem metas -> zeros.
 */
export function getGoalsOverview(goals = []) {
  let current = 0;
  let target = 0;
  let counted = 0;
  let completed = 0;

  for (const goal of goals) {
    const t = Math.max(0, toCents(goal?.targetAmount));
    const c = Math.max(0, toCents(goal?.currentAmount));
    current += c;
    target += t;
    counted += Math.min(c, t);
    if (t > 0 && c >= t) completed += 1;
  }

  return {
    totalCurrent: fromCents(current),
    totalTarget: fromCents(target),
    percentage: target > 0 ? Math.min(100, (counted / target) * 100) : 0,
    count: goals.length,
    completedCount: completed,
  };
}

/**
 * Projeção de uma meta com base no ritmo médio de economia do usuário.
 *
 * Campos: remaining, percentage (0–100), isCompleted, avgMonthlySavings,
 * estimatedMonths (null se a economia média não for positiva), monthsUntilDeadline
 * (diferença de meses de calendário; 0 se vence neste mês ou já venceu),
 * requiredMonthlyForDeadline e onTrack. Extra: isOverdue (prazo já passou e meta incompleta).
 *
 * Casos de borda: meta concluída -> estimatedMonths 0, required 0, onTrack true;
 * prazo neste mês/vencido -> required = tudo o que falta; economia <= 0 -> estimatedMonths null.
 */
export function getGoalProjection(goal = {}, transactions = [], options = {}) {
  const today = validDate(options.today) ? options.today : new Date();

  const targetCents = Math.max(0, toCents(goal?.targetAmount));
  const currentCents = Math.max(0, toCents(goal?.currentAmount));
  const remainingCents = Math.max(0, targetCents - currentCents);
  const isCompleted = currentCents >= targetCents;
  const percentage = targetCents > 0 ? Math.min(100, (currentCents / targetCents) * 100) : 100;

  const avgMonthlySavings = getAverageMonthlySavings(transactions);
  const avgCents = toCents(avgMonthlySavings);

  let estimatedMonths = null;
  if (isCompleted) estimatedMonths = 0;
  else if (avgCents > 0) estimatedMonths = Math.ceil(remainingCents / avgCents);

  const parts = ISO_DATE_PARTS.exec(String(goal?.deadline ?? ''));
  const hasDeadline = Boolean(parts) && Number(parts[2]) >= 1 && Number(parts[2]) <= 12;
  const monthsUntilDeadline = hasDeadline
    ? Math.max(
        0,
        (Number(parts[1]) - today.getFullYear()) * 12 + (Number(parts[2]) - (today.getMonth() + 1))
      )
    : 0;
  const isOverdue = !isCompleted && hasDeadline && goal.deadline < toISODate(today);

  let requiredCents = 0;
  if (!isCompleted) {
    requiredCents = monthsUntilDeadline > 0 ? Math.ceil(remainingCents / monthsUntilDeadline) : remainingCents;
  }

  const onTrack =
    isCompleted ||
    (!isOverdue && monthsUntilDeadline > 0 && estimatedMonths !== null && estimatedMonths <= monthsUntilDeadline);

  return {
    remaining: fromCents(remainingCents),
    percentage,
    isCompleted,
    avgMonthlySavings,
    estimatedMonths,
    monthsUntilDeadline,
    requiredMonthlyForDeadline: fromCents(requiredCents),
    onTrack,
    isOverdue,
  };
}

/* ---------- Insights ---------- */

/**
 * Gera insights { type: 'warning' | 'positive' | 'info', title, message } para o mês.
 * `state` = { transactions, budgets, goals }. Já vem ordenado por importância
 * (alertas primeiro). Mês sem transações -> [].
 *
 * Limites por grupo para não inundar a tela: 3 alertas de orçamento, 2 aumentos
 * e 1 redução de categoria, 2 metas, 1 sobre taxa de economia.
 *
 * Atenção: title/message contêm textos do usuário (categoria, título da meta).
 * Quem renderiza em HTML precisa escapar.
 */
export function generateInsights(state = {}, yearMonth, options = {}) {
  const transactions = Array.isArray(state?.transactions) ? state.transactions : [];
  const budgets = Array.isArray(state?.budgets) ? state.budgets : [];
  const goals = Array.isArray(state?.goals) ? state.goals : [];

  if (!isMonthKey(yearMonth) || !hasMonthData(transactions, yearMonth)) return [];

  const found = [];
  const add = (priority, type, title, message) => found.push({ priority, type, title, message });

  /* 1. Orçamentos estourados ou perto do limite */
  getBudgetsProgress(transactions, budgets, yearMonth)
    .filter((item) => item.percentage >= BUDGET_ALERT_PERCENT)
    .sort(
      (a, b) =>
        Number(b.status === 'exceeded') - Number(a.status === 'exceeded') || b.percentage - a.percentage
    )
    .slice(0, 3)
    .forEach((item) => {
      if (item.status === 'exceeded') {
        add(
          10,
          'warning',
          `Orçamento de ${item.category} estourado`,
          `Você gastou ${formatCurrency(item.spent)} de um limite de ${formatCurrency(item.limit)} em ${item.category}, ` +
            `excedendo em ${formatCurrency(Math.abs(item.remaining))}.`
        );
      } else {
        add(
          30,
          'warning',
          `Orçamento de ${item.category} quase no limite`,
          `Você já usou ${formatPct(item.percentage)} do limite de ${formatCurrency(item.limit)} em ${item.category}. ` +
            `Restam ${formatCurrency(item.remaining)}.`
        );
      }
    });

  /* 2. Taxa de economia do mês */
  const { income, expense, balance } = getMonthSummary(transactions, yearMonth);
  if (income > 0) {
    if (balance < 0) {
      add(
        20,
        'warning',
        'Despesas acima das receitas',
        `Neste mês suas despesas (${formatCurrency(expense)}) superaram as receitas (${formatCurrency(income)}) ` +
          `em ${formatCurrency(Math.abs(balance))}.`
      );
    } else {
      const rate = (balance / income) * 100;
      if (rate >= GOOD_SAVINGS_RATE_PERCENT) {
        add(
          60,
          'positive',
          'Ótima taxa de economia',
          `Você economizou ${formatPct(rate)} da sua renda neste mês (${formatCurrency(balance)}).`
        );
      } else if (balance > 0) {
        add(
          70,
          'info',
          'Taxa de economia do mês',
          `Você economizou ${formatPct(rate)} da sua renda neste mês (${formatCurrency(balance)}). ` +
            `Uma referência comum é poupar pelo menos ${GOOD_SAVINGS_RATE_PERCENT}%.`
        );
      } else {
        add(70, 'info', 'Mês no zero a zero', 'Você gastou toda a sua renda neste mês, sem sobra para poupar.');
      }
    }
  } else if (expense > 0) {
    add(
      25,
      'warning',
      'Sem receitas registradas',
      `Você ainda não registrou receitas neste mês e já gastou ${formatCurrency(expense)}.`
    );
  }

  /* 3. Variação por categoria vs. mês anterior */
  const previousMonth = getPreviousMonth(yearMonth);
  if (hasMonthData(transactions, previousMonth)) {
    const variations = getCategoryMoMVariations(transactions, yearMonth);
    const significant = variations.filter(
      (v) => v.percentChange !== null && Math.abs(v.percentChange) >= INSIGHT_MIN_CHANGE_PERCENT
    );

    significant
      .filter((v) => v.diff > 0)
      .slice(0, 2)
      .forEach((v) =>
        add(
          35,
          'warning',
          `${v.category} em alta`,
          `Seus gastos com ${v.category} aumentaram ${Math.round(v.percentChange)}% em relação ao mês anterior ` +
            `(${formatCurrency(v.previous)} → ${formatCurrency(v.current)}).`
        )
      );

    significant
      .filter((v) => v.diff < 0)
      .slice(0, 1)
      .forEach((v) =>
        add(
          65,
          'positive',
          `Menos gastos com ${v.category}`,
          `Você reduziu em ${Math.round(Math.abs(v.percentChange))}% os gastos com ${v.category} em relação ao mês anterior ` +
            `(${formatCurrency(v.previous)} → ${formatCurrency(v.current)}).`
        )
      );

    if (variations.length > 0 && significant.length === 0) {
      add(
        85,
        'info',
        'Gastos estáveis',
        `Nenhuma categoria variou ${INSIGHT_MIN_CHANGE_PERCENT}% ou mais em relação ao mês anterior.`
      );
    }
  } else {
    add(
      90,
      'info',
      'Sem mês anterior para comparar',
      `Não há transações em ${getMonthName(previousMonth)}, então ainda não dá para comparar os gastos por categoria.`
    );
  }

  /* 4. Previsão das metas ativas (as que precisam de mais atenção primeiro) */
  goals
    .map((goal) => ({ goal, projection: getGoalProjection(goal, transactions, options) }))
    .filter(({ projection }) => !projection.isCompleted)
    .sort(
      (a, b) =>
        Number(a.projection.onTrack) - Number(b.projection.onTrack) ||
        String(a.goal.deadline).localeCompare(String(b.goal.deadline))
    )
    .slice(0, 2)
    .forEach(({ goal, projection }) => {
      const name = `“${goal.title}”`;
      const avg = projection.avgMonthlySavings;
      const deadline = formatDate(goal.deadline);

      if (projection.estimatedMonths === null) {
        add(
          40,
          'warning',
          `Meta ${name} sem ritmo de economia`,
          `Seu saldo médio mensal está em ${formatCurrency(avg)}, então ainda não dá para projetar quando a meta ${name} ` +
            `será alcançada. Reduzir despesas ou aumentar as receitas ajuda a retomar o caminho.`
        );
      } else if (projection.isOverdue) {
        add(
          40,
          'warning',
          `Prazo da meta ${name} venceu`,
          `O prazo (${deadline}) já passou e ainda faltam ${formatCurrency(projection.remaining)}. ` +
            `No ritmo atual (${formatCurrency(avg)}/mês) seriam cerca de ${pluralize(projection.estimatedMonths, 'mês', 'meses')}. ` +
            `Considere ajustar a data limite.`
        );
      } else if (projection.onTrack) {
        add(
          50,
          'positive',
          `Meta ${name} no ritmo certo`,
          `Mantendo seu ritmo atual de economia (${formatCurrency(avg)}/mês), você alcançará a meta ${name} em ` +
            `aproximadamente ${pluralize(projection.estimatedMonths, 'mês', 'meses')}, dentro do prazo (${deadline}).`
        );
      } else {
        add(
          40,
          'warning',
          `Meta ${name} abaixo do ritmo`,
          `Mantendo seu ritmo atual de economia (${formatCurrency(avg)}/mês), você alcançará a meta ${name} em ` +
            `aproximadamente ${pluralize(projection.estimatedMonths, 'mês', 'meses')}, depois do prazo (${deadline}). ` +
            `Para cumprir a data, seria preciso guardar cerca de ${formatCurrency(projection.requiredMonthlyForDeadline)} por mês.`
        );
      }
    });

  return found
    .sort((a, b) => a.priority - b.priority) // sort estável: mantém a ordem de inserção nos empates
    .map(({ type, title, message }) => ({ type, title, message }));
}

/**
 * Escolhe até `limit` insights para exibir, na ordem recebida. Se só sobraram
 * alertas e existe alguma notícia positiva mais abaixo na lista, ela ocupa a
 * última vaga, para a tela não ficar só com más notícias.
 */
export function selectTopInsights(insights = [], limit = 5) {
  const top = insights.slice(0, limit);
  if (top.length === limit && !top.some((i) => i.type === 'positive')) {
    const positive = insights.slice(limit).find((i) => i.type === 'positive');
    if (positive) top[limit - 1] = positive;
  }
  return top;
}


/* ============================================================
   SPRINT 5 — Fechamento mensal (relatório)
   ============================================================ */

/** Quantas maiores despesas individuais entram no relatório. */
export const TOP_EXPENSES_LIMIT = 5;

/** '2026-11' -> 'Novembro/2026' (rótulo de documento). Inválido -> ''. */
export function getMonthReportLabel(yearMonth) {
  if (!isMonthKey(yearMonth)) return '';
  const { year, month } = splitMonth(yearMonth);
  const name = MONTH_LONG[month - 1];
  return `${name.charAt(0).toUpperCase()}${name.slice(1)}/${year}`;
}

/**
 * Compara um valor com o do mês anterior: { current, previous, diff, percentChange }.
 * `percentChange` é null quando previous === 0 (sem base). Usa |previous| no divisor
 * para o sinal sempre indicar a direção (balanço que sai de −100 para −50 melhora: +50%).
 */
function compareMetric(current, previous) {
  const diffCents = toCents(current) - toCents(previous);
  return {
    current,
    previous,
    diff: fromCents(diffCents),
    percentChange: toCents(previous) !== 0 ? (diffCents / Math.abs(toCents(previous))) * 100 : null,
  };
}

/** Contagem de orçamentos por status: { total, ok, warning, exceeded }. */
export function getBudgetsSummary(progress = []) {
  const summary = { total: 0, ok: 0, warning: 0, exceeded: 0 };
  for (const item of progress) {
    const status = item?.status;
    if (status === 'ok' || status === 'warning' || status === 'exceeded') {
      summary[status] += 1;
      summary.total += 1;
    }
  }
  return summary;
}

/**
 * Fechamento completo de um mês. Pura: aceita `{ today }` só para repassar ao motor de insights.
 * Mês inválido -> null. Mês sem transações -> objeto completo com transactionCount 0
 * (zeros, listas vazias, previousComparison null), nunca NaN/Infinity.
 *
 * Retorno: {
 *   yearMonth, label,
 *   summary: { income, expense, balance, savingsRate },   // savingsRate em %, ou null se income === 0
 *   previousComparison: null | { month, label, shortLabel, income, expense, balance }
 *                       (cada métrica = { current, previous, diff, percentChange }),
 *   expensesByCategory, topExpenses, budgetsProgress, budgetsSummary, insights, transactionCount
 * }
 */
export function getMonthlyReport(state = {}, yearMonth, options = {}) {
  if (!isMonthKey(yearMonth)) return null;

  const transactions = Array.isArray(state?.transactions) ? state.transactions : [];
  const budgets = Array.isArray(state?.budgets) ? state.budgets : [];
  const goals = Array.isArray(state?.goals) ? state.goals : [];

  const totals = getMonthSummary(transactions, yearMonth);
  const summary = {
    ...totals,
    savingsRate: totals.income > 0 ? (totals.balance / totals.income) * 100 : null,
  };

  const previousMonth = getPreviousMonth(yearMonth);
  let previousComparison = null;
  if (hasMonthData(transactions, previousMonth)) {
    const before = getMonthSummary(transactions, previousMonth);
    previousComparison = {
      month: previousMonth,
      label: getMonthReportLabel(previousMonth),
      shortLabel: getMonthLabel(previousMonth),
      income: compareMetric(summary.income, before.income),
      expense: compareMetric(summary.expense, before.expense),
      balance: compareMetric(summary.balance, before.balance),
    };
  }

  const topExpenses = transactions
    .map((transaction, index) => ({ transaction, index }))
    .filter(({ transaction }) => transaction?.type === 'expense' && monthOf(transaction) === yearMonth)
    .sort(
      (a, b) =>
        toCents(b.transaction.amount) - toCents(a.transaction.amount) ||
        String(b.transaction.date).localeCompare(String(a.transaction.date)) ||
        b.index - a.index
    )
    .slice(0, TOP_EXPENSES_LIMIT)
    .map(({ transaction }) => ({ ...transaction }));

  const budgetsProgress = getBudgetsProgress(transactions, budgets, yearMonth);

  return {
    yearMonth,
    label: getMonthReportLabel(yearMonth),
    summary,
    previousComparison,
    expensesByCategory: getExpensesByCategory(transactions, yearMonth),
    topExpenses,
    budgetsProgress,
    budgetsSummary: getBudgetsSummary(budgetsProgress),
    insights: generateInsights({ transactions, budgets, goals }, yearMonth, options),
    transactionCount: transactions.filter((t) => isCountable(t) && monthOf(t) === yearMonth).length,
  };
}
