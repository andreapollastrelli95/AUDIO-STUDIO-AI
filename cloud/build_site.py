"""Build the read-only GitHub Pages app in a directory outside the source tree."""
import json
from pathlib import Path
import shutil
import sys
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "web"
ASSETS = ("app.js", "style.css", "cloud.js", "cloud-worker.js", "icon.svg", "icon-180.png", "icon-192.png", "icon-512.png")


def build(destination, endpoint):
    url = urlsplit(endpoint)
    if url.scheme != "https" or not url.hostname or not url.hostname.endswith(".supabase.co"):
        raise ValueError("Endpoint Supabase non valido.")
    destination.mkdir(parents=True, exist_ok=True)
    for name in ASSETS:
        shutil.copyfile(WEB / name, destination / name)
    index = (WEB / "index.html").read_text(encoding="utf-8").replace('href="/', 'href="./').replace('src="/', 'src="./')
    index = index.replace(
        '<script defer src="./app.js"></script>',
        '<script defer src="./cloud-config.js"></script>\n'
        '  <script defer src="./cloud.js"></script>\n'
        '  <script defer src="./app.js"></script>',
    )
    manifest = json.loads((WEB / "manifest.webmanifest").read_text(encoding="utf-8"))
    for name in ("id", "start_url", "scope"):
        manifest[name] = "./"
    for icon in manifest["icons"]:
        icon["src"] = "." + icon["src"]
    worker = (WEB / "sw.js").read_text(encoding="utf-8").replace("const CLOUD_SITE = false;", "const CLOUD_SITE = true;")
    (destination / "index.html").write_text(index, encoding="utf-8")
    (destination / "manifest.webmanifest").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    (destination / "sw.js").write_text(worker, encoding="utf-8")
    (destination / "cloud-config.js").write_text("window.AudioStudioCloudEndpoint = " + json.dumps(endpoint) + ";\n", encoding="utf-8")
    (destination / ".nojekyll").touch()


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("Uso: build_site.py <directory> <endpoint Supabase>")
    build(Path(sys.argv[1]), sys.argv[2].rstrip("/"))
