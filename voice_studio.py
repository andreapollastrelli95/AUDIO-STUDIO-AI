import asyncio
from datetime import date
from functools import lru_cache
import json
from pathlib import Path
import re
import shutil
from tempfile import TemporaryDirectory
from threading import RLock
import wave

import google_ai

RUNTIME = Path(__file__).resolve().parent / ".runtime"
PREVIEWS = RUNTIME / "voice-tests"
SETTINGS = RUNTIME / "voice-settings.json"
MODELS = RUNTIME / "voices" / "kokoro"
DEFAULT = "orus"
SAMPLE_ID = re.compile(r"[a-z][a-z0-9-]{0,40}")
LOCK = RLock()
VOICE_LIST = {
    "giuseppe": ("Giuseppe · Microsoft Neural, ritmo narrativo", "edge", "it-IT-GiuseppeMultilingualNeural", "-5%", "-2Hz"),
    "diego": ("Diego · Microsoft Neural", "edge", "it-IT-DiegoNeural", "-5%", "-2Hz"),
    "orus": ("Orus · Google Gemini", "google", "Orus", "", ""),
    "nicola": ("Nicola · Kokoro (sul PC)", "kokoro", "im_nicola", "", ""),
    "giuseppe-originale": ("Giuseppe · Microsoft Neural, ritmo originale", "edge", "it-IT-GiuseppeMultilingualNeural", "+0%", "+0Hz"),
    "diego-originale": ("Diego · Microsoft Neural, ritmo originale", "edge", "it-IT-DiegoNeural", "+0%", "+0Hz"),
}
MONTHS = "gennaio febbraio marzo aprile maggio giugno luglio agosto settembre ottobre novembre dicembre".split()
ROMAN = {numeral: str(i) for i, numeral in enumerate(
    "I II III IV V VI VII VIII IX X XI XII XIII XIV XV XVI XVII XVIII XIX XX XXI XXII XXIII XXIV XXV".split(), 1
)}


def available_voices():
    return {DEFAULT: VOICE_LIST[DEFAULT][0]} if google_ai.configured_key() or google_ai.CLOUD_ACCESS.is_file() else {}


def preferences():
    with LOCK:
        saved = json.loads(SETTINGS.read_text(encoding="utf-8")) if SETTINGS.is_file() else {}
        return {"voice": DEFAULT, "paused": bool(saved.get("paused"))}


def save_preferences(**changes):
    with LOCK:
        settings = preferences() | changes
        SETTINGS.parent.mkdir(exist_ok=True)
        temporary = SETTINGS.with_suffix(".tmp")
        temporary.write_text(json.dumps(settings), encoding="utf-8")
        temporary.replace(SETTINGS)
        return settings


def preview_list():
    file = PREVIEWS / "samples.json"
    if not file.is_file():
        return []
    return [
        sample | {"url": "/voice-preview/" + sample["id"] + ".mp3"}
        for sample in json.loads(file.read_text(encoding="utf-8"))["samples"]
        if sample["id"] == DEFAULT and (PREVIEWS / (sample["id"] + ".mp3")).is_file()
    ]


def spoken_date(match):
    try:
        parsed = date(int(match[3]), int(match[2]), int(match[1]))
    except ValueError:
        return match[0]
    return f"{parsed.day} {MONTHS[parsed.month - 1]} {parsed.year}"


def pronunciation(text):
    text = re.sub(r"\b(\d{1,2})/(\d{1,2})/(\d{4})\b", spoken_date, text)
    text = re.sub(r"\b(Titolo|Parte|Libro|Capo|Sezione)\s+([IVXLCDM]+)\b",
                  lambda m: f"{m[1]} {ROMAN.get(m[2].upper(), m[2])}", text, flags=re.IGNORECASE)
    return re.sub(r"\bArtt\s*\.\s*(?=\d)", "articoli ", text, flags=re.IGNORECASE)


@lru_cache(maxsize=1)
def kokoro_engine():
    import espeakng_loader
    from kokoro_onnx import Kokoro
    from kokoro_onnx.config import EspeakConfig

    return Kokoro(
        str(MODELS / "kokoro-v1.0.int8.onnx"), str(MODELS / "voices-v1.0.bin"),
        espeak_config=EspeakConfig(espeakng_loader.get_library_path(), espeakng_loader.get_data_path()),
    )


def pcm_wave(path, pcm, samplerate):
    with wave.open(str(path), "wb") as stream:
        stream.setparams((1, 2, samplerate, 0, "NONE", "not compressed"))
        stream.writeframes(pcm)


def render_neural(text, key, output, bitrate="48k", checkpoint=lambda: None):
    from studio_media import ffmpeg, normalize, split_text

    _, engine, voice, rate, pitch = VOICE_LIST[key]
    narration = normalize(pronunciation(text))
    cache = output.with_name(output.stem + "-parts")
    if engine == "google":
        cache.mkdir(exist_ok=True)
    with TemporaryDirectory(prefix="audio-", dir=output.parent) as temp:
        folder = cache if engine == "google" else Path(temp)
        names = []
        limit = {"edge": 3000, "google": 850, "kokoro": 750}[engine]
        for index, fragment in enumerate(split_text(narration, limit)):
            checkpoint()
            name = f"segment-{index}.wav"
            target = folder / name
            if engine == "edge":
                import edge_tts

                source = folder / "stream.mp3"
                try:
                    asyncio.run(edge_tts.Communicate(fragment, voice, rate=rate, pitch=pitch).save(str(source)))
                except Exception:
                    raise RuntimeError("La voce Microsoft Neural non risponde. Riprova o scegli una voce disponibile.") from None
                ffmpeg(["-i", source.name, "-ar", "24000", "-ac", "1", name], folder)
            elif engine == "google":
                if not target.is_file():
                    pcm, sample_rate = google_ai.speech(fragment, voice)
                    if not pcm or len(pcm) % 2:
                        raise RuntimeError("Gemini ha restituito un audio non valido.")
                    temporary = target.with_suffix(".tmp")
                    pcm_wave(temporary, pcm, sample_rate)
                    temporary.replace(target)
            else:
                # eSpeak configuration is shared by the process.
                with LOCK:
                    samples, sample_rate = kokoro_engine().create(fragment, voice=voice, speed=0.95, lang="it")
                pcm_wave(target, (samples.clip(-1, 1) * 32767).astype("<i2").tobytes(), sample_rate)
            names.append(name)
        if not names:
            raise RuntimeError("Nessun testo da leggere.")
        duration = 0.0
        for name in names:
            with wave.open(str(folder / name), "rb") as stream:
                duration += stream.getnframes() / stream.getframerate()
        if duration == 0:
            raise RuntimeError("Il motore vocale non ha prodotto audio.")
        (folder / "join.txt").write_text("".join(f"file '{name}'\n" for name in names), encoding="ascii")
        ffmpeg(["-f", "concat", "-safe", "1", "-i", "join.txt", "-af",
                "loudnorm=I=-18:LRA=7:TP=-1.5", "-ar", "24000", "-ac", "1",
                "-codec:a", "libmp3lame", "-b:a", bitrate, "complete.mp3"], folder)
        (folder / "complete.mp3").replace(output)
        if engine == "google":
            shutil.rmtree(cache, ignore_errors=True)
        return duration
