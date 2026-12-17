/* Il catalogo fornisce i tempi effettivi dei capitoli o delle narrazioni dedicate. */
(() => {
  const panel = get("study-view");
  let view = null;
  let queue = [];
  let active = null;
  let previousPart = "";
  const storage = "punti-da-rivedere-v1";
  const saved = new Map(readStored(storage, []).map((item) => [item.key, item]));

  // I vecchi preferiti restano nella playlist. Una spunta registra soltanto il completamento.
  const checksKey = "studio-elementi-fatti:" + location.pathname;
  const completed = new Set(readStored(checksKey, []));
  const checkIcon = get("saved-study").querySelector("svg");

  function doneItem(spec, title) {
    const key = JSON.stringify(spec);
    const control = button("", () => {
      if (completed.has(key)) completed.delete(key);
      else completed.add(key);
      store(checksKey, [...completed]);
      for (const other of document.querySelectorAll("[data-study-item]")) {
        if (other.dataset.studyItem === key) other.setAttribute("aria-pressed", String(completed.has(key)));
      }
    });
    control.classList.add("study-check");
    control.dataset.studyItem = key;
    control.setAttribute("aria-label", "Fatto · " + title);
    control.setAttribute("aria-pressed", String(completed.has(key)));
    control.append(checkIcon.cloneNode(true));
    return control;
  }

  const doneTrack = (doc, mode, track, title) => doneItem({ id: doc.id, mode, track }, title);

  function sibling(guide, kind) {
    const related = documents.filter((d) => d.subject === guide.subject && d.collection === guide.collection);
    if (guide.collection === "residual") return related.find(d => d.recording?.mode === "MAPPA_MENTALE" && kind === "mappa");
    const choices = related.filter(d => d.extension === (kind === "mappa" ? ".pdf" : ".pptx"));
    return choices.find(d => /\bv2\b/i.test(d.title) === /\bv2\b/i.test(guide.title)) || choices[0];
  }

  function asset(guide, filename) {
    const suffix = guide.id + "/" + guide.study.revisione + "/" + filename;
    const path = new URL((cloud ? "./cloud-study/" : "./study/") + suffix, location.href).pathname;
    return { path, url: cloud ? cloud.studyUrl?.(guide.id, guide.study.revisione, filename) : path };
  }

  function material(guide, kind) {
    if (guide.study?.[kind]?.length) {
      const rows = guide.study[kind];
      const audioFile = asset(guide, kind + ".mp3");
      const doc = { id: guide.id + "-" + kind, title: guide.title + " · " + (kind === "mappa" ? "Mappa" : "Presentazione"),
        studyAudio: audioFile, versions: { full: { revision: guide.study.revisione, duration: rows.at(-1).fine, tracks: [] } } };
      return { doc, rows, produced: true };
    }
    const doc = sibling(guide, kind);
    if (!doc?.versions.full?.revision) return null;
    const version = doc.versions.full;
    let offset = 0;
    const rows = doc.recording ? doc.recording.markers.map((m, i, ms) => ({
      titolo: m.title, inizio: m.time, fine: ms[i + 1]?.time ?? version.duration, concetti: [],
    })) : version.tracks.map((track) => {
      const start = offset;
      offset += track.duration;
      return { titolo: track.title, inizio: start, fine: offset, concetti: [] };
    });
    return rows.length ? { doc, rows, produced: false } : null;
  }

  function resolve(spec) {
    const guide = documents.find(d => d.id === spec.id);
    if (!guide) return null;
    if (!spec.kind) {
      if (!guide.versions?.[spec.mode]?.revision ||
          (spec.track && !guide.versions[spec.mode].tracks.some(t => t.id === spec.track))) return null;
      if (spec.marker !== undefined) {
        const markers = guide.recording?.markers || [];
        const i = markers.findIndex(m => m.title === spec.marker);
        if (i < 0) return null;
        return {doc: guide, mode: spec.mode, track: 0, start: markers[i].time,
          end: markers[i + 1]?.time ?? guide.versions[spec.mode].duration};
      }
      return { doc: guide, mode: spec.mode, track: spec.track, start: 0 };
    }
    const m = material(guide, spec.kind);
    if (!m) return null;
    const row = m.rows[spec.branch ?? 0];
    if (!row) return null;
    const concept = row.concetti[spec.concept];
    if (spec.concept !== undefined && !concept) return null;
    const start = spec.punto ? (row.punto_inizio ?? row.inizio) : (concept?.inizio ?? row.inizio);
    const end = concept ? (row.concetti[spec.concept + 1]?.inizio ?? row.punto_inizio ?? row.fine) : row.fine;
    return { doc: m.doc, mode: "full", track: 0, start, end: spec.branch === undefined ? undefined : end };
  }

  async function listen(spec, playlist = false) {
    if (!playlist) queue = [];
    const target = resolve(spec);
    if (!target) throw new Error("Elemento assente dalla revisione corrente.");
    active = null;
    await play(target.doc, target.mode, target.track, target.start);
    active = { ...target, playlist };
  }

  function nextSaved() {
    if (!queue.length) { active = null; return; }
    listen(queue.shift(), true).catch(error => { queue = []; active = null; report(error.message, true); });
  }

  function showExpanded(expanded) {
    panel.classList.toggle("study-expanded", expanded);
    const control = panel.querySelector("[data-expand]");
    if (control) {
      const full = expanded || document.fullscreenElement === panel;
      control.textContent = full ? "Esci da schermo intero" : "Schermo intero";
      control.setAttribute("aria-pressed", String(full));
    }
  }

  async function toggleExpanded() {
    if (document.fullscreenElement === panel) return document.exitFullscreen();
    if (panel.classList.contains("study-expanded")) return showExpanded(false);
    if (document.fullscreenEnabled && panel.requestFullscreen) {
      try {
        await panel.requestFullscreen();
        return;
      } catch {
        // Alcuni browser mobili espongono il metodo solo per contenuti video.
      }
    }
    showExpanded(true);
    panel.scrollTop = 0;
  }

  document.addEventListener("fullscreenchange", () => showExpanded(false));
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && panel.classList.contains("study-expanded")) showExpanded(false);
  });

  function openPanel(title) {
    showExpanded(false);
    view = null;
    previousPart = "";
    panel.replaceChildren();
    const header = node("div", "", "study-header");
    header.append(node("h2", title), button("Chiudi", async () => {
      if (document.fullscreenElement === panel) await document.exitFullscreen();
      showExpanded(false);
      panel.hidden = true;
      view = null;
    }));
    panel.append(header);
    panel.hidden = false;
    panel.focus();
    panel.scrollIntoView({ block: "start" });
  }

  function checkbox(title, checked, onChange) {
    const label = node("label");
    const input = node("input");
    input.type = "checkbox";
    input.checked = checked;
    input.onchange = () => onChange(input.checked);
    label.append(input, document.createTextNode(" " + title));
    return label;
  }

  // Alcuni profili WebKit perdono la Cache API durante la navigazione.
  async function storedFile(path, value, remove = false) {
    if (!window.indexedDB) return;
    return new Promise((resolve, reject) => {
      const request = indexedDB.open("audio-studio-percorsi-v1", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("file");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction("file", value || remove ? "readwrite" : "readonly");
        const files = tx.objectStore("file");
        const op = remove ? files.delete(path) : value ? files.put(value, path) : files.get(path);
        tx.oncomplete = () => { db.close(); resolve(op.result); };
        tx.onabort = () => { db.close(); reject(tx.error); };
      };
    });
  }

  async function savedFile(path) {
    const data = await storedFile(path).catch(() => null);
    if (data) return new Response(data.bytes, {headers: {"Content-Type": data.type}});
    if ("caches" in window) return (await caches.open(offlineCache)).match(path);
  }

  async function fileAction(guide, name, save) {
    const f = asset(guide, name);
    let response = await savedFile(f.path);
    if (!response) {
      if (!f.url) throw new Error("Riconnetti la biblioteca per scaricare il materiale.");
      response = await fetch(f.url);
      if (!response.ok) throw new Error("Materiale non disponibile.");
    }
    const bytes = await response.arrayBuffer();
    const info = guide.study.file[name];
    if (bytes.byteLength !== info.bytes) throw new Error("Download incompleto.");
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    const hash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
    if (hash !== info.sha256) throw new Error("Il file scaricato è diverso dall’originale.");
    const type = response.headers.get("Content-Type") || "application/octet-stream";
    if (save) {
      if (window.indexedDB) await storedFile(f.path, {bytes, type});
      else await (await caches.open(offlineCache)).put(f.path, new Response(bytes, {headers: {"Content-Type": type}}));
      offline[f.path] = bytes.byteLength;
      store("offline", offline);
    }
    if (!save) {
      const url = URL.createObjectURL(new Blob([bytes], {type}));
      const a = node("a"); a.href = url; a.download = guide.title + " - " + name; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    }
  }

  function open(guide, kind) {
    const m = material(guide, kind);
    if (!m) throw new Error("Il materiale per questa guida è in preparazione.");
    const map = kind === "mappa";
    openPanel((map ? "Mappa mentale · " : "Presentazione · ") + guide.title);
    window.palaceLink?.(guide, panel);
    const spec = {id: guide.id, kind};
    const toolbar = node("div", "", "study-toolbar");
    const board = node("div", "", map ? "study-map" : "study-deck");
    const viewport = node("div", "", "study-viewport");
    viewport.append(board);
    view = { ...m, guide, kind, board, center: false, follow: true, selected: 0, viewport };
    toolbar.append(button("Ascolta tutto", () => listen(spec), true), doneItem(spec, guide.title + " · " + kind));
    const savedTime = bestPosition(m.doc, "full")?.time;
    if (savedTime > 0) toolbar.append(button("Riprendi da " + duration(savedTime), () => play(m.doc, "full", 0, savedTime)));
    toolbar.append(button("Pausa / riprendi", () => {
      if (playing?.doc.id !== m.doc.id) return listen(spec);
      return audio.paused ? audio.play() : audio.pause();
    }));
    const speed = get("rate").cloneNode(true);
    speed.removeAttribute("id");
    speed.setAttribute("aria-label", "Velocità del percorso");
    speed.value = get("rate").value;
    speed.onchange = () => { get("rate").value = speed.value; get("rate").dispatchEvent(new Event("change")); };
    const timeline = node("progress");
    timeline.setAttribute("aria-label", "Avanzamento del percorso");
    timeline.max = m.rows.at(-1).fine;
    timeline.value = 0;
    view.timeline = timeline;
    toolbar.append(speed, timeline);
    const expand = button("Schermo intero", toggleExpanded);
    expand.dataset.expand = "";
    expand.setAttribute("aria-pressed", "false");
    toolbar.append(expand);
    if (map) {
      let zoom = 100;
      function scale(delta) { zoom = Math.min(180, Math.max(70, zoom + delta)); board.style.fontSize = zoom + "%"; }
      toolbar.append(button("Zoom −", () => scale(-10)), button("Zoom +", () => scale(10)),
        checkbox("Centra il ramo", false, value => { view.center = value; }));
      board.append(node("strong", guide.title, "study-root"));
    } else {
      toolbar.append(checkbox("Avanzamento automatico", true, value => { view.follow = value; }));
    }
    if (!m.produced) panel.append(node("p", "Edizione originale · " + m.rows.length + " capitoli narrati", "muted"));
    const select = node("select");
    select.setAttribute("aria-label", "Seleziona slide");
    m.rows.forEach((r, i) => { const o = node("option", String(i + 1) + " · " + r.titolo); o.value = i; select.append(o); });
    if (!map) {
      select.onchange = () => { showSlide(Number(select.value)); };
      toolbar.append(select);
    }
    function showSlide(index) {
      view.selected = index;
      select.value = String(index);
      Array.from(board.children).forEach((el, i) => { el.hidden = i !== index; });
    }
    view.showSlide = showSlide;
    for (const [i, row] of m.rows.entries()) {
      const branch = { ...spec, branch: i };
      const card = node("article", "", "study-branch");
      card.dataset.row = String(i);
      card.append(node("h3", row.titolo), button(map ? "Ascolta ramo" : "Ascolta slide", () => listen(branch)),
        doneItem(branch, row.titolo));
      const children = map ? node("details", "", "study-children") : node("div");
      if (map && row.concetti.length) {
        children.open = true;
        children.append(node("summary", "Sottorami"));
      }
      for (const [j, concept] of row.concetti.entries()) {
        const c = { ...branch, concept: j };
        const item = node("div", "", "study-concept");
        item.dataset.concept = String(j);
        item.append(button(concept.titolo, () => listen(c)), doneItem(c, concept.titolo));
        if (map && m.produced) window.palaceLink?.(guide, item, {branch:i,concept:j});
        if (!map && concept.testo) item.append(node("span", concept.testo));
        children.append(item);
      }
      if (row.concetti.length) card.append(children);
      if (row.chiave) {
        const key = node("aside", "Punto chiave · " + row.chiave);
        key.append(doneItem({...branch, punto: true}, row.chiave));
        card.append(key);
      }
      board.append(card);
    }
    panel.append(toolbar, viewport);
    if (!map) showSlide(0);
    if (m.produced) {
      const files = map ? ["mappa.pdf", "mappa.mp3"] :
        ["presentazione.pptx", "presentazione-parlante.pptx", "fascicolo.pdf", "slide.mp3", ...m.rows.map(r => r.file)];
      const controls = node("details", "", "document-details");
      controls.append(node("summary", "Download e ascolto offline"));
      for (const f of files) controls.append(button("Scarica " + f, () => fileAction(guide, f, false)));
      controls.append(button("Salva il percorso offline", async () => {
        for (const f of files) await fileAction(guide, f, true);
        report("Percorso salvato per lo studio offline.");
      }));
      panel.append(controls);
    } else panel.append(audioActions(m.doc, "full", 0, m.doc.title));
  }

  function progress() {
    if (active && playing && (playing.doc.id !== active.doc.id || playing.mode !== active.mode || playing.id !== active.track)) {
      active = null; queue = [];
    }
    if (!playing) return;
    const time = playbackPosition();
    if (active?.end !== undefined && time >= active.end && !audio.paused) {
      audio.pause();
      if (active.playlist) nextSaved(); else active = null;
    }
    if (!view || playing.doc.id !== view.doc.id || playing.mode !== "full" || playing.id !== 0) return;
    view.timeline.value = time;
    const i = view.rows.findIndex(row => row.inizio <= time && time < row.fine);
    if (i < 0) return;
    const point = time >= (view.rows[i].punto_inizio ?? Infinity);
    const j = point ? -2 : view.rows[i].concetti.findLastIndex(c => c.inizio <= time);
    if (previousPart === i + "/" + j) return;
    previousPart = i + "/" + j;
    for (const item of view.board.querySelectorAll("[data-row]")) {
      const selected = Number(item.dataset.row) === i;
      item.classList.toggle("current", selected);
      item.querySelector("aside")?.classList.toggle("current", selected && point);
      for (const c of item.querySelectorAll("[data-concept]")) c.classList.toggle("current", selected && Number(c.dataset.concept) === j);
      if (selected && view.kind === "mappa" && view.center) item.scrollIntoView({block: "nearest", inline: "nearest"});
    }
    if (view.kind === "slide" && view.follow) view.showSlide(i);
  }

  function showSaved() {
    openPanel("Playlist salvata");
    if (!saved.size) { panel.append(node("p", "Nessun preferito salvato in precedenza.")); return; }
    panel.append(button("Ascolta la playlist", () => {
      queue = [...saved.values()].map(s => s.spec).filter(s => {const t = resolve(s); return t && canPlay(t.doc, t.mode, t.track);});
      if (!queue.length) throw new Error("Nessuna traccia salvata è disponibile.");
      nextSaved();
    }, true));
    for (const item of saved.values()) {
      const line = node("div", "", "study-saved");
      line.append(node("span", item.title), button("Ascolta", () => listen(item.spec), false, !resolve(item.spec)),
        button("Rimuovi", () => { saved.delete(item.key); store(storage, [...saved.values()]); showSaved(); draw(); }));
      panel.append(line);
    }
  }

  function actions(doc, container) {
    window.palaceLink?.(doc, container);
    if (doc.extension !== ".docx") return;
    for (const [kind, label] of [["mappa", "🧠 Mappa mentale"], ["slide", "📊 Presentazione PPTX"]]) {
      container.append(button(label, () => open(doc, kind), false, !material(doc, kind)));
    }
    container.append(doneTrack(doc, "full", 0, doc.title));
  }

  function offlineItems() {
    const items = new Map();
    for (const doc of documents) {
      for (const [mode, version] of Object.entries(doc.versions || {})) {
        if (!version.revision) continue;
        const label = doc.title + " · " + (versionLabels[mode] || mode);
        items.set(mediaUrl(doc, mode, 0), {label, bytes: version.bytes});
        for (const track of version.tracks || []) {
          items.set(mediaUrl(doc, mode, track.id), {label: label + " · " + track.title, bytes: cloud ? track.bytes : null});
        }
      }
      if (!doc.study) continue;
      for (const [name, info] of Object.entries(doc.study.file)) {
        items.set(asset(doc, name).path, {label: doc.study.titolo + " · " + name, ...info});
      }
    }
    return items;
  }

  async function removeFiles(paths) {
    if (!paths.length || !confirm("Rimuovere " + paths.length + " copie offline da questo dispositivo?")) return;
    const cache = await caches.open(offlineCache);
    for (const path of paths) {
      if (!Object.hasOwn(offline, path)) continue;
      await storedFile(path, null, true);
      await cache.delete(path);
      delete offline[path];
      store("offline", offline);
    }
    draw();
    showStorage();
  }

  async function verifyDownloads(items, status) {
    let checked = 0, hashes = 0, failed = 0;
    for (const [path, size] of Object.entries(offline)) {
      const row = items.get(path);
      const response = await savedFile(path);
      const bytes = await response?.arrayBuffer();
      if (!bytes || bytes.byteLength !== size || (row?.bytes && bytes.byteLength !== row.bytes)) {
        failed++;
      } else if (row?.sha256) {
        const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
        const sha = Array.from(digest, b => b.toString(16).padStart(2, "0")).join("");
        if (sha !== row.sha256) failed++;
        else hashes++;
      }
      checked++;
      status.textContent = checked + " copie controllate · " + hashes + " impronte confermate · " + failed + " anomalie";
    }
  }

  async function exportAudio(path, title) {
    const response = await savedFile(path);
    if (!response) throw new Error("Copia assente. Salva nuovamente il file quando sei online.");
    const blob = await response.blob();
    if (blob.size !== offline[path]) throw new Error("La copia audio è incompleta.");
    const link = node("a");
    link.href = URL.createObjectURL(blob);
    link.download = title.replace(/[^a-zA-Z0-9À-ÿ ._-]/g, "_").slice(0, 130) + ".mp3";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }

  function showStorage() {
    openPanel("Archiviazione offline");
    const items = offlineItems();
    const paths = Object.keys(offline);
    const size = bytes => (bytes / 1000000).toLocaleString("it-IT", {maximumFractionDigits: 2}) + " MB";
    const total = paths.reduce((sum, path) => sum + Number(offline[path]), 0);
    const status = node("p");
    status.setAttribute("role", "status");
    panel.append(node("p", paths.length + " download · " + size(total)), status);
    const controls = node("div", "", "study-toolbar");
    const guides = documents.filter(doc => doc.study);
    if (guides.length) {
      const select = node("select");
      select.setAttribute("aria-label", "Materia da salvare");
      for (const guide of guides) select.add(new Option(guide.study.titolo, guide.id));
      const save = button("Salva materia offline", async () => {
        const guide = guides.find(doc => doc.id === select.value);
        save.disabled = true;
        try {
          const files = ["mappa.mp3", "slide.mp3", "mappa.pdf", "fascicolo.pdf", "presentazione.pptx", "presentazione-parlante.pptx"];
          for (const mode of ["full", "summary"]) {
            const path = mediaUrl(guide, mode, 0);
            if (!offline[path]) await saveAudio(guide, mode, 0);
          }
          for (const name of files) {
            status.textContent = "Salvataggio di " + name;
            if (!offline[asset(guide, name).path]) await fileAction(guide, name, true);
          }
          if (panel.contains(save)) showStorage();
        } finally {
          save.disabled = false;
          draw();
        }
      }, true, !online);
      controls.append(select, save);
    }
    if (paths.length) {
      controls.append(button("Verifica download", () => verifyDownloads(items, status)),
        button("Rimuovi tutti i download", () => removeFiles(paths)));
      const older = paths.filter(path => !items.has(path));
      if (online && documents.length && older.length) {
        controls.append(button("Rimuovi copie fuori catalogo (" + older.length + ")", () => removeFiles(older)));
      }
    }
    panel.append(controls);
    for (const path of paths) {
      const row = node("div", "", "study-saved");
      const title = items.get(path)?.label || "Fuori catalogo · " + path.split("/").slice(-2).join("/");
      row.append(node("span", title + " · " + size(offline[path])));
      if (path.endsWith(".mp3")) row.append(button("Esporta MP3", () => exportAudio(path, title)));
      row.append(button("Rimuovi", () => removeFiles([path])));
      panel.append(row);
    }
  }

  get("offline-storage").onclick = showStorage;
  const done = get("saved-study");
  const doneKey = "studio-fatto:" + location.pathname;
  done.setAttribute("aria-pressed", String(readStored(doneKey, false) === true));
  done.onclick = () => {
    const checked = done.getAttribute("aria-pressed") !== "true";
    done.setAttribute("aria-pressed", String(checked));
    store(doneKey, checked);
  };
  get("master-study").onclick = () => {
    const doc = documents.find(d => d.collection === "review" && d.extension === ".docx");
    if (!doc) return;
    openPanel("Super Ripasso Master");
    const controls = node("div", "", "study-toolbar");
    controls.append(button("🎧 Ripasso integrale Master", () => listen({id: doc.id, mode: "full", track: 0})),
      button("⚡ Sintesi Master", () => listen({id: doc.id, mode: "summary", track: 0})),
      button("🧠 Mappa mentale Master", () => open(doc, "mappa"), false, !material(doc, "mappa")),
      button("📊 PowerPoint Master", () => open(doc, "slide"), false, !material(doc, "slide")));
    panel.append(controls);
  };
  window.studyTools = { showSaved, resolve, listen, fileAction, resetVisit() { active = null; queue = []; }, storedFile, actions, doneTrack, doneItem, open, savedFile, ended(stopAtBoundary = false) {
    if (!active?.playlist || !playing || playing.doc.id !== active.doc.id || playing.id !== active.track || playing.mode !== active.mode) return false;
    if (stopAtBoundary) audio.pause();
    nextSaved(); return true;
  }};
  audio.addEventListener("timeupdate", progress);
  draw();
})();
