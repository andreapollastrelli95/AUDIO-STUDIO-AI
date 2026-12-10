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


def inventory():
    with request(LOCAL + "/api/documents", timeout=15) as result:
        original = json.load(result)
    if not original:
        raise ValueError("La biblioteca del PC è vuota.")
    documents, files = [], {}
    for entry in original:
        doc = {field: entry[field] for field in ("id", "title", "kind", "subject", "extension", "order") if field in entry}
        if entry.get("collection"):
            doc["collection"] = entry["collection"]
        doc["versions"] = {}
        for mode, version in entry["versions"].items():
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


def publish(endpoint, workers=12, already_uploaded=None):
    parsed = urlsplit(endpoint)
    if parsed.scheme != "https" or not parsed.hostname or not parsed.hostname.endswith(".supabase.co"):
        raise ValueError("Endpoint Supabase non valido.")
    catalog, files = inventory()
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
    send("catalog.json", json.dumps(catalog, ensure_ascii=False).encode())
    print("Catalogo cloud pubblicato nell’archivio privato.", flush=True)


if __name__ == "__main__":
    if sys.argv[1:] == ["--hashes"]:
        print(json.dumps({label: sha256(value.encode()).hexdigest() for label, value in key_file().items()}))
    elif sys.argv[1:] == ["--check"]:
        catalog, files = inventory()
        print(f"{len(catalog['documents'])} documenti, {len(files)} MP3. Intervalli dei capitoli verificati.")
    elif len(sys.argv) in (2, 4):
        uploaded = json.loads(Path(sys.argv[2]).read_text(encoding="utf-8-sig")) if len(sys.argv) == 4 else None
        workers = max(1, min(20, int(sys.argv[3]))) if len(sys.argv) == 4 else 12
        publish(sys.argv[1].rstrip("/"), workers, uploaded)
    else:
        raise SystemExit("Uso: publish_audio.py <endpoint> | --check | --hashes")
