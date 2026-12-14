// Abertura: uma linha ciano percorre a borda da tela e fecha o contorno enquanto
// os painéis carregam de verdade; no centro, a saudação e a inicialização de
// cada sistema. Depois, a abertura some e os painéis entram em sequência.
//
// - O progresso da linha acompanha o carregamento real (não é uma espera fixa),
//   com um tempo máximo curto: um painel lento continua carregando no lugar dele.
// - Clique ou qualquer tecla pula a abertura.
// - Com "reduzir movimento", vira um simples fade.
// - Se este código falhar, uma animação só de CSS revela o painel sozinha
//   (ver .js-boot no hud.css), então a tela nunca fica presa.

import { h } from './dom.js';
import { typeText } from './typewriter.js';

const MIN_MS = 3800; // tempo para a saudação ser lida com calma
const MAX_MS = 6000; // depois disso, revela mesmo com algum painel ainda carregando
const DRAW_PER_S = 0.55; // velocidade máxima da linha (fração do contorno por segundo): ~1,8 s para fechar
const MARGIN = 10;
const CHAMFER = 18;
const STATUS_TEXT = { loading: 'iniciando', ok: 'online', not_configured: 'não configurado', error: 'falhou' };

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const root = document.documentElement;

/** Metade do contorno, do meio do topo ao meio da base, com cantos chanfrados. */
function halfPath(w, h, side) {
  const m = MARGIN;
  const c = CHAMFER;
  const cx = w / 2;
  const x = side > 0 ? w - m : m; // borda direita ou esquerda
  const xc = side > 0 ? w - m - c : m + c;
  return `M${cx},${m} L${xc},${m} L${x},${m + c} L${x},${h - m - c} L${xc},${h - m} L${cx},${h - m}`;
}

export function startBoot(systemNames) {
  const overlay = document.getElementById('boot');
  const svg = overlay.querySelector('.boot-frame');
  const lines = [...overlay.querySelectorAll('.boot-line')];
  const greeting = overlay.querySelector('.boot-greeting');
  const list = overlay.querySelector('.boot-systems');

  const started = performance.now();
  const tasks = new Map(); // nome -> concluída?
  let shown = 0;
  let last = started;
  let raf = 0;
  let finished = false;
  let resolveDone;
  const done = new Promise((resolve) => { resolveDone = resolve; });

  function layout() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    lines.forEach((line) => line.setAttribute('d', halfPath(w, h, Number(line.dataset.side))));
  }

  function setProgress(value) {
    root.style.setProperty('--boot-progress', value.toFixed(4));
    lines.forEach((line) => { line.style.strokeDashoffset = String(1 - value); });
  }

  function target() {
    const total = tasks.size || 1;
    const loaded = [...tasks.values()].filter(Boolean).length / total;
    const elapsed = performance.now() - started;
    // No tempo máximo, a linha fecha de qualquer jeito
    return elapsed >= MAX_MS ? 1 : loaded;
  }

  function frame(now) {
    const dt = (now - last) / 1000;
    last = now;
    const goal = target();
    shown = Math.min(goal, shown + DRAW_PER_S * dt);
    setProgress(shown);
    const elapsed = now - started;
    if (shown >= 1 && elapsed >= MIN_MS) return reveal();
    raf = requestAnimationFrame(frame);
  }

  function reveal() {
    if (finished) return;
    finished = true;
    cancelAnimationFrame(raf);
    setProgress(1);
    window.removeEventListener('keydown', skip, true);
    overlay.removeEventListener('pointerdown', skip);
    window.removeEventListener('resize', layout);
    // A abertura some e os painéis entram em sequência (CSS)
    root.classList.add('boot-out', 'boot-reveal');
    root.classList.remove('js-boot');
    setTimeout(() => {
      overlay.hidden = true;
      root.classList.remove('boot-out');
      resolveDone();
    }, reduceMotion.matches ? 300 : 650);
    // Tempo da entrada em sequência dos painéis (ver .boot-reveal no CSS)
    setTimeout(() => root.classList.remove('boot-reveal'), 1600);
  }

  function skip(event) {
    // A tecla que pula não deve fazer mais nada (ex.: Espaço não liga o microfone)
    event.preventDefault();
    event.stopImmediatePropagation();
    reveal();
  }

  overlay.hidden = false;
  list.replaceChildren(...systemNames.map(([name, label]) => {
    tasks.set(name, false);
    return h('li', { 'data-system': name, 'data-status': 'loading' },
      h('span', { class: 'boot-sys-name' }, label),
      h('span', { class: 'boot-sys-dots' }),
      h('span', { class: 'boot-sys-state' }, STATUS_TEXT.loading));
  }));
  tasks.set('status', false);

  layout();
  window.addEventListener('resize', layout);
  window.addEventListener('keydown', skip, true);
  overlay.addEventListener('pointerdown', skip);

  if (reduceMotion.matches) {
    // Simples fade: sem linha correndo, revela assim que os dados chegam (ou no tempo máximo)
    setProgress(1);
    const check = setInterval(() => {
      const elapsed = performance.now() - started;
      // Mínimo de 1,2 s para dar tempo de ler a saudação
      const ready = ([...tasks.values()].every(Boolean) && elapsed >= 1200) || elapsed >= MAX_MS;
      if (ready || finished) {
        clearInterval(check);
        reveal();
      }
    }, 150);
  } else {
    raf = requestAnimationFrame(frame);
  }

  return {
    done,
    /** Saudação no centro: "Olá, Fábio! Sou J.A.R.V.I.S, seu assistente pessoal". */
    greet(assistantName, userName) {
      tasks.set('status', true);
      const text = `Olá${userName ? `, ${userName}` : ''}! Sou ${assistantName}, seu assistente pessoal`;
      if (!finished) typeText(greeting, text, { cps: 34 });
    },
    /** Um sistema terminou de carregar (ok, not_configured ou error). */
    loaded(name, status) {
      if (!tasks.has(name)) return;
      tasks.set(name, true);
      const li = list.querySelector(`[data-system="${name}"]`);
      if (li) {
        li.dataset.status = status;
        li.querySelector('.boot-sys-state').textContent = STATUS_TEXT[status] ?? status;
      }
    },
    skip: reveal,
  };
}
