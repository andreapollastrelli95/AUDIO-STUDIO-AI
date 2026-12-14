(() => {
  const base = new URL("./", location.href);
  const registry = "audio-studio-stream:" + base.pathname;
  const registryUrl = new URL("./cloud-catalog", base).href;
  const storageKey = "audio-studio-private-key:" + base.pathname;
  const validKey = (value) => /^[a-f0-9]{64}$/.test(value || "");
  let key = localStorage.getItem(storageKey);
  let snapshot = null;
  let catalogLoadedAt = 0;
  let loading = null;
  let retryAfter = 0;
  let invalidKey = false;
  const offered = new URLSearchParams(location.hash.slice(1)).get("biblioteca");
  if (validKey(offered)) {
    if (offered !== key) invalidKey = false;
    key = offered;
    localStorage.setItem(storageKey, offered);
    history.replaceState(null, "", location.pathname + location.search);
  }
  const access = () => document.getElementById("cloud-access");
  const feedback = () => document.getElementById("cloud-feedback");

  function streamPath(doc, revision, track) {
    return new URL("cloud-audio/" + doc + "/" + revision + "/" + track + ".mp3", base).pathname;
  }

  async function catalog() {
    if (!key || invalidKey) {
      access().hidden = false;
      return [];
    }
    if (!navigator.onLine) throw new Error("Connessione assente.");
    if (snapshot && Date.now() < Math.min(snapshot.expiresAt - 5 * 60 * 1000, catalogLoadedAt + 60_000)) {
      return snapshot.documents;
    }
    if (loading) return loading;
    if (Date.now() < retryAfter) throw new Error("Riconnessione in corso.");
    loading = (async () => {
      const response = await fetch(window.AudioStudioCloudEndpoint + "/catalog?courses=1&residual=1&study=1", {
        method: "POST",
        headers: { "X-Studio-Key": key },
        cache: "no-store",
        referrerPolicy: "no-referrer",
      });
      const result = await response.json();
      if (response.status === 401) {
        invalidKey = true;
        snapshot = null;
        access().hidden = false;
        feedback().textContent = "Il codice non è valido. Apri il tuo link privato.";
        return [];
      }
      if (!response.ok) throw new Error(result.error || "La biblioteca è temporaneamente indisponibile.");
      if (!Array.isArray(result.documents) || !result.urls || !Number.isFinite(result.expiresAt)) {
        throw new Error("Il catalogo non è valido.");
      }
      const media = {};
      for (const doc of result.documents) {
        for (const version of Object.values(doc.versions)) {
          if (!version.revision || !version.cloud_path) continue;
          const url = result.urls[version.cloud_path];
          const origin = new URL(window.AudioStudioCloudEndpoint).origin;
          if (!url || new URL(url).origin !== origin) throw new Error("Un audio non è disponibile.");
          const object = { url, total: version.bytes };
          media[streamPath(doc.id, version.revision, 0)] = { ...object, start: 0, bytes: version.bytes };
          for (const track of version.tracks) {
            media[streamPath(doc.id, version.revision, track.id)] = {
              ...object, start: track.offset, bytes: track.bytes,
            };
          }
        }
      }
      await navigator.serviceWorker.ready;
      await (await caches.open(registry)).put(registryUrl, Response.json(media));
      snapshot = result;
      catalogLoadedAt = Date.now();
      access().hidden = true;
      feedback().textContent = "";
      return result.documents;
    })().catch((error) => {
      retryAfter = Date.now() + 10_000;
      if (!snapshot && navigator.onLine) {
        access().hidden = false;
        feedback().textContent = error.message || "La biblioteca è temporaneamente indisponibile.";
      }
      throw error;
    }).finally(() => { loading = null; });
    return loading;
  }

  window.AudioStudioCloud = {
    scope: base.pathname,
    studyUrl(id, revision, filename) {
      return snapshot?.urls["study/" + id + "/" + revision + "/" + filename];
    },
    mediaUrl: (doc, revision, track) => streamPath(doc, revision, track),
    playback(version, track) {
      const url = snapshot?.urls[version.cloud_path];
      if (!url) return null;
      if (!track) return { url };
      const audioOffset = version.tracks[0]?.offset || 0;
      const secondsPerByte = version.duration / (version.bytes - audioOffset);
      return {
        url,
        clip: { start: (track.offset - audioOffset) * secondsPerByte, duration: track.bytes * secondsPerByte },
      };
    },
    downloadUrl(version, filename) {
      const signed = snapshot?.urls[version.cloud_path];
      if (!signed) return null;
      const url = new URL(signed);
      url.searchParams.set("download", filename);
      return url.href;
    },
    async api(path, body) {
      if (path === "/api/documents") return catalog();
      if (path === "/api/health") return Promise.resolve({ ready: true, voices: {}, gemini: false });
      if (["/api/google-settings", "/api/assistant", "/api/voices", "/api/gemini-speech", "/api/jobs"].includes(path)) {
        if (!key || invalidKey) throw new Error("Apri la biblioteca con il tuo codice personale.");
        const response = await fetch(window.AudioStudioCloudEndpoint + path.slice(4), {
          method: "POST",
          headers: { "X-Studio-Key": key, "Content-Type": "application/json" },
          body: JSON.stringify(body ?? {}),
          cache: "no-store",
        });
        if (response.ok && path === "/api/gemini-speech") return response.blob();
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Richiesta non riuscita.");
        return result;
      }
      throw new Error("Questa operazione è disponibile nell’app del PC.");
    },
    bind(refresh) {
      access().hidden = Boolean(key);
      const form = document.getElementById("cloud-form");
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        const value = new FormData(form).get("code").trim();
        if (!validKey(value)) {
          feedback().textContent = "Inserisci il codice del tuo link privato.";
          return;
        }
        key = value;
        snapshot = null;
        retryAfter = 0;
        invalidKey = false;
        localStorage.setItem(storageKey, value);
        form.reset();
        refresh();
      });
    },
  };
})();
