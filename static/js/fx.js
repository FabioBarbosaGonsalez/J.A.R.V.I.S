// Efeitos de apresentação. Só visual: nada aqui mexe em dados.
//
// - Brilho suave de fundo que acompanha o cursor (move um elemento com transform).
// - Foco de luz dentro do painel sob o cursor (variáveis --mx/--my do painel).
// - Núcleo inclina levemente na direção do cursor (--tilt-x/--tilt-y).
// - Mira: colchetes que "travam" no item, botão ou linha sob o cursor.
// - Decodificação: títulos se "decifram" com caracteres aleatórios (scramble).
// - Contagem: números com data-count contam até o valor (countUp).
//
// Os efeitos de mouse são agrupados num único quadro de animação por movimento e
// ficam desligados com "reduzir movimento" ou em telas sem mouse.

import { brl } from './format.js';

const MAX_TILT_DEG = 6;
const GLYPHS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#%&*+=<>/';
// O que a mira "trava": itens de lista, botões, chips, linhas de cotação...
const LOCK_TARGETS = [
  '.item', '.btn', '.icon-btn', '.mic-btn', '.chip', '.chat-input', '.tag',
  '.quotes tbody tr:not(.group)', '.action-card', '.sys-status', '.clock', '.brand',
].join(',');
const LOCK_PAD = 3;

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

// --- Decodificação de texto ----------------------------------------------------------

const scrambling = new WeakMap();

/** "Decifra" o texto do elemento: caracteres aleatórios que assentam da esquerda para a direita. */
export function scramble(el, { duration = 650 } = {}) {
  if (!el || reduceMotion.matches || scrambling.has(el)) return;
  const text = el.textContent;
  if (!text.trim()) return;
  if (!el.hasAttribute('aria-label')) el.setAttribute('aria-label', text); // leitores de tela leem o texto final
  const start = performance.now();
  const settleAt = [...text].map((_, i) => (i / text.length) * duration * 0.75 + Math.random() * duration * 0.25);

  const step = (now) => {
    const t = now - start;
    let out = '';
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      out += ch === ' ' || t >= settleAt[i] ? ch : GLYPHS[(Math.random() * GLYPHS.length) | 0];
    }
    el.textContent = out;
    if (t < duration) {
      scrambling.set(el, requestAnimationFrame(step));
    } else {
      el.textContent = text;
      scrambling.delete(el);
    }
  };
  scrambling.set(el, requestAnimationFrame(step));
}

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

// --- Efeitos que seguem o mouse ----------------------------------------------------------

export function startFx() {
  const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');
  if (reduceMotion.matches || !finePointer.matches) return;

  const glow = document.createElement('div');
  glow.className = 'fx-glow';
  glow.setAttribute('aria-hidden', 'true');

  const lock = document.createElement('div');
  lock.className = 'fx-lock';
  lock.setAttribute('aria-hidden', 'true');
  document.body.prepend(glow);
  document.body.append(lock);

  const core = document.getElementById('core');
  let x = window.innerWidth / 2;
  let y = window.innerHeight / 2;
  let target = null;
  let locked = null;
  let queued = false;

  function placeLock() {
    if (!locked || !locked.isConnected) {
      lock.classList.remove('is-on');
      locked = null;
      return;
    }
    const r = locked.getBoundingClientRect();
    // Fora da área visível do painel (rolou para longe): some
    if (r.width === 0 || r.bottom < 0 || r.top > window.innerHeight) {
      lock.classList.remove('is-on');
      return;
    }
    lock.style.transform = `translate3d(${r.left - LOCK_PAD}px, ${r.top - LOCK_PAD}px, 0)`;
    lock.style.width = `${r.width + LOCK_PAD * 2}px`;
    lock.style.height = `${r.height + LOCK_PAD * 2}px`;
    lock.classList.add('is-on');
  }

  function apply() {
    queued = false;
    glow.style.transform = `translate3d(${x}px, ${y}px, 0)`;

    const panel = target?.closest?.('.panel');
    if (panel) {
      const r = panel.getBoundingClientRect();
      panel.style.setProperty('--mx', `${x - r.left}px`);
      panel.style.setProperty('--my', `${y - r.top}px`);
    }

    if (core) {
      const r = core.getBoundingClientRect();
      const dx = (x - (r.left + r.width / 2)) / window.innerWidth;
      const dy = (y - (r.top + r.height / 2)) / window.innerHeight;
      core.style.setProperty('--tilt-x', `${(dx * MAX_TILT_DEG * 2).toFixed(2)}deg`);
      core.style.setProperty('--tilt-y', `${(-dy * MAX_TILT_DEG * 2).toFixed(2)}deg`);
    }

    const next = target?.closest?.(LOCK_TARGETS) ?? null;
    if (next !== locked) {
      locked = next;
      lock.classList.toggle('is-fresh', Boolean(next));
    }
    placeLock();
  }

  const queue = () => {
    if (!queued) {
      queued = true;
      requestAnimationFrame(apply);
    }
  };

  window.addEventListener('pointermove', (event) => {
    x = event.clientX;
    y = event.clientY;
    target = event.target;
    glow.classList.add('is-on');
    queue();
  }, { passive: true });

  // Rolar um painel ou redimensionar a janela move o item travado
  window.addEventListener('scroll', queue, { passive: true, capture: true });
  window.addEventListener('resize', queue, { passive: true });

  // Título do painel se "decifra" quando o mouse chega
  document.addEventListener('pointerover', (event) => {
    const panel = event.target.closest?.('.panel');
    if (!panel || panel.contains(event.relatedTarget)) return;
    scramble(panel.querySelector('.panel-title'));
  });

  // Mouse fora da janela: brilho e mira somem, o núcleo volta ao centro
  document.documentElement.addEventListener('pointerleave', () => {
    glow.classList.remove('is-on');
    lock.classList.remove('is-on');
    locked = null;
    core?.style.setProperty('--tilt-x', '0deg');
    core?.style.setProperty('--tilt-y', '0deg');
  });
}

/** Depois da abertura: os títulos dos painéis se decifram em sequência. */
export function revealTitles() {
  document.querySelectorAll('.panel-title, .core-name').forEach((el, i) => {
    setTimeout(() => scramble(el, { duration: 800 }), 120 + i * 90);
  });
}
