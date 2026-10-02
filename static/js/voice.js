// Voz: ouvir pelo navegador e falar pela voz local (Piper) ou pelas vozes do navegador.
//
// - Ouvir: SpeechRecognition. No Chrome e no Edge o áudio é enviado ao serviço
//   de reconhecimento do próprio navegador, então precisa de internet.
// - Falar, voz local: o servidor gera o áudio com o Piper, no próprio computador,
//   e ele toca pela Web Audio API. Um AnalyserNode mede o volume de verdade,
//   e o núcleo reage ao som (onLevel).
// - Falar, voz do navegador (plano B): speechSynthesis, com as vozes do Windows
//   ou do navegador. As vozes "online" (ex.: "Natural" do Edge) geram o áudio no
//   serviço da Microsoft ou do Google.
// - A escolha de voz, a velocidade e o tom ficam salvos neste navegador.

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const LANG = 'pt-BR';
const MAX_CHUNK = 180; // falamos em pedaços: o Chrome corta falas longas, e a voz local começa antes
const STORAGE_KEY = 'hud.voice';
export const LOCAL_VOICE = 'local'; // valor de voiceName para a voz do Piper
export const DEFAULT_SETTINGS = Object.freeze({ voiceName: '', rate: 1.15, pitch: 1 }); // '' = automática

// Vozes pt-BR masculinas e calmas, combinando com o tom de mordomo, em ordem de
// preferência: a neural do Edge e a instalada no Windows.
const PREFERRED_VOICES = [/antonio/i, /daniel/i];

const ERRORS = {
  'not-allowed': 'Permissão do microfone negada. Libere o microfone no cadeado da barra de endereço.',
  'service-not-allowed': 'O navegador bloqueou o reconhecimento de voz.',
  'no-speech': 'Não ouvi nada. Tente de novo, mais perto do microfone.',
  'audio-capture': 'Nenhum microfone encontrado.',
  network: 'O reconhecimento de voz do navegador precisa de internet.',
  'language-not-supported': 'O reconhecimento deste navegador não suporta pt-BR.',
};

/** Divide o texto em frases e junta as curtas, respeitando MAX_CHUNK. */
function splitForSpeech(text) {
  const sentences = text.match(/[^.!?;:]+[.!?;:]*/g) ?? [text];
  const chunks = [];
  let current = '';
  for (const raw of sentences) {
    const sentence = raw.trim();
    if (!sentence) continue;
    if ((current + ' ' + sentence).length > MAX_CHUNK && current) {
      chunks.push(current);
      current = sentence;
    } else {
      current = current ? `${current} ${sentence}` : sentence;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return { ...DEFAULT_SETTINGS, ...saved };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function saveSettings(settings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch { /* sem armazenamento (ex.: janela anônima): vale só nesta sessão */ }
}

/** "Microsoft Antonio Online (Natural) - Portuguese (Brazil)" -> "Antonio · Natural (online)" */
export function voiceLabel(v) {
  let name = v.name
    .replace(/^Microsoft\s+/i, '')
    .replace(/\s*-\s*Portuguese.*$/i, '')
    .replace(/\s*\(Natural\)/i, ' · Natural')
    .replace(/\s+Online/i, '')
    .trim();
  if (!v.localService) name += ' (online)';
  return name;
}

export function createVoice({ onListenStart, onInterim, onListenEnd, onError } = {}) {
  const canListen = Boolean(Recognition);
  const browserSpeech = 'speechSynthesis' in window;
  const listeners = new Set();

  let recognition = null;
  let finalText = '';
  let interimText = '';
  let settings = loadSettings();
  let local = { available: false, label: '' };
  let speakToken = 0;
  let audioCtx = null;
  let currentSource = null;

  const notify = () => listeners.forEach((fn) => fn());

  // --- Vozes ------------------------------------------------------------------------

  function browserVoices() {
    if (!browserSpeech) return [];
    return window.speechSynthesis.getVoices().filter((v) => v.lang?.replace('_', '-').toLowerCase().startsWith('pt'));
  }

  function autoBrowserVoice() {
    const all = browserVoices();
    const ptBR = all.filter((v) => v.lang.replace('_', '-').toLowerCase() === 'pt-br');
    const preferred = PREFERRED_VOICES.map((re) => ptBR.find((v) => re.test(v.name))).find(Boolean);
    return preferred
      || ptBR.find((v) => /natural|online/i.test(v.name)) // vozes neurais do Edge
      || ptBR.find((v) => /google/i.test(v.name))
      || ptBR[0] || all[0] || null;
  }

  function browserVoice() {
    return browserVoices().find((v) => v.name === settings.voiceName) || autoBrowserVoice();
  }

  /** Qual motor fala agora: 'local' (Piper) ou 'browser'. */
  function engine() {
    if (settings.voiceName === LOCAL_VOICE) return local.available ? 'local' : 'browser';
    if (settings.voiceName === '') return local.available ? 'local' : 'browser';
    return 'browser';
  }

  if (browserSpeech) window.speechSynthesis.addEventListener('voiceschanged', notify);

  // A voz local existe? (o servidor também já começa a aquecê-la)
  fetch('/api/tts/status', { headers: { Accept: 'application/json' } })
    .then((r) => (r.ok ? r.json() : null))
    .then((status) => {
      if (status?.available) {
        local = { available: true, label: status.label };
        notify();
      }
    })
    .catch(() => { /* servidor antigo ou fora do ar: fica só a voz do navegador */ });

  // --- Ouvir ------------------------------------------------------------------------

  function listen({ continuous = false } = {}) {
    if (!canListen || recognition) return false;
    finalText = '';
    interimText = '';

    recognition = new Recognition();
    recognition.lang = LANG;
    recognition.interimResults = true;
    recognition.continuous = continuous;
    recognition.maxAlternatives = 1;

    recognition.onstart = () => onListenStart?.();
    recognition.onresult = (event) => {
      finalText = '';
      interimText = '';
      for (const result of event.results) {
        if (result.isFinal) finalText += result[0].transcript;
        else interimText += result[0].transcript;
      }
      onInterim?.(`${finalText}${interimText}`.trim());
    };
    recognition.onerror = (event) => {
      if (event.error === 'aborted') return;
      onError?.(ERRORS[event.error] ?? `Erro no reconhecimento de voz (${event.error}).`);
    };
    recognition.onend = () => {
      recognition = null;
      // Se soltar a tecla antes do resultado final, aproveitamos o parcial.
      onListenEnd?.((finalText || interimText).trim());
    };

    try {
      recognition.start();
    } catch {
      recognition = null;
      onError?.('Não foi possível iniciar o microfone.');
      return false;
    }
    return true;
  }

  function stopListening() {
    recognition?.stop();
  }

  function abortListening() {
    if (!recognition) return;
    finalText = '';
    interimText = '';
    recognition.abort();
  }

  // --- Falar: voz do navegador ---------------------------------------------------------

  function speakBrowser(text, token, { onStart, onBoundary, onEnd }) {
    const synth = window.speechSynthesis;
    const wasBusy = synth.speaking || synth.pending;
    synth.cancel();

    const chunks = splitForSpeech(text);
    const voice = browserVoice();
    let index = 0;
    let started = false;

    const next = () => {
      if (token !== speakToken) return;
      if (index >= chunks.length) {
        onEnd?.();
        return;
      }
      const utterance = new SpeechSynthesisUtterance(chunks[index++]);
      utterance.lang = LANG;
      if (voice) utterance.voice = voice;
      utterance.rate = settings.rate;
      utterance.pitch = settings.pitch;
      utterance.onstart = () => {
        if (!started) {
          started = true;
          onStart?.();
        }
      };
      utterance.onboundary = (event) => {
        if (!event.name || event.name === 'word') onBoundary?.();
      };
      utterance.onend = next;
      utterance.onerror = (event) => {
        if (event.error === 'interrupted' || event.error === 'canceled') return;
        next();
      };
      synth.speak(utterance);
    };

    // O Chrome às vezes ignora um speak() logo após cancel(); um pequeno atraso resolve.
    if (wasBusy) setTimeout(next, 60);
    else next();
  }

  // --- Falar: voz local (Piper) --------------------------------------------------------

  async function fetchAudio(text) {
    const response = await fetch('/api/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, rate: settings.rate }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new Error(`voz local respondeu ${response.status}`);
    return audioCtx.decodeAudioData(await response.arrayBuffer());
  }

  function play(buffer, analyser, token, onLevel) {
    return new Promise((resolve) => {
      if (token !== speakToken) return resolve(false);
      const source = audioCtx.createBufferSource();
      source.buffer = buffer;
      source.connect(analyser);
      currentSource = source;
      const samples = new Uint8Array(analyser.fftSize);
      let raf = 0;
      const meter = () => {
        analyser.getByteTimeDomainData(samples);
        let sum = 0;
        for (const s of samples) sum += ((s - 128) / 128) ** 2;
        onLevel?.(Math.min(1, Math.sqrt(sum / samples.length) * 3.2));
        raf = requestAnimationFrame(meter);
      };
      source.onended = () => {
        cancelAnimationFrame(raf);
        onLevel?.(0);
        if (currentSource === source) currentSource = null;
        resolve(token === speakToken);
      };
      source.start();
      raf = requestAnimationFrame(meter);
    });
  }

  async function speakLocal(text, token, handlers) {
    audioCtx ??= new AudioContext();
    if (audioCtx.state === 'suspended') await audioCtx.resume();
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 1024;
    analyser.connect(audioCtx.destination);

    const chunks = splitForSpeech(text);
    // Enquanto um pedaço toca, o próximo já está sendo gerado
    let pending = fetchAudio(chunks[0]);
    for (let i = 0; i < chunks.length; i++) {
      const buffer = await pending;
      if (token !== speakToken) return;
      if (i + 1 < chunks.length) pending = fetchAudio(chunks[i + 1]);
      if (i === 0) handlers.onStart?.();
      if (!(await play(buffer, analyser, token, handlers.onLevel))) return;
    }
    handlers.onEnd?.();
  }

  /**
   * Fala o texto. Uma nova fala interrompe a anterior.
   * `onEnd` é chamado ao terminar naturalmente (não quando é interrompida).
   * `onLevel(0..1)`: volume real do áudio (só na voz local).
   */
  function speak(text, handlers = {}) {
    if (!text || (!browserSpeech && !local.available)) {
      handlers.onEnd?.();
      return;
    }
    stopSpeaking();
    const token = speakToken;
    if (engine() === 'local') {
      speakLocal(text, token, handlers).catch(() => {
        // Voz local falhou (ex.: servidor reiniciado): o navegador assume, se ainda for a vez desta fala
        if (token === speakToken && browserSpeech) speakBrowser(text, token, handlers);
        else if (token === speakToken) handlers.onEnd?.();
      });
    } else {
      speakBrowser(text, token, handlers);
    }
  }

  function stopSpeaking() {
    speakToken++;
    if (browserSpeech) window.speechSynthesis.cancel();
    try {
      currentSource?.stop();
    } catch { /* já tinha parado */ }
    currentSource = null;
  }

  return {
    canListen,
    get canSpeak() {
      return browserSpeech || local.available;
    },
    get listening() {
      return recognition !== null;
    },
    listen,
    stopListening,
    abortListening,
    speak,
    stopSpeaking,

    // Seletor de voz
    get settings() {
      return { ...settings };
    },
    configure(partial) {
      settings = { ...settings, ...partial };
      saveSettings(settings);
      notify();
    },
    reset() {
      settings = { ...DEFAULT_SETTINGS };
      saveSettings(settings);
      notify();
    },
    get localVoice() {
      return { ...local };
    },
    get engine() {
      return engine();
    },
    /** Vozes do navegador em português, com o nome de exibição. */
    browserVoices: () => browserVoices().map((v) => ({ name: v.name, label: voiceLabel(v), online: !v.localService })),
    /** Nome da voz do navegador que a opção "automática" usaria. */
    autoVoiceLabel() {
      if (local.available) return local.label;
      const v = autoBrowserVoice();
      return v ? voiceLabel(v) : 'nenhuma';
    },
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
