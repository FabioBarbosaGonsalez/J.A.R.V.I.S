"""Voz local (Piper): rotas, síntese e download da voz, sem carregar o modelo de verdade."""

import importlib.util
import io
import wave

import pytest

from app import tts


@pytest.fixture
def installed(monkeypatch):
    monkeypatch.setattr(tts, "installed", lambda: True)


def test_status_without_the_local_voice(client, monkeypatch):
    monkeypatch.setattr(tts, "installed", lambda: False)
    assert client.get("/api/tts/status").json() == {"available": False, "label": None}


def test_status_with_the_local_voice_starts_warming_up(client, monkeypatch, installed):
    warmed = []
    monkeypatch.setattr(tts, "warm_up", lambda: warmed.append(True))

    body = client.get("/api/tts/status").json()

    assert body == {"available": True, "label": tts.VOICE_LABEL}
    assert warmed == [True]


def test_speak_returns_wav(client, monkeypatch, installed):
    calls = []
    monkeypatch.setattr(tts, "synthesize", lambda text, rate: calls.append((text, rate)) or b"RIFF-audio")

    res = client.post("/api/tts", json={"text": "Olá, senhor.", "rate": 1.15})

    assert res.status_code == 200
    assert res.headers["content-type"] == "audio/wav"
    assert res.headers["cache-control"] == "no-store"
    assert res.content == b"RIFF-audio"
    assert calls == [("Olá, senhor.", 1.15)]


def test_speak_without_the_local_voice(client, monkeypatch):
    monkeypatch.setattr(tts, "installed", lambda: False)
    assert client.post("/api/tts", json={"text": "oi"}).status_code == 404


@pytest.mark.parametrize("body", [{"text": ""}, {"text": "oi", "rate": 5}, {"text": "x" * 1300}])
def test_speak_validates_the_request(client, installed, body):
    assert client.post("/api/tts", json=body).status_code == 422


def test_other_sites_cannot_use_the_voice(client, installed):
    res = client.post("/api/tts", json={"text": "oi"}, headers={"origin": "https://evil.example"})
    assert res.status_code == 403


def test_installed_needs_both_voice_files(monkeypatch, tmp_path):
    monkeypatch.setattr(tts, "VOICE_DIR", tmp_path)
    assert not tts.installed()
    (tmp_path / f"{tts.VOICE_NAME}.onnx").write_bytes(b"m")
    assert not tts.installed()
    (tmp_path / f"{tts.VOICE_NAME}.onnx.json").write_text("{}")
    # Com os dois arquivos, depende só de o Piper estar instalado
    assert tts.installed() is (importlib.util.find_spec("piper") is not None)


def test_synthesize_uses_the_rate(monkeypatch):
    pytest.importorskip("piper")
    seen = {}

    class FakeVoice:
        def synthesize_wav(self, text, wav_file, syn_config=None):
            seen["text"], seen["length_scale"] = text, syn_config.length_scale
            wav_file.setnchannels(1)
            wav_file.setsampwidth(2)
            wav_file.setframerate(22050)
            wav_file.writeframes(b"\x00\x00" * 100)

    monkeypatch.setattr(tts, "_load", lambda: FakeVoice())

    audio = tts.synthesize("  Olá,\n   senhor.  ", rate=1.25)

    assert seen == {"text": "Olá, senhor.", "length_scale": 0.8}
    with wave.open(io.BytesIO(audio)) as wav:
        assert wav.getframerate() == 22050 and wav.getnframes() == 100
    # Velocidade fora dos limites é contida
    tts.synthesize("oi", rate=9)
    assert seen["length_scale"] == 0.5


def test_download_voice(monkeypatch, tmp_path):
    requested = []

    def fake_urlopen(url, timeout):
        requested.append(url.rsplit("/", 1)[-1])
        return io.BytesIO(b"conteudo " + url.encode())

    monkeypatch.setattr(tts.urllib.request, "urlopen", fake_urlopen)

    model = tts.download_voice(tmp_path, "https://exemplo/voz")

    assert model == tmp_path / f"{tts.VOICE_NAME}.onnx"
    assert sorted(requested) == [f"{tts.VOICE_NAME}.onnx", f"{tts.VOICE_NAME}.onnx.json"]
    assert (tmp_path / f"{tts.VOICE_NAME}.onnx.json").read_bytes().startswith(b"conteudo")
    # Já baixada: não baixa de novo
    requested.clear()
    tts.download_voice(tmp_path, "https://exemplo/voz")
    assert requested == []
