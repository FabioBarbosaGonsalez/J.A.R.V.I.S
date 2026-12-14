// Efeitos de apresentação. Só visual: nada aqui mexe em dados.
//
// - Núcleo inclina levemente na direção do cursor (--tilt-x/--tilt-y).
// - Contagem: números com data-count contam até o valor (countUp).
//
// Contenção (redesign): o núcleo é o único elemento que reage ao cursor sem
// ser tocado. O resto da tela fica parado e só responde ao que se clica.
// A inclinação é agrupada num único quadro de animação por movimento e fica
// desligada com "reduzir movimento" ou em telas sem mouse.

import { brl } from './format.js';

const MAX_TILT_DEG = 4;

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

// --- Contagem de números ----------------------------------------------------------------

const easeOut = (k) => 1 - (1 - k) ** 3;

/** Anima os elementos [data-count] de `root` do valor data-from até data-count. */
export function countUp(root, { duration = 900, format = brl } = {}) {
  for (const el of root.querySelectorAll('[data-count]')) {
    const to = Number(el.dataset.count);
    const from = Number(el.dataset.from ?? to);
    if (reduceMotion.matches || !Number.isFinite(from) || from === to) {
      el.textContent = format(to);
      continue;
    }
    const start = performance.now();
    const step = (now) => {
      const k = Math.min(1, (now - start) / duration);
      el.textContent = format(from + (to - from) * easeOut(k));
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
}

// --- Inclinação do núcleo ---------------------------------------------------------------

export function startFx() {
  const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');
  const core = document.getElementById('core');
  if (reduceMotion.matches || !finePointer.matches || !core) return;

  let x = window.innerWidth / 2;
  let y = window.innerHeight / 2;
  let queued = false;

  function apply() {
    queued = false;
    const r = core.getBoundingClientRect();
    const dx = (x - (r.left + r.width / 2)) / window.innerWidth;
    const dy = (y - (r.top + r.height / 2)) / window.innerHeight;
    core.style.setProperty('--tilt-x', `${(dx * MAX_TILT_DEG * 2).toFixed(2)}deg`);
    core.style.setProperty('--tilt-y', `${(-dy * MAX_TILT_DEG * 2).toFixed(2)}deg`);
  }

  window.addEventListener('pointermove', (event) => {
    x = event.clientX;
    y = event.clientY;
    if (!queued) {
      queued = true;
      requestAnimationFrame(apply);
    }
  }, { passive: true });

  // Mouse fora da janela: o núcleo volta ao centro
  document.documentElement.addEventListener('pointerleave', () => {
    core.style.setProperty('--tilt-x', '0deg');
    core.style.setProperty('--tilt-y', '0deg');
  });
}
