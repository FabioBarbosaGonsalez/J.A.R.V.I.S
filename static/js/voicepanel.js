// Seletor de voz: escolher a voz, a velocidade e o tom, com teste na hora.
// A escolha fica salva neste navegador (ver voice.js).

import { h } from './dom.js';
import { LOCAL_VOICE } from './voice.js';

const $ = (id) => document.getElementById(id);
const fmt = (n) => `${Number(n).toFixed(2).replace('.', ',')}×`;

/**
 * @param voice  objeto de createVoice()
 * @param sample função que devolve a frase de teste
 * @param speak  função que fala com o núcleo reagindo (a mesma usada nas respostas)
 */
export function setupVoicePanel(voice, { sample, speak }) {
  const select = $('voice-select');
  const rate = $('voice-rate');
  const pitch = $('voice-pitch');
  const pitchField = $('voice-pitch-field');
  const note = $('voice-note');

  function render() {
    const s = voice.settings;
    const local = voice.localVoice;
    const browser = voice.browserVoices();

    const options = [h('option', { value: '' }, `Automática (${voice.autoVoiceLabel()})`)];
    if (local.available) {
      options.push(h('optgroup', { label: 'No computador (offline)' }, h('option', { value: LOCAL_VOICE }, local.label)));
    }
    const offline = browser.filter((v) => !v.online);
    const online = browser.filter((v) => v.online);
    if (offline.length) {
      options.push(h('optgroup', { label: 'Do Windows' }, offline.map((v) => h('option', { value: v.name }, v.label))));
    }
    if (online.length) {
      options.push(h('optgroup', { label: 'Do navegador (online)' }, online.map((v) => h('option', { value: v.name }, v.label))));
    }
    select.replaceChildren(...options);
    // Voz salva que sumiu (ex.: outro navegador): volta para a automática
    select.value = [...select.options].some((o) => o.value === s.voiceName) ? s.voiceName : '';

    rate.value = s.rate;
    pitch.value = s.pitch;
    $('voice-rate-out').textContent = fmt(s.rate);
    $('voice-pitch-out').textContent = fmt(s.pitch);

    // A voz local não tem ajuste de tom
    const usingLocal = voice.engine === 'local';
    pitch.disabled = usingLocal;
    pitchField.classList.toggle('is-disabled', usingLocal);

    const chosen = browser.find((v) => v.name === select.value);
    if (usingLocal) {
      note.textContent = 'Gerada no seu computador: o texto não sai daqui. O núcleo reage ao som de verdade.';
    } else if (chosen?.online || (!select.value && /online/.test(voice.autoVoiceLabel()))) {
      note.textContent = 'Vozes online soam mais naturais, mas o texto falado é enviado ao serviço do navegador.';
    } else if (!local.available) {
      note.textContent = 'Para uma voz masculina offline de melhor qualidade, instale a voz local (veja as instruções do projeto).';
    } else {
      note.textContent = '';
    }
  }

  select.addEventListener('change', () => voice.configure({ voiceName: select.value }));
  rate.addEventListener('input', () => voice.configure({ rate: Number(rate.value) }));
  pitch.addEventListener('input', () => voice.configure({ pitch: Number(pitch.value) }));
  $('voice-test').addEventListener('click', () => speak(sample()));
  $('voice-reset').addEventListener('click', () => voice.reset());

  voice.onChange(render);
  render();
}
