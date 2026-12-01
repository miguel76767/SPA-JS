import { getState, subscribe } from './store.js';
import { mount as mountDashboard } from './views/dashboardView.js';
import { mount as mountTransactions } from './views/transactionsView.js';
import { mount as mountBudgets } from './views/budgetsView.js';
import { mount as mountGoals } from './views/goalsView.js';
import { mount as mountReports } from './views/reportsView.js';

const DEFAULT_ROUTE = '/dashboard';

/**
 * Contrato de view:
 *  - `render(state) => string`: view simples. O router re-renderiza sozinho
 *    a cada mudança do store.
 *  - `mount(container) => cleanup | void`: view com ciclo de vida. Ela cuida
 *    do próprio DOM, do próprio subscribe e dos próprios listeners, e o router
 *    chama o cleanup retornado ao sair da rota.
 */
const routes = {
  '/dashboard': { title: 'Dashboard', mount: mountDashboard },
  '/transacoes': { title: 'Transações', mount: mountTransactions },
  '/orcamentos': { title: 'Orçamentos', mount: mountBudgets },
  '/metas': { title: 'Metas', mount: mountGoals },
  '/relatorios': { title: 'Relatórios', mount: mountReports },
};

let outlet = null;
let currentPath = null;
let cleanupView = null;
let initialized = false;

function getPathFromHash() {
  const path = window.location.hash.replace(/^#/, '');
  return path || DEFAULT_ROUTE;
}

function updateActiveLink(path) {
  document.querySelectorAll('.nav__link').forEach((link) => {
    const isActive = link.dataset.route === path;
    link.classList.toggle('is-active', isActive);
    if (isActive) {
      link.setAttribute('aria-current', 'page');
    } else {
      link.removeAttribute('aria-current');
    }
  });
}

function teardownView() {
  if (typeof cleanupView === 'function') {
    try {
      cleanupView();
    } catch (error) {
      console.error('[FinanSee] Erro ao limpar a view anterior.', error);
    }
  }
  cleanupView = null;
}

function showRoute(path) {
  const route = routes[path];

  teardownView();
  outlet.replaceChildren();
  currentPath = path;

  if (route.mount) {
    try {
      cleanupView = route.mount(outlet) ?? null;
    } catch (error) {
      console.error('[FinanSee] Erro ao montar a view.', error);
      outlet.innerHTML = '<p class="placeholder">Não foi possível carregar esta tela.</p>';
    }
  } else {
    outlet.innerHTML = route.render(getState());
  }

  updateActiveLink(path);
  document.title = `${route.title} · FinanSee`;
  window.scrollTo(0, 0);
  outlet.focus({ preventScroll: true });
}

function handleRouteChange() {
  let path = getPathFromHash();

  if (!routes[path]) {
    // Rota inexistente: volta ao padrão (replaceState evita poluir o histórico)
    history.replaceState(null, '', `#${DEFAULT_ROUTE}`);
    path = DEFAULT_ROUTE;
  }

  // Evita montar a mesma view duas vezes (ex.: chamada manual + evento "load")
  if (path === currentPath) return;
  showRoute(path);
}

function handleStoreChange() {
  // Views com mount() assinam o store por conta própria.
  const route = routes[currentPath];
  if (route?.render) {
    outlet.innerHTML = route.render(getState());
  }
}

export function initRouter(container) {
  if (initialized) return;
  initialized = true;
  outlet = container;

  window.addEventListener('hashchange', handleRouteChange);
  window.addEventListener('load', handleRouteChange);
  subscribe(handleStoreChange);

  // Caso o módulo rode depois do evento "load"
  if (document.readyState === 'complete') handleRouteChange();
}
