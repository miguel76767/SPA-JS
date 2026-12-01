import { initRouter } from './router.js';
import * as store from './store.js';

function init() {
  const app = document.getElementById('app');
  if (!app) {
    throw new Error('[FinanSee] Container #app não encontrado.');
  }

  initRouter(app);

  // Atalho de debug no console (ex.: FinanSee.store.resetToSeed())
  window.FinanSee = { store };
}

init();
