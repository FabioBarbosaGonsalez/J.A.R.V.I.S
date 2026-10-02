// Ponto de entrada da interface: liga núcleo, voz, conversa e painéis.

import { actionCard } from './actions.js';
import { AI_TIMEOUT_MS, getJSON, postJSON } from './api.js';
import { startBoot } from './boot.js';
import { createCore } from './core.js';
import { h } from './dom.js';
import { revealTitles, startFx } from './fx.js';
import { connectGoogle } from './google.js';
import { loadAll, loadPanel, panelData, refreshGooglePanels, repaintTimeSensitive } from './panels.js';
import { openPrivate, privateOpen } from './private.js';
import { typeText } from './typewriter.js';
import { createVoice } from './voice.js';
import { setupVoicePanel } from './voicepanel.js';

const STATE_LABELS = {
  idle: 'Em espera',
  listening: 'Ouvindo',
  thinking: 'Processando',
  speaking: 'Falando',
};
const MAX_MESSAGES = 40;

const $ = (selector) => document.querySelector(selector);
const ui = {
  core: createCore($('#core')),
  coreState: $('#core-state'),
  transcript: $('#transcript'),
  form: $('#composer'),
  input: $('#chat-input'),
  mic: $('#mic-btn'),
  voiceToggle: $('#voice-toggle'),
  hint: $('#voice-hint'),
  refreshAll: $('#refresh-all'),
};

let assistantName = 'J.A.R.V.I.S';
let address = ''; // como o assistente chama você (USER_NAME)
let refreshMs = 300_000;
let lastRefresh = 0;
let speakEnabled = readPref('speak', true);
let pushToTalk = false;
let interimMessage = null;
let busy = false;

// --- Preferências locais (só conveniência; pode falhar em janela anônima) ---

function readPref(key, fallback) {
  try {
    const value = localStorage.getItem(`hud.${key}`);
    return value === null ? fallback : JSON.parse(value);
  } catch {
    return fallback;
  }
}

function writePref(key, value) {
  try {
    localStorage.setItem(`hud.${key}`, JSON.stringify(value));
  } catch { /* sem armazenamento: tudo bem */ }
}

// --- Núcleo -------------------------------------------------------------------

function setCoreState(state) {
  ui.core.setState(state);
  ui.coreState.textContent = STATE_LABELS[state];
  document.body.dataset.state = state;
}

// --- Conversa -----------------------------------------------------------------

function appendToTranscript(node) {
  ui.transcript.append(node);
  while (ui.transcript.childElementCount > MAX_MESSAGES) ui.transcript.firstElementChild.remove();
  scrollTranscript();
}

function addMessage(role, text = '') {
  const who = role === 'user' ? 'Você' : role === 'ai' ? assistantName : 'Sistema';
  const paragraph = h('p', {}, text);
  appendToTranscript(h('div', { class: `msg msg-${role}` }, h('span', { class: 'msg-who' }, who), paragraph));
  return paragraph;
}

// O que os cartões de confirmação podem pedir à interface
const actionHooks = {
  refreshCalendar: () => {
    loadPanel('calendar', { force: true });
    loadPanel('briefing');
  },
  openPrivate: () => openPrivate(),
  connectGoogle: () => connectGoogle(refreshGooglePanels),
};

function scrollTranscript() {
  ui.transcript.scrollTop = ui.transcript.scrollHeight;
}

// Mantém a conversa rolada até o fim enquanto o texto é digitado
new MutationObserver(scrollTranscript).observe(ui.transcript, { childList: true, subtree: true, characterData: true });

/** Fala com o núcleo reagindo: volume real na voz local, palavras na voz do navegador. */
function speakWithCore(text) {
  voice.speak(text, {
    onStart: () => {
      setCoreState('speaking');
      ui.core.ping();
    },
    onBoundary: () => ui.core.pulse(0.45),
    onLevel: (value) => ui.core.audioLevel(value),
    onEnd: () => setCoreState('idle'),
  });
}

/** Mostra a resposta digitando e, se a voz estiver ligada, fala ao mesmo tempo. */
function respond(text, target = addMessage('ai')) {
  const typing = typeText(target, text, { cps: 45 });

  if (speakEnabled && voice.canSpeak) {
    speakWithCore(text);
    // Se nenhuma voz começar a falar (ex.: sem vozes pt-BR), não fica preso em "Processando"
    typing.then(() => {
      if (ui.core.state === 'thinking') setCoreState('idle');
    });
  } else {
    setCoreState('speaking');
    typing.then(() => setCoreState('idle'));
  }
}

async function ask(text) {
  const message = text.trim();
  if (!message || busy) return;
  busy = true;
  voice.stopSpeaking();
  addMessage('user', message);
  setCoreState('thinking');
  try {
    const { reply, notice, actions = [] } = await postJSON('/api/chat', { message }, { timeoutMs: AI_TIMEOUT_MS });
    // Ex.: cota da IA esgotada; a resposta veio das regras básicas
    if (notice) addMessage('system', notice);
    respond(reply);
    // Ações propostas pela IA: só são gravadas com o clique em Confirmar
    for (const card of actions) appendToTranscript(actionCard(card, actionHooks));
  } catch (err) {
    addMessage('system', `Não consegui responder agora. ${err.message}`);
    setCoreState('idle');
  } finally {
    busy = false;
  }
}

// --- Voz ----------------------------------------------------------------------

const voice = createVoice({
  onListenStart() {
    setCoreState('listening');
    ui.mic.setAttribute('aria-pressed', 'true');
  },
  onInterim(text) {
    if (!interimMessage) {
      interimMessage = addMessage('user');
      interimMessage.parentElement.classList.add('is-interim');
    }
    interimMessage.textContent = text || '…';
  },
  onListenEnd(text) {
    ui.mic.setAttribute('aria-pressed', 'false');
    pushToTalk = false;
    interimMessage?.parentElement.remove();
    interimMessage = null;
    if (text) ask(text);
    else if (ui.core.state === 'listening') setCoreState('idle');
  },
  onError(message) {
    addMessage('system', message);
  },
});

function startListening(continuous) {
  if (!voice.canListen) {
    addMessage('system', 'Reconhecimento de voz indisponível neste navegador. Use o Chrome ou o Edge.');
    return false;
  }
  voice.stopSpeaking();
  return voice.listen({ continuous });
}

function stopEverything() {
  voice.abortListening();
  voice.stopSpeaking();
  if (ui.core.state !== 'thinking') setCoreState('idle');
}

function updateVoiceToggle() {
  ui.voiceToggle.setAttribute('aria-pressed', String(speakEnabled));
  ui.voiceToggle.setAttribute('aria-label', `Respostas faladas: ${speakEnabled ? 'ligadas' : 'desligadas'}`);
  ui.voiceToggle.title = speakEnabled ? 'Desligar respostas faladas' : 'Ligar respostas faladas';
  ui.voiceToggle.querySelector('use').setAttribute('href', speakEnabled ? '#i-volume' : '#i-volume-off');
}

const isTypingTarget = (el) =>
  el instanceof HTMLElement && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));

// O Espaço vira "falar" em qualquer lugar, inclusive no campo de mensagem enquanto
// ele está vazio (depois de enviar, o foco continua lá). Com texto no campo, ou em
// outros campos, o Espaço volta a ser só um espaço.
const spaceTalks = (el) => !isTypingTarget(el) || (el === ui.input && ui.input.value.trim() === '');

// Segurar Espaço = falar (push-to-talk)
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    stopEverything();
    return;
  }
  if (privateOpen()) return; // com a carteira aberta, o Espaço não aciona o microfone
  if (event.code !== 'Space' || !spaceTalks(event.target) || event.ctrlKey || event.altKey || event.metaKey) return;
  event.preventDefault(); // não rolar a página, não digitar espaços nem "clicar" o botão focado
  if (event.repeat || pushToTalk || voice.listening) return;
  pushToTalk = startListening(true);
});

document.addEventListener('keyup', (event) => {
  if (event.code !== 'Space') return;
  if (pushToTalk) {
    event.preventDefault();
    voice.stopListening();
  } else if (!isTypingTarget(event.target)) {
    event.preventDefault();
  }
});

// Se a janela perder o foco com o Espaço apertado, o keyup nunca chega
window.addEventListener('blur', () => {
  if (pushToTalk) voice.stopListening();
});

// O núcleo também é um atalho: clique para falar (o botão do microfone continua sendo o acessível)
const coreCanvas = $('#core');
coreCanvas.addEventListener('pointerenter', () => ui.core.setHover(true));
coreCanvas.addEventListener('pointerleave', () => ui.core.setHover(false));
coreCanvas.addEventListener('click', () => {
  ui.core.ping();
  if (voice.listening) voice.stopListening();
  else startListening(false);
});

ui.mic.addEventListener('click', () => {
  if (voice.listening) voice.stopListening();
  else startListening(false); // clique: para sozinho quando você fica em silêncio
});

ui.voiceToggle.addEventListener('click', () => {
  speakEnabled = !speakEnabled;
  writePref('speak', speakEnabled);
  if (!speakEnabled) {
    voice.stopSpeaking();
    if (ui.core.state === 'speaking') setCoreState('idle');
  }
  updateVoiceToggle();
});

ui.form.addEventListener('submit', (event) => {
  event.preventDefault();
  const text = ui.input.value;
  ui.input.value = '';
  ask(text);
});

// --- Painéis ------------------------------------------------------------------

/** `force`: pedido manual, ignora o cache do servidor. A automática usa o cache. */
async function refreshAll({ force = false, onLoaded } = {}) {
  lastRefresh = Date.now();
  ui.refreshAll.classList.add('is-loading');
  await loadAll({ force, onLoaded });
  ui.refreshAll.classList.remove('is-loading');
}

document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const panel = button.closest('[data-panel]')?.dataset.panel;
  if (button.dataset.action === 'refresh' && panel) loadPanel(panel, { force: true });
  if (button.dataset.action === 'private') openPrivate();
  if (button.dataset.action === 'speak-briefing') {
    const briefing = panelData('briefing');
    if (!briefing) return;
    if (!voice.canSpeak) {
      addMessage('system', 'Este navegador não tem síntese de voz.');
      return;
    }
    speakWithCore(briefing.text);
  }
});

ui.refreshAll.addEventListener('click', () => refreshAll({ force: true }));

// Atualização automática; pausa com a aba escondida e recupera ao voltar
const MARKET_REFRESH_MS = 60_000;

function scheduleRefresh() {
  setInterval(() => {
    if (!document.hidden && Date.now() - lastRefresh >= refreshMs) refreshAll();
  }, 15_000);
  // Dólar "ao vivo": o painel Mercado atualiza a cada minuto. No servidor, só o
  // dólar é buscado de novo; as cotações seguem o cache de 30 minutos.
  setInterval(() => {
    if (!document.hidden) loadPanel('market');
  }, MARKET_REFRESH_MS);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && Date.now() - lastRefresh >= refreshMs) refreshAll();
  });
}

// --- Relógio ------------------------------------------------------------------

function tickClock() {
  const now = new Date();
  $('#clock-time').textContent = now.toLocaleTimeString('pt-BR');
  $('#clock-date').textContent = now.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
}

// --- Início -------------------------------------------------------------------

async function init() {
  // A abertura acompanha o carregamento real de cada sistema
  const boot = startBoot([
    ['calendar', 'Agenda'], ['email', 'E-mails'], ['canvas', 'Faculdade'], ['market', 'Mercado'], ['briefing', 'Briefing'],
  ]);
  startFx();
  tickClock();
  setInterval(tickClock, 1000);
  setInterval(repaintTimeSensitive, 60_000);
  updateVoiceToggle();
  setupVoicePanel(voice, {
    sample: () => `Olá${address ? `, ${address}` : ''}. ${assistantName} à sua disposição. Esta é a minha voz.`,
    speak: speakWithCore,
  });

  if (!voice.canListen) {
    ui.mic.disabled = true;
    ui.mic.title = 'Reconhecimento de voz indisponível neste navegador';
    ui.hint.textContent = 'Voz indisponível neste navegador. Use o Chrome ou o Edge para falar.';
  }

  try {
    const status = await getJSON('/api/status');
    assistantName = status.assistant_name;
    address = status.user_name;
    refreshMs = Math.max(30, status.refresh_seconds) * 1000;
    document.title = assistantName;
    $('#assistant-name').textContent = assistantName;
    $('#core-name').textContent = assistantName;
    $('#mode-badge').hidden = !status.demo_mode;
  } catch (err) {
    addMessage('system', err.message);
  }
  boot.greet(assistantName, address);

  // A saudação da conversa começa quando a abertura sai da frente
  boot.done.then(() => {
    revealTitles();
    ui.core.ping(); // o núcleo "liga"
    const hint = voice.canListen ? 'Pergunte algo ou segure Espaço para falar.' : 'Pergunte algo pelo campo de texto.';
    const toYou = address ? `, ${address}` : '';
    typeText(addMessage('ai'), `Sistemas online. À sua disposição${toYou}. ${hint}`, { cps: 45 });
  });

  await refreshAll({ onLoaded: boot.loaded });
  scheduleRefresh();
}

init();
