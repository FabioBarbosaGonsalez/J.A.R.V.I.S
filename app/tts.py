"""Voz local e offline com o Piper TTS (opcional).

- O texto vira áudio no próprio computador: nada é enviado a nenhum serviço.
- Voz padrão: "Faber", masculina e calma, em português do Brasil (qualidade
  média, cerca de 60 MB). Instale com `.\\voz.ps1 -Instalar`.
- Sem o Piper instalado ou sem a voz baixada, a rota diz que não está
  disponível e a interface continua com as vozes do navegador.
- Com o áudio de verdade no navegador, o núcleo reage ao som (Web Audio API).

Uso na linha de comando:
    python -m app.tts --baixar    baixa a voz, se faltar
"""

import argparse
import io
import logging
import shutil
import tempfile
import threading
import urllib.request
import wave
from pathlib import Path

from app.config import DATA_DIR

VOICE_NAME = "pt_BR-faber-medium"
VOICE_LABEL = "Faber (voz local, offline)"
VOICE_DIR = DATA_DIR / "vozes"
VOICE_URL = "https://huggingface.co/rhasspy/piper-voices/resolve/main/pt/pt_BR/faber/medium"
MAX_TEXT = 1200  # caracteres por pedido; a interface manda frase por frase

log = logging.getLogger(__name__)

_voice = None
_lock = threading.Lock()  # uma síntese por vez (o modelo não é thread-safe)


def model_path() -> Path:
    return VOICE_DIR / f"{VOICE_NAME}.onnx"


def installed() -> bool:
    """O Piper está instalado e a voz foi baixada?"""
    if not (model_path().exists() and model_path().with_suffix(".onnx.json").exists()):
        return False
    try:
        import piper  # noqa: F401
    except ImportError:
        return False
    return True


def _load():
    global _voice
    if _voice is None:
        from piper import PiperVoice

        _voice = PiperVoice.load(str(model_path()))
    return _voice


def warm_up() -> None:
    """Carrega a voz e sintetiza algo curto em segundo plano: a primeira fala leva segundos."""
    def run():
        try:
            synthesize("Olá.")
            log.info("Voz local pronta.")
        except Exception:
            log.exception("Não foi possível preparar a voz local")

    if installed() and _voice is None:
        threading.Thread(target=run, name="voz-local", daemon=True).start()


def synthesize(text: str, rate: float = 1.0) -> bytes:
    """WAV (mono, 22 kHz) com o texto falado. `rate` > 1 fala mais rápido."""
    from piper import SynthesisConfig

    text = " ".join(text.split())[:MAX_TEXT]
    rate = min(2.0, max(0.5, rate))
    buffer = io.BytesIO()
    with _lock:
        voice = _load()
        with wave.open(buffer, "wb") as wav:
            voice.synthesize_wav(text, wav, syn_config=SynthesisConfig(length_scale=1 / rate))
    return buffer.getvalue()


def download_voice(target_dir: Path = VOICE_DIR, base_url: str = VOICE_URL) -> Path:
    """Baixa o modelo da voz (.onnx e .onnx.json), se ainda não existir."""
    target_dir.mkdir(parents=True, exist_ok=True)
    for suffix in (".onnx.json", ".onnx"):
        target = target_dir / f"{VOICE_NAME}{suffix}"
        if target.exists():
            continue
        with tempfile.NamedTemporaryFile(dir=target_dir, delete=False) as tmp:
            with urllib.request.urlopen(f"{base_url}/{VOICE_NAME}{suffix}", timeout=60) as response:
                shutil.copyfileobj(response, tmp)
        Path(tmp.name).replace(target)
    return target_dir / f"{VOICE_NAME}.onnx"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Voz local (Piper TTS).")
    parser.add_argument("--baixar", action="store_true", help="baixa a voz, se faltar")
    args = parser.parse_args(argv)
    if args.baixar:
        print(f"Voz em {download_voice()}")
    print("Voz local disponível." if installed() else "Voz local indisponível (Piper ou voz faltando).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
