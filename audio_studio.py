from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import io
import json
import mimetypes
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import sys
import threading
import time
from urllib.parse import quote, unquote, urlsplit
from zipfile import BadZipFile, ZipFile

import google_ai
import voice_studio
from studio_media import extract, prepare, render, join_audio, voices

ROOT = Path(__file__).resolve().parent
PUBLIC = ROOT / "web"
DATA = Path(os.environ.get("AUDIO_STUDIO_DATA", ROOT / ".studio")).resolve()
LIMIT = 100 * 1024 * 1024
FORMATS = {".docx", ".pdf", ".pptx", ".txt", ".png", ".jpg", ".jpeg", ".webp"}
REVIEW_FOLDER = "RIPASSO GENERALE"
FOLDERS = {
    "CARTELLE CONCORSI GUIDE": {".docx"},
    "MAPPE MENTALI PDF": {".pdf"},
    "POWER POINT": {".pptx"},
    REVIEW_FOLDER: {".docx", ".pdf", ".pptx"},
}
KEY = r"[a-f0-9]{64}"
LOCK = threading.RLock()
WORK = ThreadPoolExecutor(max_workers=max(1, min(6, (os.cpu_count() or 2) - 2)))
PHASES = {"queued", "extracting", "preparing", "rendering"}
VERSIONS = {"full": "Integrale", "summary": "Sintesi"}
AUDIO_RECIPE = 4
ACTIVE = set()
RUN_QUEUE = threading.Event()
RUN_QUEUE.set()
SOURCE_LOCKS = tuple(threading.Lock() for _ in range(32))
STATIC = {
    "/": "index.html", "/app.js": "app.js", "/style.css": "style.css",
    "/manifest.webmanifest": "manifest.webmanifest", "/sw.js": "sw.js",
    "/icon.svg": "icon.svg", "/icon-180.png": "icon-180.png",
    "/icon-192.png": "icon-192.png", "/icon-512.png": "icon-512.png",
}

for line in (ROOT / ".env").read_text(encoding="utf-8-sig").splitlines() if (ROOT / ".env").is_file() else []:
    name, separator, value = line.partition("=")
    if separator and name.strip().startswith("GEMINI_"):
        os.environ.setdefault(name.strip(), value.strip().strip("\"'"))


def doc_dir(key):
    return DATA / key


def empty_version():
    return {"status": "imported", "progress": 0, "tracks": [], "duration": 0, "position": None}


def load(key):
    path = doc_dir(key) / "document.json"
    if not path.is_file():
        raise FileNotFoundError("Documento non trovato.")
    document = json.loads(path.read_text(encoding="utf-8"))
    if "versions" not in document:
        document["versions"] = {mode: empty_version() for mode in VERSIONS}
        mode = document.get("actual_mode") or document.get("mode")
        if mode not in VERSIONS:
            mode = "summary" if document.get("use_ai") and document["kind"] in {"PowerPoint", "Mappa mentale", "Immagine"} else "full"
        previous = document["versions"][mode]
        for field in ("status", "progress", "tracks", "duration", "position", "voice", "use_ai", "revision", "error", "warning"):
            if field in document:
                previous[field] = document.pop(field)
        document.pop("mode", None)
        document.pop("actual_mode", None)
    return document


def store(document):
    path = doc_dir(document["id"]) / "document.json"
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(document, ensure_ascii=False), encoding="utf-8")
    for attempt in range(8):
        try:
            temporary.replace(path)
            break
        except PermissionError:
            if attempt == 7:
                raise
            time.sleep(0.015 * (attempt + 1))


def change_version(key, mode, **updates):
    with LOCK:
        document = load(key)
        document["versions"][mode].update(updates)
        store(document)
        return document


def documents():
    with LOCK:
        DATA.mkdir(parents=True, exist_ok=True)
        return sorted(
            (load(path.name) for path in DATA.iterdir() if re.fullmatch(KEY, path.name) and (path / "document.json").is_file()),
            key=lambda doc: (doc.get("order", 0), doc["title"].casefold()),
        )


def validate(name, content):
    extension = Path(name).suffix.lower()
    if extension not in FORMATS:
        raise ValueError(f"Formato non supportato: {extension or name}")
    if not content or len(content) > LIMIT:
        raise ValueError("Il file deve contenere dati e avere una dimensione massima di 100 MB.")
    if extension == ".pdf" and b"%PDF-" not in content[:1024]:
        raise ValueError("Il contenuto non corrisponde a un PDF.")
    if extension in {".docx", ".pptx"}:
        part = "word/document.xml" if extension == ".docx" else "ppt/presentation.xml"
        with ZipFile(io.BytesIO(content)) as archive:
            if part not in archive.namelist() or sum(i.file_size for i in archive.infolist()) > 8 * LIMIT:
                raise ValueError("Il contenuto non corrisponde al formato Office o supera il limite consentito.")
    signatures = {".png": b"\x89PNG\r\n\x1a\n", ".jpg": b"\xff\xd8", ".jpeg": b"\xff\xd8", ".webp": b"RIFF"}
    if extension in signatures and not content.startswith(signatures[extension]):
        raise ValueError("Il contenuto non corrisponde al formato dell'immagine.")
    if extension == ".webp" and content[8:12] != b"WEBP":
        raise ValueError("Il contenuto non corrisponde al formato WebP.")
    return extension


def add(name, content, *, auto=True, collection=None):
    name = PurePosixPath(name.replace("\\", "/")).name
    extension = validate(name, content)
    key = sha256(content).hexdigest()
    with LOCK:
        entry = doc_dir(key)
        if (entry / "document.json").is_file():
            document = load(key)
            if collection and document.get("collection") != collection:
                document["collection"] = collection
                store(document)
            return document, False
        entry.mkdir(parents=True, exist_ok=True)
        (entry / f"source{extension}").write_bytes(content)
        title = Path(name).stem.replace("_", " ")
        kind = {
            ".docx": "Guida Word", ".pptx": "PowerPoint", ".pdf": "PDF", ".txt": "Testo",
            ".png": "Immagine", ".jpg": "Immagine", ".jpeg": "Immagine", ".webp": "Immagine",
        }[extension]
        if extension == ".pdf" and re.search(r"mapp[ae]|schem[ai]", title, re.IGNORECASE):
            kind = "Mappa mentale"
        subject = re.split(r"\s+(?:Guida|Mappe|v\d+)\b", title, maxsplit=1, flags=re.IGNORECASE)[0]
        document = {
            "id": key, "title": title, "name": name, "extension": extension,
            "kind": kind, "subject": subject if re.match(r"\d{2} ", subject) else "",
            "versions": {mode: empty_version() for mode in VERSIONS}, "order": 0,
        }
        if collection:
            document["collection"] = collection
        store(document)
        if auto and os.environ.get("AUDIO_STUDIO_AUTO_CONVERT", "1") == "1":
            document = queue_missing(key)
        return document, True


def import_folders(*, auto=True):
    result = {"added": 0, "existing": 0, "errors": []}
    for folder, extensions in FOLDERS.items():
        collection = "review" if folder == REVIEW_FOLDER else None
        for path in sorted((ROOT / folder).glob("*")):
            if path.suffix.lower() not in extensions or not path.is_file() or path.is_symlink() or path.name.startswith("~$"):
                continue
            try:
                if path.stat().st_size > LIMIT:
                    raise ValueError("Il file supera il limite di 100 MB.")
                _, new = add(path.name, path.read_bytes(), auto=auto, collection=collection)
                result["added" if new else "existing"] += 1
            except (OSError, ValueError, BadZipFile) as error:
                result["errors"].append(f"{path.name}: {error}")
    return result


def import_zip(content):
    result = {"added": 0, "existing": 0, "errors": []}
    with ZipFile(io.BytesIO(content)) as archive:
        files = [item for item in archive.infolist() if not item.is_dir() and Path(item.filename).suffix.lower() in FORMATS]
        if not files or len(files) > 500 or sum(item.file_size for item in files) > 5 * LIMIT:
            raise ValueError("Lo ZIP deve contenere fino a 500 documenti supportati e 500 MB di dati estratti.")
        for item in files:
            try:
                if item.file_size > LIMIT:
                    raise ValueError("Il file supera il limite di 100 MB.")
                _, new = add(item.filename, archive.read(item))
                result["added" if new else "existing"] += 1
            except (OSError, ValueError, BadZipFile, RuntimeError) as error:
                result["errors"].append(f"{PurePosixPath(item.filename).name}: {error}")
    return result


def cached_source(path, document):
    cache = path.parent / "source-text-v3.json"
    with SOURCE_LOCKS[int(document["id"][:2], 16) % len(SOURCE_LOCKS)]:
        if cache.is_file():
            return json.loads(cache.read_text(encoding="utf-8"))
        result = extract(path, document["title"], "full", document["kind"], path.parent)
        temporary = cache.with_suffix(".tmp")
        temporary.write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
        temporary.replace(cache)
        return result


def convert(key, mode):
    folder = doc_dir(key)
    try:
        RUN_QUEUE.wait()
        document = load(key)
        version = document["versions"][mode]
        job = version["job"]
        previous = version.get("revision") if job["reuse"] else None
        ready = bool(version.get("revision"))
        options = {"mode": mode, "voice": job["voice"], "use_ai": job["use_ai"], "recipe": AUDIO_RECIPE}
        if previous:
            options["plan"] = version.get("plan_revision") or previous
        change_version(key, mode, status="ready" if ready else "extracting", progress=5)
        fingerprint = sha256(json.dumps(options, sort_keys=True).encode()).hexdigest()[:16]
        output = folder / fingerprint
        output.mkdir(exist_ok=True)
        plan_file = output / "sections.json"
        if plan_file.exists():
            plan = json.loads(plan_file.read_text(encoding="utf-8"))
        else:
            if previous:
                cached_plan = folder / previous / "sections.json"
                if not cached_plan.is_file():
                    raise ValueError("Il testo già preparato non è disponibile per questa versione.")
                plan = json.loads(cached_plan.read_text(encoding="utf-8"))
            else:
                source_path = folder / f"source{document['extension']}"
                source = None if options["use_ai"] else cached_source(source_path, document)

                def preparing():
                    change_version(key, mode, status="ready" if ready else "preparing", progress=12)

                plan = prepare(source_path, document | options, output, preparing, source=source)
            temporary = plan_file.with_suffix(".tmp")
            temporary.write_text(json.dumps(plan, ensure_ascii=False), encoding="utf-8")
            temporary.replace(plan_file)
        warnings = plan["warnings"]
        tracks = []
        for index, section in enumerate(plan["sections"], start=1):
            RUN_QUEUE.wait()
            change_version(key, mode, status="ready" if ready else "rendering",
                           progress=20 + round(75 * (index - 1) / len(plan["sections"])))
            filename = f"track-{index}.mp3"
            duration_path = output / f"track-{index}.duration"
            if (output / filename).is_file() and duration_path.is_file():
                duration = float(duration_path.read_text(encoding="ascii"))
            else:
                duration = render(section["text"], options["voice"], output / filename, checkpoint=RUN_QUEUE.wait)
                duration_path.write_text(str(duration), encoding="ascii")
            tracks.append({"id": index, "title": section["title"], "file": filename, "duration": duration})
        RUN_QUEUE.wait()
        if not (output / "complete.mp3").is_file():
            join_audio(output, [track["file"] for track in tracks])
        with LOCK:
            document = load(key)
            live = document["versions"][mode]
            history = live.get("history", {})
            if live.get("revision") and live["revision"] != fingerprint:
                history[live["revision"]] = {"tracks": live["tracks"]}
            history.pop(fingerprint, None)
            if previous:
                titles = {track["id"]: track["title"] for track in live["tracks"]}
                for track in tracks:
                    track["title"] = titles.get(track["id"], track["title"])
            live.update(
                status="ready", progress=100, tracks=tracks, revision=fingerprint, history=history,
                duration=sum(track["duration"] for track in tracks), recipe=AUDIO_RECIPE,
                voice=options["voice"], use_ai=options["use_ai"], plan_revision=options.get("plan", fingerprint),
                warning=" ".join(warnings), error="", job=None,
            )
            store(document)
    except Exception as error:
        with LOCK:
            ready = bool(load(key)["versions"][mode].get("revision"))
            change_version(
                key, mode, status="ready" if ready else "error", progress=100 if ready else 0,
                job=None, error=str(error) or "Elaborazione interrotta. Riprova.",
            )
    finally:
        with LOCK:
            ACTIVE.discard((key, mode))


def preferred_voice():
    return voice_studio.preferences()["voice"]


def enqueue(key, mode, voice, use_ai, *, reuse=False):
    with LOCK:
        if mode not in VERSIONS or voice not in voices() or not isinstance(use_ai, bool):
            raise ValueError("Seleziona una voce disponibile in Impostazioni voce.")
        document = load(key)
        version = document["versions"][mode]
        if (key, mode) in ACTIVE:
            return document
        if reuse and (not version.get("revision") or version.get("voice") == voice and version.get("recipe") == AUDIO_RECIPE):
            return document
        job = {"voice": voice, "use_ai": use_ai and mode == "summary", "reuse": reuse}
        status = "ready" if version.get("revision") else "queued"
        document = change_version(key, mode, status=status, job=job, error="", progress=0)
        ACTIVE.add((key, mode))
        WORK.submit(convert, key, mode)
        return document


def queue_missing(key):
    with LOCK:
        document = load(key)
        default = preferred_voice()
        available = voices()
        for mode, version in document["versions"].items():
            job = version.get("job")
            if job and job["voice"] in available:
                document = enqueue(key, mode, job["voice"], job["use_ai"], reuse=job["reuse"])
            elif job:
                status = "ready" if version.get("revision") else "error"
                document = change_version(key, mode, job=None, status=status,
                                          error="La voce in coda non è disponibile. Scegline un’altra.")
            elif not version.get("revision") and default in available and version["status"] in PHASES | {"imported"}:
                document = enqueue(key, mode, default, version.get("use_ai", False))
        return document


def clean_label(value, limit=180):
    if not isinstance(value, str) or not value.strip() or len(value) > limit:
        raise ValueError("Inserisci un nome valido.")
    return value.strip()


def update(key, body):
    with LOCK:
        document = load(key)
        if "title" in body:
            document["title"] = clean_label(body["title"])
        if "subject" in body:
            document["subject"] = clean_label(body["subject"]) if body["subject"] else ""
        if "order" in body:
            document["order"] = int(body["order"])
        mode = body.get("mode", "full")
        if mode not in VERSIONS:
            raise ValueError("Versione audio non valida.")
        version = document["versions"][mode]
        if "track_title" in body:
            for track in version["tracks"]:
                if track["id"] == body.get("track"):
                    track["title"] = clean_label(body["track_title"])
                    break
        if "position" in body:
            position = body["position"]
            track = next((track for track in version["tracks"] if track["id"] == position.get("track")), None)
            if position.get("track") == 0 or track:
                maximum = track["duration"] if track else version["duration"]
                version["position"] = {
                    "track": position["track"], "time": min(max(float(position["time"]), 0), maximum),
                    "saved": time.time(),
                }
        store(document)
        return document


class StudioHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *_):
        pass

    def send_data(self, status, content=b"", content_type="application/json; charset=utf-8", headers=None):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(content)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("Content-Security-Policy", "default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; style-src 'self'; frame-ancestors 'none'")
        for name, value in (headers or {}).items():
            self.send_header(name, value)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(content)

    def json(self, result, status=HTTPStatus.OK):
        self.send_data(status, json.dumps(result, ensure_ascii=False).encode("utf-8"))

    def read_body(self, maximum):
        length = int(self.headers.get("Content-Length", "0"))
        if not 0 < length <= maximum:
            raise ValueError("Il caricamento è vuoto o supera la dimensione consentita.")
        return self.rfile.read(length)

    def authorized(self):
        port = self.server.server_port
        if self.headers.get("Host") not in {f"127.0.0.1:{port}", f"localhost:{port}"}:
            return False
        if self.headers.get("Sec-Fetch-Site") == "cross-site":
            return False
        origin = self.headers.get("Origin")
        if origin and origin != f"http://{self.headers['Host']}":
            return False
        return self.command in {"GET", "HEAD"} or self.headers.get("X-Audio-Studio") == "1"

    def media(self, key, revision, track_id, download):
        with LOCK:
            document = load(key)
            selected = next((
                (mode, value if value.get("revision") == revision else value["history"][revision])
                for mode, value in document["versions"].items()
                if value.get("revision") == revision or revision in value.get("history", {})
            ), None)
            if selected is None:
                raise FileNotFoundError("Versione dell'audio non trovata.")
            mode, version = selected
            track = next((track for track in version["tracks"] if track["id"] == track_id), None)
            if track_id and not track:
                raise FileNotFoundError("Traccia non trovata.")
            title = f"{track['title'] if track else document['title']} - {VERSIONS[mode]}"
            file = doc_dir(key) / revision / (track["file"] if track else "complete.mp3")
            stream = file.open("rb")
        with stream:
            size = os.fstat(stream.fileno()).st_size
            start, end = 0, size - 1
            status = HTTPStatus.OK
            header = self.headers.get("Range")
            if header:
                match = re.fullmatch(r"bytes=(\d*)-(\d*)", header)
                if match and match[1]:
                    start = int(match[1])
                    if match[2]:
                        end = min(int(match[2]), end)
                elif match and match[2] and int(match[2]):
                    start = max(0, size - int(match[2]))
                else:
                    start = size
                if start > end:
                    self.send_data(HTTPStatus.REQUESTED_RANGE_NOT_SATISFIABLE, headers={"Content-Range": f"bytes */{size}"})
                    return
                status = HTTPStatus.PARTIAL_CONTENT
            self.send_response(status)
            self.send_header("Content-Type", "audio/mpeg")
            self.send_header("Content-Length", str(end - start + 1))
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Cache-Control", "private, no-store")
            self.send_header("Cross-Origin-Resource-Policy", "same-origin")
            if header:
                self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
            if download:
                self.send_header("Content-Disposition", f"attachment; filename*=UTF-8''{quote(title, safe='')}.mp3")
            self.end_headers()
            if self.command != "HEAD":
                stream.seek(start)
                remaining = end - start + 1
                while remaining:
                    chunk = stream.read(min(remaining, 64 * 1024))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    remaining -= len(chunk)

    def route(self):
        if not self.authorized():
            self.close_connection = True
            return self.json({"error": "Accesso non autorizzato."}, HTTPStatus.FORBIDDEN)
        url = urlsplit(self.path)
        path = url.path
        if self.command in {"GET", "HEAD"}:
            if path in STATIC:
                file = PUBLIC / STATIC[path]
                return self.send_data(HTTPStatus.OK, file.read_bytes(), mimetypes.guess_type(file)[0] or "application/octet-stream")
            if path == "/api/health":
                return self.json({
                    "ready": True, "voices": voices(),
                    "gemini": bool(google_ai.configured_key()),
                    "voice_sync": True,
                })
            if path == "/api/documents":
                return self.json(documents())
            if path == "/api/google-settings":
                return self.json({"configured": bool(google_ai.configured_key()), "model": google_ai.ASSISTANT_MODEL})
            if path == "/api/voices":
                return self.json(voice_studio.preferences() | {"samples": voice_studio.preview_list(), "voices": voices()})
            preview = re.fullmatch(r"/voice-preview/([a-z][a-z0-9-]{0,40})\.mp3", path)
            if preview and any(sample["id"] == preview[1] for sample in voice_studio.preview_list()):
                return self.send_data(HTTPStatus.OK, (voice_studio.PREVIEWS / (preview[1] + ".mp3")).read_bytes(), "audio/mpeg")
            match = re.fullmatch(rf"/media/({KEY})/([a-f0-9]{{16}})/(\d+)\.mp3", path)
            if match:
                return self.media(match[1], match[2], int(match[3]), url.query == "download=1")
        if self.command == "POST":
            if path in {"/api/google-settings", "/api/assistant", "/api/gemini-speech", "/api/voices", "/api/regenerate"}:
                body = json.loads(self.read_body(65536))
                if not isinstance(body, dict):
                    raise ValueError("Richiesta non valida.")
                if path == "/api/google-settings":
                    if "key" not in body:
                        raise ValueError("Chiave API mancante.")
                    return self.json(google_ai.save_key(body["key"]))
                if path == "/api/assistant":
                    return self.json(google_ai.assistant(body.get("messages")))
                if path == "/api/gemini-speech":
                    clip = google_ai.speech_clip(body.get("text"), body.get("voice"))
                    return self.send_data(HTTPStatus.OK, clip, "audio/wav")
                if path == "/api/voices":
                    if "voice" in body:
                        if body["voice"] not in voices():
                            raise ValueError("La voce scelta non è disponibile.")
                        voice_studio.save_preferences(voice=body["voice"])
                    if "paused" in body:
                        if not isinstance(body["paused"], bool):
                            raise ValueError("Stato della coda non valido.")
                        with LOCK:
                            voice_studio.save_preferences(paused=body["paused"])
                            if body["paused"]:
                                RUN_QUEUE.clear()
                            else:
                                RUN_QUEUE.set()
                    return self.json(voice_studio.preferences())
                voice = body.get("voice", preferred_voice())
                if not isinstance(voice, str) or voice not in voices():
                    raise ValueError("Seleziona una voce disponibile in Impostazioni voce.")
                if body.get("all") is True:
                    selected = documents()
                elif isinstance(body.get("id"), str) and re.fullmatch(KEY, body["id"]):
                    selected = [load(body["id"])]
                else:
                    raise ValueError("Seleziona un documento.")
                count = 0
                with LOCK:
                    for document in selected:
                        for mode, version in document["versions"].items():
                            if version.get("revision") and (document["id"], mode) not in ACTIVE:
                                updated = enqueue(document["id"], mode, voice, version.get("use_ai", False), reuse=True)
                                count += int(bool(updated["versions"][mode].get("job")))
                return self.json({"queued": count}, HTTPStatus.ACCEPTED)
            if path == "/api/import":
                return self.json(import_folders())
            if path == "/api/upload":
                name = unquote(self.headers.get("X-Filename", ""))
                content = self.read_body(LIMIT)
                if name.lower().endswith(".zip"):
                    return self.json(import_zip(content))
                document, new = add(name, content)
                return self.json({"document": document, "added": int(new), "existing": int(not new), "errors": []})
            match = re.fullmatch(rf"/api/documents/({KEY})/(convert|edit|delete)", path)
            if match:
                if match[2] == "delete":
                    with LOCK:
                        document = load(match[1])
                        if any((match[1], mode) in ACTIVE for mode in VERSIONS):
                            raise ValueError("Attendi la fine dell'elaborazione.")
                        target = doc_dir(match[1]).resolve(strict=True)
                        if target.parent != DATA or target.name != match[1]:
                            raise ValueError("Archivio locale del documento non valido.")
                        shutil.rmtree(target)
                    return self.json({"deleted": True})
                body = json.loads(self.read_body(8192))
                if not isinstance(body, dict):
                    raise ValueError("Richiesta non valida.")
                if match[2] == "convert":
                    voice = preferred_voice()
                    return self.json(enqueue(match[1], body.get("mode", "full"), voice, body.get("use_ai", False)), HTTPStatus.ACCEPTED)
                return self.json(update(match[1], body))
        self.json({"error": "Risorsa non trovata."}, HTTPStatus.NOT_FOUND)

    def handle_request(self):
        try:
            self.route()
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            return
        except FileNotFoundError:
            self.json({"error": "Risorsa non trovata."}, HTTPStatus.NOT_FOUND)
        except (ValueError, BadZipFile, KeyError, TypeError) as error:
            self.close_connection = True
            self.json({"error": str(error) or "Richiesta non valida."}, HTTPStatus.BAD_REQUEST)
        except OSError:
            self.close_connection = True
            self.json({"error": "Errore durante l'accesso ai file locali."}, HTTPStatus.INTERNAL_SERVER_ERROR)
        except RuntimeError as error:
            self.json({"error": str(error)}, HTTPStatus.BAD_GATEWAY)

    do_GET = handle_request
    do_HEAD = handle_request
    do_POST = handle_request


class StudioServer(ThreadingHTTPServer):
    def handle_error(self, request, client_address):
        if not isinstance(sys.exc_info()[1], (BrokenPipeError, ConnectionResetError, ConnectionAbortedError)):
            super().handle_error(request, client_address)


def main():
    port = int(os.environ.get("AUDIO_STUDIO_PORT", "38471"))
    with StudioServer(("127.0.0.1", port), StudioHandler) as server:
        if voice_studio.preferences()["paused"]:
            RUN_QUEUE.clear()
        if os.environ.get("AUDIO_STUDIO_IMPORT_ON_START", "1") == "1":
            import_folders(auto=False)
        if os.environ.get("AUDIO_STUDIO_AUTO_CONVERT", "1") == "1":
            for document in documents():
                queue_missing(document["id"])
        print(f"AUDIO STUDIO AI — http://127.0.0.1:{port}/", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            RUN_QUEUE.set()
            WORK.shutdown(wait=False, cancel_futures=True)


if __name__ == "__main__":
    main()
