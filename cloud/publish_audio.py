from concurrent.futures import ThreadPoolExecutor, as_completed
from hashlib import sha256
import json
from pathlib import Path
import secrets
import sys
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
RUNTIME = ROOT / ".runtime"
ACCESS = RUNTIME / "cloud-access.json"
DATA = ROOT / ".studio"
LOCAL = "http://127.0.0.1:38471"


def key_file():
    RUNTIME.mkdir(exist_ok=True)
    if not ACCESS.exists():
        payload = {label: secrets.token_hex(32) for label in ("read", "write")}
        with ACCESS.open("x", encoding="utf-8") as file:
            json.dump(payload, file, indent=2)
    return json.loads(ACCESS.read_text(encoding="utf-8"))


def request(url, data=None, method=None, headers=None, timeout=600):
    for attempt in range(5):
        if hasattr(data, "seek"):
            data.seek(0)
        try:
            return urlopen(Request(url, data=data, method=method, headers=headers or {}), timeout=timeout)
        except HTTPError as error:
            status = error.code
            error.close()
            if status not in {408, 425, 429, 500, 502, 503, 504} or attempt == 4:
                raise RuntimeError(f"Il servizio cloud ha risposto con HTTP {status}.") from None
        except (URLError, TimeoutError, OSError):
            if attempt == 4:
                raise RuntimeError("Il servizio cloud non è raggiungibile.") from None
        time.sleep(2 ** attempt)


def frame_offset(chapter):
    head = 0
    if chapter.startswith(b"ID3"):
        for byte in chapter[6:10]:
            head = (head << 7) + byte
        head += 10 + (10 if chapter[5] & 16 else 0)
    header = int.from_bytes(chapter[head:head + 4], "big")
    if header >> 21 != 0x7FF or (header >> 17) & 3 != 1:
        raise ValueError("È stato trovato un file che non è un MP3 Layer III.")
    version = (header >> 19) & 3
    rates = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0] if version == 3 else [
        0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0,
    ]
    rate = rates[(header >> 12) & 15]
    index = (header >> 10) & 3
    if not rate or index == 3 or version == 1:
        raise ValueError("MP3 con indice bitrate o frequenza inatteso.")
    sample_rate = (44100, 48000, 32000)[index] // {0: 4, 2: 2, 3: 1}[version]
    frame = (144000 if version == 3 else 72000) * rate // sample_rate + ((header >> 9) & 1)
    if b"Info" in chapter[head:head + frame] or b"Xing" in chapter[head:head + frame]:
        head += frame
    return head


def local_json(path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    with request(LOCAL + path, data, headers={"X-Audio-Studio": "1", "Content-Type": "application/json"}, timeout=15) as response:
        return json.load(response)


def inventory(document_ids=None, voice=None):
    original = local_json("/api/documents")
    if document_ids is not None:
        original = [entry for entry in original if entry["id"] in document_ids]
        if {entry["id"] for entry in original} != document_ids:
            raise ValueError("Sul PC mancano documenti della biblioteca iPhone.")
    if not original:
        raise ValueError("La biblioteca del PC è vuota.")
    documents, files = [], {}
    for entry in original:
        doc = {field: entry[field] for field in ("id", "title", "kind", "subject", "extension", "order") if field in entry}
        if entry.get("collection"):
            doc["collection"] = entry["collection"]
        doc["versions"] = {}
        for mode, version in entry["versions"].items():
            if voice is not None and (version.get("job") or version.get("voice") != voice):
                continue
            if version["status"] != "ready":
                raise ValueError("Completa la conversione sul PC prima di sincronizzare la biblioteca.")
            revision = version["revision"]
            directory = DATA / entry["id"] / revision
            path = directory / "complete.mp3"
            complete = path.read_bytes()
            if len(complete) > 50_000_000:
                raise ValueError("Un MP3 supera il limite di Supabase Storage.")
            cloud_path = f"{entry['id']}/{revision}.mp3"
            files[cloud_path] = path
            tracks, cursor = [], 0
            for track in version["tracks"]:
                chapter = (directory / track["file"]).read_bytes()
                audio = chapter[frame_offset(chapter):]
                start = complete.find(audio[:512], cursor)
                stop = start + len(audio)
                if start < 0 or complete[start:stop] != audio:
                    raise ValueError(f"Intervallo audio non verificabile in {entry['title']}.")
                tracks.append({
                    "id": track["id"], "title": track["title"], "duration": track["duration"],
                    "offset": start, "bytes": len(audio),
                })
                cursor = stop
            doc["versions"][mode] = {
                "revision": revision, "duration": version["duration"], "status": "ready", "voice": version["voice"],
                "tracks": tracks, "cloud_path": cloud_path, "bytes": len(complete),
            }
        documents.append(doc)
    return {"documents": documents}, files


def check_endpoint(endpoint):
    parsed = urlsplit(endpoint)
    if (parsed.scheme != "https" or parsed.username or parsed.password or parsed.query or parsed.fragment
            or not parsed.hostname or not parsed.hostname.endswith(".supabase.co")):
        raise ValueError("Endpoint Supabase non valido.")
    return parsed


def publish(endpoint, workers=12, already_uploaded=None, *, payload=None, merge_catalog=None):
    parsed = check_endpoint(endpoint)
    catalog, files = payload if payload is not None else inventory()
    print(f"{len(catalog['documents'])} documenti, {len(files)} MP3, {sum(f.stat().st_size for f in files.values()):,} byte.", flush=True)
    remaining = {
        path: file for path, file in files.items()
        if not already_uploaded or already_uploaded.get(path) != file.stat().st_size
    }
    done = len(files) - len(remaining)
    if done:
        print(f"MP3 già verificati nell’archivio: {done}/{len(files)}", flush=True)
    header = {"X-Studio-Key": key_file()["write"], "Content-Type": "application/json"}

    def send(path, file):
        message = json.dumps({"path": path}).encode()
        with request(endpoint + "/upload", message, headers=header) as response:
            destination = json.load(response)["url"]
        if urlsplit(destination).netloc != parsed.netloc:
            raise RuntimeError("Destinazione di archiviazione inattesa.")
        if isinstance(file, Path):
            with file.open("rb") as stream:
                upload_headers = {"Content-Type": "audio/mpeg", "Content-Length": str(file.stat().st_size)}
                with request(destination, stream, "PUT", upload_headers):
                    pass
        else:
            with request(destination, file, "PUT", {"Content-Type": "application/json"}):
                pass

    with ThreadPoolExecutor(max_workers=workers) as pool:
        jobs = [pool.submit(send, path, file) for path, file in remaining.items()]
        for count, future in enumerate(as_completed(jobs), start=done + 1):
            future.result()
            if count % 5 == 0 or count == len(files):
                print(f"MP3 caricati: {count}/{len(files)}", flush=True)
    if merge_catalog:
        catalog = merge_catalog(catalog)
    send("catalog.json", json.dumps(catalog, ensure_ascii=False).encode())
    print("Catalogo cloud pubblicato nell’archivio privato.", flush=True)


def sync_voice(endpoint):
    check_endpoint(endpoint)
    if not ACCESS.is_file():
        raise ValueError("Apri la cartella originale di AUDIO STUDIO AI sul PC. Mancano le credenziali cloud locali.")
    health = local_json("/api/health")
    if health.get("voice_sync") != "orus":
        raise ValueError("Riavvia il servizio AUDIO STUDIO AI con la versione aggiornata.")
    header = {"X-Studio-Key": key_file()["read"], "Content-Type": "application/json"}

    def cloud_json(action, body=None):
        data = json.dumps(body or {}).encode()
        with request(endpoint + "/" + action, data, headers=header, timeout=30) as response:
            return json.load(response)

    voice = "orus"
    settings = local_json("/api/voices")
    if not health.get("gemini") and not cloud_json("google-settings").get("configured"):
        raise ValueError("Aggiungi una chiave Gemini nell’Assistente AI su iPhone o sul PC.")
    if settings["paused"]:
        raise ValueError("Riprendi la coda da Impostazioni voce sul PC.")
    remote = cloud_json("catalog")["documents"]
    document_ids = {doc["id"] for doc in remote}
    if not document_ids:
        raise ValueError("La biblioteca iPhone è vuota.")

    def local_documents():
        return {doc["id"]: doc for doc in local_json("/api/documents") if doc["id"] in document_ids}

    local = local_documents()
    if set(local) != document_ids:
        raise ValueError("Sul PC mancano documenti della biblioteca iPhone.")
    pending = [doc for doc in remote if any(version.get("voice") != voice for version in doc["versions"].values())]
    ready = [local[doc["id"]]["versions"][mode] for doc in pending for mode in doc["versions"]]
    if any(not entry.get("revision") for entry in ready):
        raise ValueError("Completa prima l’integrale e la sintesi dei documenti sul PC.")
    if any(entry.get("job") for entry in ready):
        raise ValueError("Attendi il completamento della coda sul PC prima di sincronizzare.")
    def merge_catalog(update):
        latest = cloud_json("catalog")["documents"]
        replacements = {doc["id"]: doc["versions"] for doc in update["documents"]}
        if not replacements.keys() <= {doc["id"] for doc in latest}:
            raise ValueError("La biblioteca online è cambiata durante la sincronizzazione.")
        for doc in latest:
            doc["versions"].update(replacements.get(doc["id"], {}))
        return {"documents": latest}

    uploaded = {version["cloud_path"]: version["bytes"] for doc in remote for version in doc["versions"].values()}
    for index, doc in enumerate(pending, start=1):
        key = doc["id"]
        print(f"Orus · Documento {index}/{len(pending)}. Lascia acceso il PC.", flush=True)
        local_json("/api/regenerate", {"id": key, "voice": voice})
        while True:
            current = local_documents()[key]["versions"]
            if not any(entry.get("job") for entry in current.values()):
                break
            if local_json("/api/voices")["paused"]:
                raise ValueError("La coda è in pausa. Riprendila dal PC e poi rilancia la sincronizzazione.")
            time.sleep(5)
        payload = inventory({key}, voice)
        converted = payload[0]["documents"][0]["versions"]
        if converted:
            publish(endpoint, already_uploaded=uploaded, payload=payload, merge_catalog=merge_catalog)
        missing = [current[mode] for mode in doc["versions"] if mode not in converted]
        if missing:
            errors = [entry["error"] for entry in missing if entry.get("error")]
            raise ValueError(errors[0] if errors else "Rigenerazione incompleta. Rilancia la sincronizzazione.")
    print("Gli audio della biblioteca iPhone sono aggiornati con Orus.", flush=True)


if __name__ == "__main__":
    if sys.argv[1:] == ["--hashes"]:
        print(json.dumps({label: sha256(value.encode()).hexdigest() for label, value in key_file().items()}))
    elif sys.argv[1:] == ["--check"]:
        catalog, files = inventory()
        print(f"{len(catalog['documents'])} documenti, {len(files)} MP3. Intervalli dei capitoli verificati.")
    elif len(sys.argv) == 3 and sys.argv[1] == "--sync-voice":
        try:
            sync_voice(sys.argv[2].rstrip("/"))
        except (ValueError, RuntimeError, FileNotFoundError) as error:
            raise SystemExit(str(error)) from None
    elif len(sys.argv) in (2, 4):
        uploaded = json.loads(Path(sys.argv[2]).read_text(encoding="utf-8-sig")) if len(sys.argv) == 4 else None
        workers = max(1, min(20, int(sys.argv[3]))) if len(sys.argv) == 4 else 12
        publish(sys.argv[1].rstrip("/"), workers, uploaded)
    else:
        raise SystemExit("Uso: publish_audio.py <endpoint> | --sync-voice <endpoint> | --check | --hashes")
