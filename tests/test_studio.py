from collections import Counter
import io
import json
import os
from pathlib import Path
import tempfile
import threading
import time
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen
import wave
from zipfile import ZipFile

import pymupdf

import audio_studio as studio
from cloud import publish_audio
import studio_media as media

SAMPLE = (
    "L'art. 117 Cost. distingue le competenze dello Stato e delle Regioni. "
    "Questo testo sintetico permette di verificare che la lettura rispetti "
    "l'ordine del testo e conservi tutta la frase fino alla fine."
)


def office(parts):
    buffer = io.BytesIO()
    with ZipFile(buffer, "w") as archive:
        for name, value in parts.items():
            archive.writestr(name, value)
    return buffer.getvalue()


def sample_docx():
    body = "".join(
        f'<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>{title}</w:t></w:r></w:p>'
        f'<w:p><w:r><w:t>{SAMPLE} {SAMPLE}</w:t></w:r></w:p>'
        for title in ("Prima parte", "Seconda parte")
    )
    return office({
        "word/document.xml": f'<w:document xmlns:w="{media.W[1:-1]}"><w:body>{body}</w:body></w:document>',
    })


def sample_slides():
    return office({
        "ppt/presentation.xml": f'<p:presentation xmlns:p="{media.P[1:-1]}" xmlns:r="{media.R[1:-1]}"><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst></p:presentation>',
        "ppt/_rels/presentation.xml.rels": '<Relationships><Relationship Id="rId1" Target="slides/slide2.xml"/></Relationships>',
        "ppt/slides/slide2.xml": f'<p:sld xmlns:p="{media.P[1:-1]}" xmlns:a="{media.A[1:-1]}"><a:p><a:r><a:t>{SAMPLE}</a:t></a:r></a:p></p:sld>',
    })


def sample_pdf(scan=False):
    with pymupdf.open() as pdf:
        page = pdf.new_page()
        page.insert_textbox(pymupdf.Rect(45, 70, 510, 210), SAMPLE, fontsize=18)
        if not scan:
            return pdf.tobytes()
        bitmap = page.get_pixmap(dpi=150)
    with pymupdf.open() as pdf:
        page = pdf.new_page()
        page.insert_image(page.rect, pixmap=bitmap)
        return pdf.tobytes()


class StudioTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.previous_data = studio.DATA
        cls.auto_convert = patch.dict(os.environ, {"AUDIO_STUDIO_AUTO_CONVERT": "0"})
        cls.auto_convert.start()
        cls.storage = tempfile.TemporaryDirectory(dir=media.RUNTIME)
        studio.DATA = Path(cls.storage.name)
        cls.server = studio.StudioServer(("127.0.0.1", 0), studio.StudioHandler)
        port = cls.server.server_port
        cls.address = f"http://127.0.0.1:{port}"
        cls.server_thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.server_thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.server_thread.join()
        studio.DATA = cls.previous_data
        cls.storage.cleanup()
        cls.auto_convert.stop()

    def request(self, path, body=None, headers=None):
        request = Request(self.address + path, data=body, headers=headers or {})
        return urlopen(request, timeout=30)

    def upload(self, name, content):
        headers = {"X-Audio-Studio": "1", "X-Filename": name}
        with self.request("/api/upload", content, headers) as response:
            return json.load(response)

    def wait_for_audio(self, page):
        for _ in range(100):
            if page.locator("audio").evaluate("(audio) => audio.currentTime") > 0.1:
                return
            time.sleep(0.1)
        feedback = page.locator("#feedback").text_content()
        self.fail(f"La riproduzione non è iniziata. {feedback}")

    def test_api_security_and_deduplication(self):
        with self.assertRaises(HTTPError) as failure:
            self.request("/api/import", b"{}", {"Origin": "https://example.test"})
        self.assertEqual(failure.exception.code, 403)
        with self.assertRaises(HTTPError) as failure:
            self.request("/api/upload", b"PDF corrotto", {"X-Audio-Studio": "1", "X-Filename": "falso.pdf"})
        self.assertEqual(failure.exception.code, 400)
        self.assertEqual(self.upload("duplicate.txt", b"test duplicate")["added"], 1)
        self.assertEqual(self.upload("another-name.txt", b"test duplicate")["existing"], 1)

    def test_general_review_folder_groups_three_formats(self):
        guide = sample_docx() + b"\nreview"
        original, _ = studio.add("guida-ripasso.docx", guide, auto=False)
        with tempfile.TemporaryDirectory(dir=media.RUNTIME) as directory:
            root = Path(directory)
            folder = root / studio.REVIEW_FOLDER
            folder.mkdir()
            (folder / "guida-ripasso.docx").write_bytes(guide)
            (folder / "mappa-ripasso.pdf").write_bytes(sample_pdf(scan=True) + b"\nreview")
            (folder / "presentazione-ripasso.pptx").write_bytes(sample_slides() + b"\nreview")
            with patch.object(studio, "ROOT", root):
                result = studio.import_folders(auto=False)
                self.assertEqual(result, {"added": 2, "existing": 1, "errors": []})
                self.assertEqual(studio.import_folders(auto=False), {"added": 0, "existing": 3, "errors": []})
        review = [doc for doc in studio.documents() if doc.get("collection") == "review"]
        self.assertEqual(Counter(doc["extension"] for doc in review), {".docx": 1, ".pptx": 1, ".pdf": 1})
        reclassified = next(doc for doc in review if doc["id"] == original["id"])
        self.assertEqual(reclassified["versions"], original["versions"])

    def test_zip_and_extraction(self):
        files = {
            "CARTELLE CONCORSI GUIDE/guida.docx": sample_docx(),
            "MAPPE MENTALI PDF/testuale.pdf": sample_pdf(),
            "MAPPE MENTALI PDF/mappa.pdf": sample_pdf(scan=True),
            "POWER POINT/presentazione.pptx": sample_slides(),
        }
        result = self.upload("documenti.zip", office(files))
        self.assertEqual(result["added"], 4)
        self.assertFalse(result["errors"])
        docs = [doc for doc in studio.documents() if doc["name"] in {Path(name).name for name in files}]
        self.assertEqual(Counter(doc["extension"] for doc in docs), {".docx": 1, ".pptx": 1, ".pdf": 2})
        for doc in docs:
            folder = studio.doc_dir(doc["id"])
            plan = media.prepare(
                folder / ("source" + doc["extension"]),
                doc | {"mode": "full", "use_ai": False},
                folder, lambda: None,
            )
            text = " ".join(entry["text"] for entry in plan["sections"])
            self.assertIn("117", text)
            self.assertIn("Regioni", text)
            self.assertIn("fino alla fine", text)
            if doc["extension"] == ".docx":
                self.assertEqual(len(plan["sections"]), 2)
                self.assertEqual(text.count("fino alla fine"), 4)
            if doc["extension"] == ".pptx":
                self.assertIn("Slide 1", text)
            if doc["kind"] == "Mappa mentale":
                self.assertTrue(any("OCR" in warning for warning in plan["warnings"]))
                self.assertIn("mappa", text.casefold())

    def test_mp3_playback_range_resume_and_offline(self):
        if not media.voices():
            self.skipTest("Nessuna voce neurale installata")
        from playwright.sync_api import sync_playwright

        edge = Path(os.environ.get("PROGRAMFILES(X86)", r"C:\Program Files (x86)")) / "Microsoft/Edge/Application/msedge.exe"
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(executable_path=str(edge), headless=True)
            context = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, color_scheme="dark")
            page = context.new_page()
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.goto(self.address)
            self.assertEqual(page.locator("body").evaluate("(body) => getComputedStyle(body).backgroundColor"), "rgb(250, 248, 244)")
            self.assertEqual(page.locator("body").evaluate("(body) => getComputedStyle(body).color"), "rgb(20, 40, 75)")
            self.assertEqual(page.get_by_role("button", name="Tutti", exact=True).count(), 0)
            self.assertEqual(page.locator("#voice").count(), 0)
            self.assertEqual(page.locator("#rate option").evaluate_all("(options) => options.map((option) => option.value)"),
                             ["1", "1.25", "1.5", "1.75", "2", "2.25", "2.5", "3"])
            with patch.dict(os.environ, {"AUDIO_STUDIO_AUTO_CONVERT": "1"}), patch.object(
                studio, "preferred_voice", return_value=next(iter(media.voices())),
            ):
                page.locator("#files").set_input_files({
                    "name": "Collaudo del lettore.txt",
                    "mimeType": "text/plain",
                    "buffer": (SAMPLE + "\n\n").encode() * 4,
                })
                page.get_by_text("1 importati", exact=False).wait_for()
            page.get_by_role("button", name="Altri documenti", exact=True).click()
            card = page.locator(".document").filter(has_text="Collaudo del lettore")
            full = card.get_by_role("button", name="Ascolta integrale")
            summary = card.get_by_role("button", name="Ascolta sintesi")
            full.and_(page.locator(":enabled")).wait_for(timeout=150_000)
            summary.and_(page.locator(":enabled")).wait_for(timeout=150_000)
            doc = next(doc for doc in studio.documents() if doc["title"] == "Collaudo del lettore")
            self.assertNotEqual(doc["versions"]["full"]["revision"], doc["versions"]["summary"]["revision"])
            self.assertLess(doc["versions"]["summary"]["duration"], doc["versions"]["full"]["duration"])
            for version in doc["versions"].values():
                self.assertEqual(version["voice"], next(iter(media.voices())))
                prefix = f"/media/{doc['id']}/{version['revision']}"
                with self.request(prefix + "/0.mp3", headers={"Range": "bytes=0-63"}) as response:
                    self.assertEqual(response.status, 206)
                    self.assertEqual(len(response.read()), 64)
            summary.click()
            self.wait_for_audio(page)
            self.assertEqual(page.locator("#track-title").text_content(), "Sintesi")
            full.click()
            self.wait_for_audio(page)
            self.assertEqual(page.locator("#track-title").text_content(), "Integrale")
            page.locator("#rate").select_option("3")
            self.assertEqual(page.locator("audio").evaluate("(audio) => audio.playbackRate"), 3)
            page.locator("#rate").select_option("1.5")
            self.assertEqual(page.locator("audio").evaluate("(audio) => audio.playbackRate"), 1.5)
            page.locator("#forward").click()
            self.assertGreater(page.locator("audio").evaluate("(audio) => audio.currentTime"), 5)
            page.locator("#rewind").click()
            page.get_by_role("button", name="Pausa", exact=True).click()
            card.locator("summary").click()
            card.get_by_role("button", name="Salva offline").first.click()
            card.get_by_role("button", name="Rimuovi offline").first.wait_for()
            page.evaluate("navigator.serviceWorker.ready")
            context.set_offline(True)
            page.reload()
            page.get_by_text("Modalità offline").wait_for()
            page.get_by_role("button", name="Altri documenti", exact=True).click()
            full.click()
            self.wait_for_audio(page)
            self.assertTrue(page.locator("audio").evaluate("(audio) => audio.src.startsWith('blob:')"))
            self.assertFalse(errors)
            browser.close()

    def test_regeneration_reuses_text_and_preserves_playback_on_failure(self):
        doc, _ = studio.add("Voce di prova.txt", b"Originale di prova per la rigenerazione.", auto=False)
        key = doc["id"]
        revision = "a" * 16
        folder = studio.doc_dir(key) / revision
        folder.mkdir()
        plan = {"sections": [{"title": "Originale", "text": SAMPLE}], "warnings": [], "mode": "full"}
        (folder / "sections.json").write_text(json.dumps(plan), encoding="utf-8")
        (folder / "complete.mp3").write_bytes(b"old audio")
        position = {"track": 0, "time": 8, "saved": 1}
        studio.change_version(
            key, "full", status="ready", revision=revision, voice="cosimo", position=position,
            tracks=[{"id": 1, "title": "Capitolo rinominato", "file": "track-1.mp3", "duration": 12}],
            job={"voice": "giuseppe", "use_ai": False, "reuse": True},
        )
        with patch.object(studio, "prepare") as prepare, patch.object(
            studio, "render", side_effect=RuntimeError("Voce non disponibile"),
        ) as failed:
            studio.convert(key, "full")
            prepare.assert_not_called()
            self.assertEqual(failed.call_args.args[0], SAMPLE)
        version = studio.load(key)["versions"]["full"]
        self.assertEqual((version["status"], version["revision"], version["voice"], version["position"]),
                         ("ready", revision, "cosimo", position))
        with self.request(f"/media/{key}/{revision}/0.mp3") as response:
            self.assertEqual(response.read(), b"old audio")

    def test_gemini_clip_returns_playable_wave_and_validates_voice(self):
        body = {"text": "Diritto amministrativo", "voice": "Kore"}
        headers = {"X-Audio-Studio": "1", "Content-Type": "application/json"}
        with patch.object(studio.google_ai, "speech", return_value=(b"\x00\x01" * 24, 24000)) as speech:
            with self.request("/api/gemini-speech", json.dumps(body).encode(), headers) as response:
                self.assertEqual(response.headers.get_content_type(), "audio/wav")
                with wave.open(io.BytesIO(response.read()), "rb") as clip:
                    self.assertEqual((clip.getframerate(), clip.getnframes()), (24000, 24))
            speech.assert_called_once_with(body["text"], "Kore")
        with self.assertRaises(HTTPError) as failure:
            self.request("/api/gemini-speech", json.dumps(body | {"voice": "Nicola"}).encode(), headers)
        self.assertEqual(failure.exception.code, 400)

    def test_iphone_sync_uses_orus_and_publishes_completed_audio_before_quota_error(self):
        doc_id = "a" * 64
        old_version = {"status": "ready", "revision": "b" * 16, "voice": "cosimo"}
        version = old_version.copy()
        summary = old_version | {"error": "Quota Google esaurita."}
        endpoint = "https://studio.supabase.co/functions/v1/library"
        remote = [{"id": doc_id, "versions": {
            "full": {"cloud_path": "old.mp3", "bytes": 200},
            "summary": {"cloud_path": "summary.mp3", "bytes": 100},
        }}]
        calls = []

        def local(path, body=None):
            if path == "/api/health":
                return {"voice_sync": "orus", "gemini": False}
            if path == "/api/voices":
                return {"paused": False}
            if path == "/api/documents":
                return [{"id": doc_id, "versions": {"full": version, "summary": summary}}, {"id": "local-only"}]
            self.assertEqual(path, "/api/regenerate")
            calls.append(body)
            version.update(voice=body["voice"])
            return {"queued": 1}

        def cloud(url, *_args, **_kwargs):
            result = {"configured": True} if url == endpoint + "/google-settings" else {"documents": remote}
            return io.BytesIO(json.dumps(result).encode())

        def publish(address, **kwargs):
            self.assertEqual(address, endpoint)
            self.assertEqual(kwargs["already_uploaded"], {"old.mp3": 200, "summary.mp3": 100})
            catalog = kwargs["merge_catalog"](kwargs["payload"][0])
            self.assertEqual(catalog["documents"][0]["versions"]["full"]["voice"], "orus")
            self.assertEqual(catalog["documents"][0]["versions"]["summary"]["cloud_path"], "summary.mp3")

        access = Path(self.storage.name) / "cloud-access-test.json"
        access.write_text(json.dumps({"read": "test-key"}), encoding="utf-8")
        with patch.object(publish_audio, "ACCESS", access), patch.object(
            publish_audio, "local_json", side_effect=local,
        ), patch.object(
            publish_audio, "request", side_effect=cloud,
        ), patch.object(publish_audio, "publish", side_effect=publish) as published, patch.object(
            publish_audio, "inventory", return_value=({"documents": [{"id": doc_id, "versions": {"full": version}}]}, {}),
        ) as inventory:
            with self.assertRaisesRegex(ValueError, "Quota Google"):
                publish_audio.sync_voice(endpoint)
        inventory.assert_called_once_with({doc_id}, "orus")
        self.assertEqual(calls, [{"id": doc_id, "voice": "orus"}])
        published.assert_called_once()

    def test_existing_voice_preference_uses_orus(self):
        settings = Path(self.storage.name) / "old-voice.json"
        settings.write_text(json.dumps({"voice": "nicola", "paused": True}), encoding="utf-8")
        with patch.object(studio.voice_studio, "SETTINGS", settings):
            self.assertEqual(studio.voice_studio.preferences(), {"voice": "orus", "paused": True})

    def test_orus_can_use_the_key_saved_on_iphone(self):
        access = Path(self.storage.name) / "voice-cloud.json"
        access.write_text(json.dumps({"read": "a" * 64}), encoding="utf-8")
        output = io.BytesIO()
        with wave.open(output, "wb") as stream:
            stream.setparams((1, 2, 24000, 0, "NONE", "not compressed"))
            stream.writeframes(b"\0\1" * 24)
        with patch.object(studio.google_ai, "CLOUD_ACCESS", access), patch.object(
            studio.google_ai, "configured_key", return_value=None,
        ), patch.object(studio.google_ai, "urlopen", return_value=io.BytesIO(output.getvalue())) as call:
            self.assertEqual(studio.google_ai.speech(SAMPLE), (b"\0\1" * 24, 24000))
        request = call.call_args.args[0]
        self.assertTrue(request.full_url.endswith("/gemini-speech"))
        self.assertEqual(json.loads(request.data), {"text": SAMPLE, "voice": "Orus"})


if __name__ == "__main__":
    unittest.main()
