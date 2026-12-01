import { toISODate } from './utils/formatters.js';

/**
 * Gera dados fictícios de 2 meses consecutivos (mês anterior + mês atual),
 * sempre relativos à data de hoje, para permitir comparações mensais.
 */
export function createSeed(today = new Date()) {
  const year = today.getFullYear();
  const month = today.getMonth();
  const todayDay = today.getDate();

  const prev = new Date(year, month - 1, 1);

  // Datas do mês atual nunca passam de "hoje"
  const prevDate = (day) => toISODate(new Date(prev.getFullYear(), prev.getMonth(), day));
  const currDate = (day) => toISODate(new Date(year, month, Math.min(day, todayDay)));

  const transactions = [
    // ----- Mês anterior -----
    { id: 'seed-t01', type: 'income',  amount: 5200,   category: 'Salário',      description: 'Salário mensal',           date: prevDate(5)  },
    { id: 'seed-t02', type: 'expense', amount: 1500,   category: 'Moradia',      description: 'Aluguel',                  date: prevDate(6)  },
    { id: 'seed-t03', type: 'expense', amount: 412.9,  category: 'Alimentação',  description: 'Compras do mês',           date: prevDate(8)  },
    { id: 'seed-t04', type: 'expense', amount: 180,    category: 'Transporte',   description: 'Recarga bilhete único',    date: prevDate(10) },
    { id: 'seed-t05', type: 'expense', amount: 129.9,  category: 'Lazer',        description: 'Cinema e jantar',          date: prevDate(14) },
    { id: 'seed-t06', type: 'expense', amount: 86.5,   category: 'Alimentação',  description: 'Restaurante',              date: prevDate(18) },
    { id: 'seed-t07', type: 'income',  amount: 800,    category: 'Freelance',    description: 'Projeto de site',          date: prevDate(22) },
    { id: 'seed-t08', type: 'expense', amount: 240,    category: 'Saúde',        description: 'Consulta e farmácia',      date: prevDate(24) },

    // ----- Mês atual -----
    { id: 'seed-t09', type: 'income',  amount: 5200,   category: 'Salário',      description: 'Salário mensal',           date: currDate(5)  },
    { id: 'seed-t10', type: 'expense', amount: 1500,   category: 'Moradia',      description: 'Aluguel',                  date: currDate(6)  },
    { id: 'seed-t11', type: 'expense', amount: 468.35, category: 'Alimentação',  description: 'Compras do mês',           date: currDate(9)  },
    { id: 'seed-t12', type: 'expense', amount: 195,    category: 'Transporte',   description: 'Recarga bilhete único',    date: currDate(11) },
    { id: 'seed-t13', type: 'expense', amount: 310,    category: 'Lazer',        description: 'Show e saída com amigos',  date: currDate(15) },
    { id: 'seed-t14', type: 'expense', amount: 94.2,   category: 'Alimentação',  description: 'Delivery',                 date: currDate(19) },
    { id: 'seed-t15', type: 'income',  amount: 450,    category: 'Freelance',    description: 'Manutenção de landing page', date: currDate(21) },
    { id: 'seed-t16', type: 'expense', amount: 75,     category: 'Saúde',        description: 'Farmácia',                 date: currDate(23) },
  ];

  const budgets = [
    { category: 'Moradia',     monthlyLimit: 1600 },
    { category: 'Alimentação', monthlyLimit: 1000 },
    { category: 'Transporte',  monthlyLimit: 300  },
    { category: 'Lazer',       monthlyLimit: 350  },
    { category: 'Saúde',       monthlyLimit: 300  },
  ];

  const goals = [
    {
      id: 'seed-g01',
      title: 'Reserva de emergência',
      targetAmount: 15000,
      currentAmount: 6800,
      deadline: toISODate(new Date(year, month + 10, 1)),
    },
    {
      id: 'seed-g02',
      title: 'Viagem de férias',
      targetAmount: 6000,
      currentAmount: 2100,
      deadline: toISODate(new Date(year, month + 6, 1)),
    },
  ];

  return { transactions, budgets, goals };
}
