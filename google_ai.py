from base64 import b64decode
import json
import io
import os
from pathlib import Path
import re
from threading import RLock
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
import wave

GOOGLE_API = "https://generativelanguage.googleapis.com/v1beta/models/"
ASSISTANT_MODEL = "gemini-3.1-flash-lite"
SPEECH_MODEL = "gemini-2.5-flash-preview-tts"
SPEECH_VOICES = ("Orus", "Charon", "Kore")
SYSTEM_PROMPT = (
    "Sei l'assistente di studio privato di AUDIO STUDIO AI. Rispondi in italiano, con chiarezza. "
    "Distingui fatti, interpretazioni e incertezze. Per domande giuridiche non inventare norme, "
    "date o citazioni. Precisa quando serve consultare una fonte ufficiale."
)
SPEECH_PROMPT = (
    "Leggi in italiano come un narratore professionista di audiolibri universitari. "
    "Usa un tono naturale e rilassato, dizione chiara, ritmo regolare e pause appropriate. "
    "Pronuncia soltanto il testo fra <lettura> e </lettura>, senza aggiungere, eliminare o modificare parole."
)
KEY_PATH = Path(__file__).resolve().parent / ".runtime" / "google-settings.json"
CLOUD_ACCESS = KEY_PATH.with_name("cloud-access.json")
CLOUD_ENDPOINT = "https://wfzrajatbmwprdynkpck.supabase.co/functions/v1/audio-studio-library"
KEY_LOCK = RLock()
KEY_PATTERN = re.compile(r"[A-Za-z0-9_-]{20,128}")


def configured_key():
    with KEY_LOCK:
        if KEY_PATH.is_file():
            return json.loads(KEY_PATH.read_text(encoding="utf-8")).get("key")
        return os.environ.get("GEMINI_API_KEY_PRIMARY") or os.environ.get("GEMINI_API_KEY") or None


def google_request(key, model, payload=None):
    if not key:
        raise ValueError("Aggiungi una chiave Google nell’Assistente AI.")
    path = GOOGLE_API + model + (":generateContent" if payload is not None else "")
    request = Request(path, data=json.dumps(payload).encode() if payload is not None else None, headers={
        "x-goog-api-key": key, "Content-Type": "application/json",
    })
    try:
        with urlopen(request, timeout=100 if payload is not None else 20) as response:
            return json.load(response)
    except HTTPError as error:
        status = error.code
        error.close()
        if status == 429:
            raise ValueError("Quota Google esaurita. Riprova dopo il ripristino.") from None
        if status in {400, 401, 403, 404}:
            raise ValueError(f"Google ha rifiutato la richiesta ({status}). Verifica la chiave e l’accesso al modello.") from None
        raise RuntimeError(f"Google Gemini non è disponibile ({status}).") from None
    except (URLError, TimeoutError):
        raise RuntimeError("Google Gemini non è raggiungibile.") from None


def save_key(value):
    if value is not None:
        if not isinstance(value, str) or not KEY_PATTERN.fullmatch(value.strip()):
            raise ValueError("Inserisci una chiave API Google valida.")
        value = value.strip()
        google_request(value, ASSISTANT_MODEL)
    with KEY_LOCK:
        KEY_PATH.parent.mkdir(exist_ok=True)
        temporary = KEY_PATH.with_suffix(".tmp")
        temporary.write_text(json.dumps({"key": value}), encoding="utf-8")
        temporary.replace(KEY_PATH)
    return {"configured": bool(value), "model": ASSISTANT_MODEL}


def assistant(messages):
    if not isinstance(messages, list) or not 1 <= len(messages) <= 9:
        raise ValueError("Inserisci una domanda per l’assistente.")
    contents = []
    remaining = 12000
    for message in messages:
        if not isinstance(message, dict) or message.get("role") not in {"user", "model"}:
            raise ValueError("Messaggio non valido.")
        text = message.get("text")
        if not isinstance(text, str) or not 1 <= len(text.strip()) <= 4000 or len(text) > remaining:
            raise ValueError("La conversazione è troppo lunga. Inizia una nuova chat.")
        remaining -= len(text)
        contents.append({"role": message["role"], "parts": [{"text": text.strip()}]})
    if contents[-1]["role"] != "user":
        raise ValueError("Inserisci una domanda per l’assistente.")
    result = google_request(configured_key(), ASSISTANT_MODEL, {
        "systemInstruction": {"parts": [{"text": SYSTEM_PROMPT}]},
        "contents": contents,
        "generationConfig": {"maxOutputTokens": 1600, "temperature": 0.3},
    })
    parts = (result.get("candidates") or [{}])[0].get("content", {}).get("parts", [])
    answer = "\n\n".join(part["text"].strip() for part in parts if part.get("text") and not part.get("thought"))
    if not answer:
        raise ValueError("L’assistente non ha restituito una risposta. Prova a riformulare la domanda.")
    return {"answer": answer}


def speech(text, voice="Orus"):
    key = configured_key()
    if not key and CLOUD_ACCESS.is_file():
        return cloud_speech(text, voice)
    result = google_request(key, SPEECH_MODEL, {
        "contents": [{"parts": [{"text": SPEECH_PROMPT + "\n\n<lettura>\n" + text + "\n</lettura>"}]}],
        "generationConfig": {
            "responseModalities": ["AUDIO"],
            "speechConfig": {"languageCode": "it-IT", "voiceConfig": {"prebuiltVoiceConfig": {"voiceName": voice}}},
        },
    })
    candidate = (result.get("candidates") or [{}])[0]
    if candidate.get("finishReason") == "MAX_TOKENS":
        raise ValueError("La lettura supera la durata disponibile. Prova con un testo più breve.")
    parts = candidate.get("content", {}).get("parts", [])
    for part in parts:
        data = part.get("inlineData", {})
        if data.get("data"):
            rate = re.search(r"\brate=(\d+)", data.get("mimeType", ""))
            return b64decode(data["data"]), int(rate[1]) if rate else 24000
    raise RuntimeError("Gemini non ha restituito audio.")


def cloud_speech(text, voice):
    read_key = json.loads(CLOUD_ACCESS.read_text(encoding="utf-8")).get("read", "")
    if not re.fullmatch(r"[a-f0-9]{64}", read_key):
        raise ValueError("Il codice della biblioteca cloud non è valido.")
    request = Request(CLOUD_ENDPOINT + "/gemini-speech", json.dumps({"text": text, "voice": voice}).encode(), {
        "X-Studio-Key": read_key, "Content-Type": "application/json",
    })
    try:
        with urlopen(request, timeout=85) as response:
            data = response.read()
        with wave.open(io.BytesIO(data), "rb") as stream:
            if stream.getnchannels() != 1 or stream.getsampwidth() != 2 or not stream.getnframes():
                raise wave.Error("Formato audio inatteso")
            return stream.readframes(stream.getnframes()), stream.getframerate()
    except HTTPError as error:
        with error:
            payload = error.read(4096)
        try:
            message = json.loads(payload).get("error")
        except (ValueError, AttributeError):
            message = None
        raise ValueError(message or f"Il servizio vocale cloud ha risposto con HTTP {error.code}.") from None
    except (URLError, TimeoutError):
        raise RuntimeError("Il servizio vocale cloud non è raggiungibile.") from None
    except (wave.Error, EOFError):
        raise RuntimeError("Il servizio vocale cloud ha restituito un audio non valido.") from None


def speech_clip(text, voice):
    if not isinstance(text, str) or not 1 <= len(text.strip()) <= 3000:
        raise ValueError("Inserisci da 1 a 3000 caratteri da leggere.")
    if not isinstance(voice, str) or voice not in SPEECH_VOICES:
        raise ValueError("Scegli una voce Gemini disponibile.")
    pcm, rate = speech(text.strip(), voice)
    if not pcm or len(pcm) % 2 or not 8000 <= rate <= 48000:
        raise RuntimeError("Gemini ha restituito un audio non valido.")
    output = io.BytesIO()
    with wave.open(output, "wb") as stream:
        stream.setparams((1, 2, rate, 0, "NONE", "not compressed"))
        stream.writeframes(pcm)
    return output.getvalue()
