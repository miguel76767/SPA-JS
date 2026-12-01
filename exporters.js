/**
 * Geração e download de arquivos (CSV e backup JSON).
 * Tudo é puro, exceto downloadFile(), que precisa do DOM.
 */

import { formatDate, toISODate, toMonthKey } from './formatters.js';

const BOM = '﻿'; // faz o Excel reconhecer UTF-8 (acentos corretos)
const CSV_SEPARATOR = ';'; // Excel em pt-BR usa ponto e vírgula
const CSV_EOL = '\r\n';

const TYPE_LABELS = { income: 'Receita', expense: 'Despesa' };

/**
 * Neutraliza "injeção de fórmula": uma célula de texto que começa com = + - @ (ou tab/CR)
 * seria executada como fórmula ao abrir no Excel/Sheets. O apóstrofo força texto.
 */
function neutralizeFormula(text) {
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

/** Escapa uma célula CSV (aspas dobradas; entre aspas se tiver ; " ou quebra de linha). */
function csvCell(value, { text = false } = {}) {
  let cell = String(value ?? '');
  if (text) cell = neutralizeFormula(cell);
  return /[;"\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;
}

/** 1234.5 -> "1234,50" (vírgula decimal, sem separador de milhar). */
export function formatCsvAmount(value) {
  const n = Number(value);
  return (Number.isFinite(n) ? n : 0).toFixed(2).replace('.', ',');
}

/**
 * CSV das transações de um mês (YYYY-MM), da mais antiga para a mais recente.
 * Colunas: Data;Tipo;Categoria;Descrição;Valor (R$). Começa com BOM UTF-8.
 */
export function buildTransactionsCsv(transactions = [], yearMonth) {
  const rows = transactions
    .map((transaction, index) => ({ transaction, index }))
    .filter(({ transaction }) => toMonthKey(transaction?.date) === yearMonth)
    .sort(
      (a, b) =>
        String(a.transaction.date).localeCompare(String(b.transaction.date)) || a.index - b.index
    )
    .map(({ transaction }) =>
      [
        csvCell(formatDate(transaction.date)),
        csvCell(TYPE_LABELS[transaction.type] ?? ''),
        csvCell(transaction.category, { text: true }),
        csvCell(transaction.description, { text: true }),
        csvCell(formatCsvAmount(transaction.amount)),
      ].join(CSV_SEPARATOR)
    );

  const header = ['Data', 'Tipo', 'Categoria', 'Descrição', 'Valor (R$)'].join(CSV_SEPARATOR);
  return BOM + [header, ...rows].join(CSV_EOL) + CSV_EOL;
}

/**
 * Backup completo. As listas ficam no topo do objeto, então o próprio arquivo
 * pode ser entregue direto a importState(); os campos extras são ignorados na importação.
 */
export function buildBackupJson(state, now = new Date()) {
  return JSON.stringify(
    {
      app: 'FinanSee',
      version: 1,
      exportedAt: now.toISOString(),
      transactions: state?.transactions ?? [],
      budgets: state?.budgets ?? [],
      goals: state?.goals ?? [],
    },
    null,
    2
  );
}

export const csvFilename = (yearMonth) => `finansee-relatorio-${yearMonth}.csv`;
export const backupFilename = (date = new Date()) => `finansee-backup-${toISODate(date)}.json`;

/** Baixa um arquivo gerado no navegador (Blob + link temporário). */
export function downloadFile(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.hidden = true;
  document.body.appendChild(link);
  link.click();
  link.remove();

  // Revoga depois: revogar na hora pode cancelar o download em alguns navegadores
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
