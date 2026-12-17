const get = (id) => document.getElementById(id);
const audio = get("audio");
const stage = {
  imported: "Da convertire", queued: "In coda", extracting: "Analisi del documento",
  preparing: "Preparazione del testo", rendering: "Generazione degli MP3",
  ready: "Completato", error: "Elaborazione da riprovare",
};
const categories = [
  [".docx", "Guide Word"], [".pdf", "MAPPE MENTALI"], [".pptx", "SLIDE PowerPoint"],
  ["review", "RIPASSO GENERALE"], ["asl", "ASL"], ["residual", "RESIDUALI"], ["other", "Altri documenti"],
];
const specialCollections = ["review", "asl", "residual"];
const aslParts = {
  sanitario: "I – Diritto sanitario", economico: "II – Area economico-finanziaria",
  acquisti: "III – Area acquisti", trasversale: "IV – Preparazione trasversale",
};
const aslFilters = [
  ["all", "Tutte le lezioni"], ["economico", "Concorso economico-finanziario"], ["acquisti", "Concorso acquisti"],
];
const versionLabels = { full: "Integrale", summary: "Sintesi" };
const cloud = window.AudioStudioCloud;
const offlineCache = "audio-studio-offline-v1" + (cloud ? ":" + cloud.scope : "");
const openDocuments = new Set();
let documents = [];
let offline = {};
let filter = "";
let health = { voices: {}, gemini: false };
let online = true;
let playing = null;
let blobUrl = "";
let editing = null;
let lastSaved = 0;
let uploadDepth = 0;
let refreshingOffline = false;
let offlineRetryAt = 0;
let aslFilter = "all";
let aslQueue = [];
let residualSubject = "ASMEL";

function readStored(name, fallback) {
  try {
    return JSON.parse(localStorage.getItem("audio-studio-" + name)) ?? fallback;
  } catch {
    return fallback;
  }
}

function store(name, value) {
  try {
    localStorage.setItem("audio-studio-" + name, JSON.stringify(value));
  } catch {
    // The local service remains available when browser storage is full.
  }
}

offline = readStored("offline", {});
const aslCompleted = new Set(readStored("asl-completed", []));

function node(tag, label = "", css = "") {
  const element = document.createElement(tag);
  element.textContent = label;
  if (css) element.className = css;
  return element;
}

function report(message, isError = false) {
  const feedback = get("feedback");
  feedback.textContent = message;
  feedback.hidden = !message;
  feedback.classList.toggle("error", isError);
}

function button(label, run, primary = false, disabled = false) {
  const element = node("button", label, "button" + (primary ? " primary" : ""));
  element.type = "button";
  element.disabled = disabled;
  element.addEventListener("click", async () => {
    try {
      await run();
    } catch (error) {
      report(error.message || "Operazione non riuscita.", true);
    }
  });
  return element;
}

function duration(seconds) {
  const safe = Math.floor(Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(safe / 60);
  return mins + ":" + String(safe % 60).padStart(2, "0");
}

function versionFor(doc, mode) {
  if (doc.versions) return doc.versions[mode];
  if ((doc.actual_mode || "full") === mode) return doc;
  return { status: "imported", tracks: [], duration: 0 };
}

function mediaUrl(doc, mode, track) {
  if (doc.studyAudio) return doc.studyAudio.path;
  const revision = versionFor(doc, mode).revision;
  return cloud ? cloud.mediaUrl(doc.id, revision, track) : "/media/" + doc.id + "/" + revision + "/" + track + ".mp3";
}

function downloadUrl(doc, mode, track) {
  if (doc.studyAudio) return doc.studyAudio.url || doc.studyAudio.path;
  const filename = doc.lesson?.filename || doc.recording?.filename;
  return (filename && cloud?.downloadUrl(versionFor(doc, mode), filename)) || mediaUrl(doc, mode, track) + "?download=1";
}

function downloadLink(doc, mode, track, title) {
  const link = node("a", "Scarica", "button");
  link.href = downloadUrl(doc, mode, track);
  link.referrerPolicy = "no-referrer";
  link.download = doc.lesson?.filename || doc.recording?.filename || title + " - " + versionLabels[mode] + ".mp3";
  return link;
}

async function api(path, body, raw = false, name = "") {
  if (cloud) return cloud.api(path, body);
  const headers = { "X-Audio-Studio": "1" };
  if (raw) headers["X-Filename"] = encodeURIComponent(name);
  if (!raw && body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(path, {
    method: body === undefined ? "GET" : "POST", headers,
    body: raw ? body : body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });
  if (response.ok && path === "/api/gemini-speech") return response.blob();
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Richiesta non riuscita.");
  return result;
}

function filterMatches(doc, category) {
  if (specialCollections.includes(doc.collection) || specialCollections.includes(category)) return doc.collection === category;
  if (category === "other") return !categories.some(([extension]) => extension === doc.extension);
  return category === doc.extension;
}

function setOnline(value) {
  online = value;
  get("connection").textContent = online ? (cloud ? "Biblioteca cloud privata" : "Biblioteca locale") : "Modalità offline";
  get("upload").disabled = !online;
  get("import").disabled = !online;
}

async function refresh(force = false) {
  try {
    const next = await api("/api/documents");
    const hasChanged = JSON.stringify(documents) !== JSON.stringify(next) || !online;
    documents = next;
    setOnline(true);
    store("documents", documents);
    if (hasChanged || force) draw();
    if (cloud) refreshOfflineRevisions();
  } catch {
    if (online || force) {
      documents = readStored("documents", []);
      setOnline(false);
      draw();
    }
  }
}

async function refreshOfflineRevisions() {
  if (refreshingOffline || offlineRetryAt > Date.now() || !("caches" in window)) return;
  const docs = new Map(documents.map((doc) => [doc.id, doc]));
  const copies = Object.keys(offline).flatMap((path) => {
    const match = /\/cloud-audio\/([a-f0-9]{64})\/([a-f0-9]{16})\/(\d+)\.mp3$/.exec(path);
    if (!match) return [];
    const doc = docs.get(match[1]);
    if (!doc) return [];
    const modes = Object.entries(doc.versions);
    const same = modes.some(([, version]) => version.revision === match[2]);
    if (same) return [];
    const changed = modes.find(([, version]) => version.previous_revision === match[2]);
    if (!changed) return [];
    const [mode, version] = changed;
    const track = Number(match[3]);
    if (track && !version.tracks.some((entry) => entry.id === track)) return [];
    return [{ path, next: mediaUrl(doc, mode, track) }];
  });
  if (!copies.length) return;
  refreshingOffline = true;
  try {
    const cache = await caches.open(offlineCache);
    for (const { path, next } of copies) {
      if (!online || !offline[path]) continue;
      if (!offline[next]) {
        const response = await fetch(next);
        const size = Number(response.headers.get("Content-Length"));
        if (!response.ok || !response.headers.get("Content-Type")?.startsWith("audio/mpeg") || size <= 0) {
          throw new Error("La nuova copia offline non è disponibile.");
        }
        if (window.indexedDB && window.studyTools) {
          const bytes = await response.arrayBuffer();
          if (bytes.byteLength !== size) throw new Error("Audio incompleto.");
          await window.studyTools.storedFile(next, {bytes, type: "audio/mpeg"});
        } else {
          await cache.put(next, response);
        }
        offline[next] = size;
      }
      await window.studyTools?.storedFile(path, null, true);
      await cache.delete(path);
      delete offline[path];
      store("offline", offline);
    }
    draw();
  } catch {
    offlineRetryAt = Date.now() + 30000;
  } finally {
    refreshingOffline = false;
  }
}

async function saveAudio(doc, mode, id) {
  const path = mediaUrl(doc, mode, id);
  const response = await fetch(doc.studyAudio?.url || path);
  if (!response.ok || !response.headers.get("Content-Type")?.startsWith("audio/mpeg")) {
    throw new Error("Audio non disponibile per il download.");
  }
  const blob = await response.blob();
  const version = versionFor(doc, mode);
  const expected = id ? version.tracks.find(track => track.id === id)?.bytes : version.bytes;
  if (!blob.size || (cloud && expected && blob.size !== expected)) throw new Error("Download incompleto.");
  if (window.indexedDB && window.studyTools) {
    await window.studyTools.storedFile(path, {bytes: await blob.arrayBuffer(), type: "audio/mpeg"});
  } else {
    const cache = await caches.open(offlineCache);
    await cache.put(path, new Response(blob, {headers: {"Content-Type": "audio/mpeg"}}));
  }
  offline[path] = blob.size;
  store("offline", offline);
}

function audioActions(doc, mode, id, title) {
  const path = mediaUrl(doc, mode, id);
  const actions = document.createDocumentFragment();
  if (online) actions.append(downloadLink(doc, mode, id, title));
  if ("caches" in window) {
    actions.append(button(offline[path] ? "Rimuovi offline" : "Salva offline", async () => {
      const cache = await caches.open(offlineCache);
      if (offline[path]) {
        await window.studyTools?.storedFile(path, null, true);
        await cache.delete(path);
        delete offline[path];
        report("Copia offline rimossa.");
      } else {
        await saveAudio(doc, mode, id);
        report("Traccia disponibile offline.");
      }
      store("offline", offline);
      draw();
    }, false, !online && !offline[path]));
  }
  return actions;
}

function canPlay(doc, mode, track = 0) {
  return hasAudio(versionFor(doc, mode)) && (online || Boolean(offline[cachedMediaPath(doc, mode, track)]));
}

function cachedMediaPath(doc, mode, track) {
  const active = mediaUrl(doc, mode, track);
  const previous = versionFor(doc, mode).previous_revision;
  if (!cloud || !previous || offline[active]) return active;
  const backup = cloud.mediaUrl(doc.id, previous, track);
  return offline[backup] ? backup : active;
}

function hasAudio(version) {
  return Boolean(version.revision);
}

async function remove(doc) {
  if (!window.confirm("Eliminare il documento e i suoi audio dalla biblioteca?")) return;
  await api("/api/documents/" + doc.id + "/delete", {});
  if (playing?.doc.id === doc.id) {
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    playing = null;
    get("player").hidden = true;
  }
  if ("caches" in window) {
    const cache = await caches.open(offlineCache);
    for (const path of Object.keys(offline).filter((path) => path.startsWith("/media/" + doc.id + "/"))) {
      await window.studyTools?.storedFile(path, null, true);
      await cache.delete(path);
      delete offline[path];
    }
    store("offline", offline);
  }
  await refresh();
}

function isPending(version) {
  return Boolean(version.job) || ["queued", "extracting", "preparing", "rendering"].includes(version.status);
}

function versionDetails(doc, mode) {
  const version = versionFor(doc, mode);
  const label = versionLabels[mode];
  const pending = isPending(version);
  const section = node("section", "", "audio-version");
  section.append(node("h3", label));
  const actions = node("div", "", "card-actions");
  if (hasAudio(version)) {
    actions.append(audioActions(doc, mode, 0, doc.title));
    const position = bestPosition(doc, mode);
    if (position?.time > 0) {
      actions.append(button("Riprendi da " + duration(position.time), () => play(doc, mode, position.track, position.time), false, !canPlay(doc, mode, position.track)));
    }
  }
  if (online && !cloud && !pending && version.status === "error") {
    actions.append(button("Riprova " + label.toLocaleLowerCase("it"), async () => {
      await api("/api/documents/" + doc.id + "/convert", {
        mode, use_ai: Boolean(version.use_ai),
      });
      await refresh();
    }));
  }
  if (actions.hasChildNodes()) section.append(actions);
  if (pending) {
    const bar = node("progress");
    bar.max = 100;
    bar.value = version.progress;
    bar.setAttribute("aria-label", label + " · " + (version.revision ? "Rigenerazione" : stage[version.status]));
    section.append(bar);
  }
  if (version.error) section.append(node("p", version.error, "error"));
  if (version.warning) section.append(node("p", version.warning, "muted"));
  for (const track of hasAudio(version) ? version.tracks : []) {
    const item = node("div", "", "track");
    const controls = node("div", "", "track-buttons");
    controls.append(button("Ascolta", () => play(doc, mode, track.id), false, !canPlay(doc, mode, track.id)));
    controls.append(audioActions(doc, mode, track.id, track.title));
    if (window.studyTools) controls.append(window.studyTools.doneTrack(doc, mode, track.id, track.title));
    if (online && !cloud && !pending) controls.append(button("Rinomina", () => showEditor(doc, mode, track)));
    const copy = offline[mediaUrl(doc, mode, track.id)] ? " · Offline" : "";
    item.append(node("span", track.title + " · " + duration(track.duration) + copy, "track-label"), controls);
    section.append(item);
  }
  return section;
}

function makeCard(doc) {
  const card = node("article", "", "document");
  const header = node("div", "", "document-header");
  const badge = node("span", doc.extension.slice(1).toUpperCase(), "file-glyph");
  badge.setAttribute("aria-hidden", "true");
  const name = node("div");
  name.append(node("h3", doc.title, "doc-title"));
  const type = [doc.kind, doc.subject !== doc.title ? doc.subject : ""].filter(Boolean).join(" · ");
  name.append(node("span", type, "doc-info"));
  header.append(badge, name);
  const playActions = node("div", "", "document-audio");
  for (const [mode, label] of Object.entries(versionLabels)) {
    const version = versionFor(doc, mode);
    const action = node("div", "", "audio-action");
    const start = button(
      "Ascolta " + label.toLocaleLowerCase("it"),
      () => play(doc, mode, 0),
      mode === "full",
      !canPlay(doc, mode),
    );
    action.append(start, node(
      "small",
      hasAudio(version) ? duration(version.duration) + " · MP3" : stage[version.status],
      version.status === "error" ? "error" : "muted",
    ));
    playActions.append(action);
  }
  header.append(playActions);
  if (window.studyTools) window.studyTools.actions(doc, playActions);
  card.append(header);

  const details = node("details", "", "document-details");
  details.open = openDocuments.has(doc.id);
  details.addEventListener("toggle", () => {
    if (details.open) openDocuments.add(doc.id);
    else openDocuments.delete(doc.id);
  });
  details.append(node("summary", "Tracce e download"));
  const body = node("div", "", "details-body");
  if (online && !cloud) {
    const actions = node("div", "", "card-actions");
    const pending = Object.keys(versionLabels).some((mode) => isPending(versionFor(doc, mode)));
    actions.append(button("Modifica", () => showEditor(doc)));
    if (Object.keys(versionLabels).some((mode) => versionFor(doc, mode).revision)) {
      actions.append(button("Rigenera audio", () => regenerate({ id: doc.id }), false, pending));
    }
    actions.append(button("Elimina", () => remove(doc), false, pending));
    body.append(actions);
  }
  for (const mode of Object.keys(versionLabels)) body.append(versionDetails(doc, mode));
  details.append(body);
  card.append(details);
  return card;
}

async function regenerate(target) {
  const settings = await api("/api/voices");
  const voice = settings.voices[settings.voice];
  if (!voice) throw new Error("Configura una voce disponibile nelle impostazioni.");
  const action = target.all ? "Rigenerare tutta la biblioteca" : "Rigenerare l’integrale e la sintesi di questo documento";
  if (!window.confirm(action + " con " + voice + "?")) return;
  const result = await api("/api/regenerate", target);
  report(result.queued ? result.queued + " versioni aggiunte alla coda." : "Gli audio disponibili usano già la voce scelta o sono in coda.");
  await refresh();
  return result;
}

let voicePreferences = null;
const voiceDialog = get("voice-settings");
const voiceFeedback = get("voice-feedback");
const cloudVoiceForm = get("cloud-voice-form");

function showCloudVoiceChoice(settings) {
  const select = get("cloud-voice");
  const prompt = node("option", "Scegli dopo aver ascoltato le anteprime");
  prompt.value = "";
  select.replaceChildren(prompt);
  for (const sample of settings.samples || []) {
    const option = node("option", sample.label + (sample.generation ? "" : " · Solo anteprima"));
    option.value = sample.id;
    select.append(option);
  }
  select.value = settings.saved ? settings.voice : "";
  cloudVoiceForm.hidden = select.options.length <= 1;
}

cloudVoiceForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  event.submitter.disabled = true;
  try {
    const choice = get("cloud-voice").value;
    await api("/api/voices", { voice: choice });
    const sample = voicePreferences.samples.find((row) => row.id === choice);
    voiceFeedback.textContent = sample?.generation
      ? "Voce salvata. Gli MP3 già presenti restano disponibili."
      : "Preferenza salvata. Questa voce è disponibile per il confronto.";
  } catch (error) {
    voiceFeedback.textContent = error.message;
  } finally {
    event.submitter.disabled = false;
  }
});

function updateVoiceNote() {
  const versions = documents.flatMap((doc) => Object.values(doc.versions)).filter((version) => version.revision);
  get("voice-note").textContent = `${versions.length} MP3 disponibili. Ascolta lo stesso brano con le diverse voci.`;
}

get("open-voices").addEventListener("click", async () => {
  updateVoiceNote();
  voiceFeedback.textContent = "";
  cloudVoiceForm.hidden = true;
  voiceDialog.showModal();
  try {
    voicePreferences = await api("/api/voices");
    if (!voiceDialog.open) return;
    if (cloud) showCloudVoiceChoice(voicePreferences);
    get("pause-queue").hidden = Boolean(cloud);
    get("pause-queue").textContent = voicePreferences.paused ? "Riprendi coda" : "Pausa coda";
    get("regenerate-library").hidden = Boolean(cloud);
    const previews = get("voice-previews");
    for (const sample of voicePreferences.samples || []) {
      if (!sample.url) continue;
      const card = node("section", "", "voice-preview");
      const preview = node("audio");
      preview.src = sample.url;
      preview.preload = "none";
      preview.controls = true;
      preview.setAttribute("aria-label", sample.label);
      preview.addEventListener("play", () => {
        audio.pause();
        previews.querySelectorAll("audio").forEach((other) => { if (other !== preview) other.pause(); });
      });
      card.append(node("strong", sample.label + " · " + duration(sample.seconds)), preview);
      previews.append(card);
    }
    if (!previews.hasChildNodes()) voiceFeedback.textContent = "Le anteprime saranno disponibili dopo la pubblicazione.";
  } catch (error) {
    voiceFeedback.textContent = error.message;
  }
});

voiceDialog.addEventListener("close", () => get("voice-previews").replaceChildren());

const onlineUpload = get("online-upload");
const onlineFile = get("online-file");
let latestJobs = "";
let loadingQueue = false;
let uploadingOnline = false;

async function updateOnlineQueue() {
  if (!cloud || loadingQueue) return;
  loadingQueue = true;
  try {
    const result = await api("/api/jobs");
    onlineUpload.hidden = !result.enabled;
    const jobs = JSON.stringify(result.jobs);
    if (jobs === latestJobs) return;
    latestJobs = jobs;
    get("online-queue").hidden = !result.jobs.length;
    const list = get("online-jobs");
    list.replaceChildren();
    const labels = {
      queued: "In coda", processing: "In elaborazione", waiting: "In attesa",
      error: "Da riprovare", ready: "Ascoltabile",
    };
    for (const job of result.jobs) {
      const item = node("li");
      item.append(node("strong", job.name), node("p",
        [labels[job.state], job.progress + "%", job.detail].filter(Boolean).join(" · "), "muted"));
      if (job.state === "error") item.append(button("Riprova", async () => {
        await api("/api/jobs", { action: "retry", id: job.id });
        await updateOnlineQueue();
      }));
      list.append(item);
    }
    if (result.jobs.some((job) => job.state === "ready")) await refresh(true);
  } catch {
    // The library can still be opened when the conversion queue is unavailable.
  } finally {
    loadingQueue = false;
  }
}

onlineUpload.addEventListener("click", () => onlineFile.click());
onlineFile.addEventListener("change", async () => {
  const file = onlineFile.files[0];
  if (!file || uploadingOnline) return;
  uploadingOnline = true;
  onlineUpload.disabled = true;
  try {
    report("Caricamento nell’archivio privato…");
    const target = await api("/api/jobs", { action: "upload", name: file.name, bytes: file.size });
    const url = new URL(target.url);
    if (url.origin !== new URL(window.AudioStudioCloudEndpoint).origin ||
        !url.pathname.startsWith("/storage/v1/object/upload/sign/")) throw new Error("Destinazione non valida.");
    const result = await fetch(url, { method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: file });
    if (!result.ok) throw new Error("Caricamento del documento non riuscito.");
    await api("/api/jobs", { action: "submit", id: target.id });
    report("Documento in coda. La generazione prosegue anche se chiudi Safari.");
    await updateOnlineQueue();
  } catch (error) {
    report(error.message || "Caricamento non riuscito.", true);
  } finally {
    uploadingOnline = false;
    onlineUpload.disabled = false;
    onlineFile.value = "";
  }
});

get("pause-queue").addEventListener("click", async (event) => {
  const control = event.currentTarget;
  control.disabled = true;
  try {
    const settings = await api("/api/voices", { paused: !voicePreferences.paused });
    voicePreferences = { ...voicePreferences, ...settings };
    control.textContent = settings.paused ? "Riprendi coda" : "Pausa coda";
    voiceFeedback.textContent = settings.paused ? "La coda si ferma al termine del segmento in corso." : "Coda riavviata.";
  } catch (error) {
    voiceFeedback.textContent = error.message;
  } finally {
    control.disabled = false;
  }
});

get("regenerate-library").addEventListener("click", async (event) => {
  const control = event.currentTarget;
  control.disabled = true;
  try {
    const result = await regenerate({ all: true });
    if (result) voiceFeedback.textContent = get("feedback").textContent;
  } catch (error) {
    voiceFeedback.textContent = error.message;
  } finally {
    control.disabled = false;
  }
});

const assistantDialog = get("assistant");
const assistantFeedback = get("assistant-feedback");
const assistantLog = get("assistant-conversation");
const question = get("assistant-question");
let assistantReady = false;
let assistantBusy = false;
let conversation = [];
let speechBusy = false;
let speechUrl = "";
let speechSession = 0;
const speechClip = get("gemini-clip");
const speechText = get("gemini-text");
const speechFeedback = get("gemini-speech-feedback");
const speechButton = get("generate-speech");
const readAnswer = get("read-answer");

function clearSpeech() {
  speechClip.pause();
  speechClip.removeAttribute("src");
  speechClip.load();
  speechClip.hidden = true;
  if (speechUrl) URL.revokeObjectURL(speechUrl);
  speechUrl = "";
}

function setAssistantStatus(configured) {
  assistantReady = configured;
  speechButton.disabled = !configured || speechBusy;
  get("ask-assistant").disabled = !configured || assistantBusy;
  get("remove-google").hidden = !configured;
  get("google-panel").open = !configured;
  assistantFeedback.textContent = configured ? "" : "Aggiungi la chiave Google per iniziare.";
}

get("open-assistant").addEventListener("click", async () => {
  assistantDialog.showModal();
  if (assistantBusy) return;
  assistantFeedback.textContent = "Verifica delle impostazioni…";
  try {
    setAssistantStatus((await api("/api/google-settings")).configured);
  } catch (error) {
    assistantFeedback.textContent = error.message;
  }
});

async function updateGoogleKey(key, control) {
  if (assistantBusy) return;
  assistantBusy = true;
  control.disabled = true;
  get("ask-assistant").disabled = true;
  assistantFeedback.textContent = key ? "Verifica della chiave Google…" : "Rimozione della chiave…";
  try {
    const result = await api("/api/google-settings", { key });
    setAssistantStatus(result.configured);
    assistantFeedback.textContent = result.configured ? "Chiave Google salvata." : "Chiave Google rimossa.";
    if (!result.configured) {
      clearConversation();
      speechSession++;
      clearSpeech();
      speechText.value = "";
      speechFeedback.textContent = "";
    }
    if (!cloud) health = await api("/api/health");
  } catch (error) {
    assistantFeedback.textContent = error.message;
  } finally {
    control.disabled = false;
    assistantBusy = false;
    get("ask-assistant").disabled = !assistantReady;
  }
}

get("google-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const input = get("google-key");
  const key = input.value.trim();
  input.value = "";
  if (key) updateGoogleKey(key, event.submitter);
});
get("remove-google").addEventListener("click", (event) => updateGoogleKey(null, event.currentTarget));
assistantDialog.addEventListener("close", () => {
  get("google-key").value = "";
  speechSession++;
  clearSpeech();
  speechFeedback.textContent = "";
});

readAnswer.addEventListener("click", () => {
  const answer = conversation.at(-1)?.text || "";
  speechText.value = answer.slice(0, speechText.maxLength);
  speechFeedback.textContent = answer.length > speechText.maxLength
    ? "Sono stati inseriti i primi 3000 caratteri della risposta."
    : "";
  speechText.focus();
});

speechClip.addEventListener("play", () => audio.pause());
audio.addEventListener("play", () => speechClip.pause());
get("gemini-speech-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const text = speechText.value.trim();
  if (!text || speechBusy || !assistantReady) return;
  const session = speechSession;
  speechBusy = true;
  speechButton.disabled = true;
  clearSpeech();
  speechFeedback.textContent = "Gemini sta generando l’audio…";
  try {
    const blob = await api("/api/gemini-speech", { text, voice: "Orus" });
    if (session !== speechSession) return;
    speechUrl = URL.createObjectURL(blob);
    speechClip.src = speechUrl;
    speechClip.hidden = false;
    speechFeedback.textContent = "Audio pronto. Tocca Riproduci per ascoltarlo.";
  } catch (error) {
    if (session === speechSession) speechFeedback.textContent = error.message || "Audio non disponibile.";
  } finally {
    speechBusy = false;
    speechButton.disabled = !assistantReady;
  }
});

function logMessage(role, text) {
  const message = node("div", "", "conversation-message " + role);
  message.append(node("strong", role === "user" ? "Tu" : "Assistente"), node("p", text));
  assistantLog.hidden = false;
  assistantLog.append(message);
  assistantLog.scrollTop = assistantLog.scrollHeight;
}

function clearConversation() {
  conversation = [];
  assistantLog.replaceChildren();
  assistantLog.hidden = true;
  get("clear-assistant").hidden = true;
  readAnswer.hidden = true;
}

get("clear-assistant").addEventListener("click", clearConversation);
get("assistant-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const text = question.value.trim();
  if (!text || assistantBusy || !assistantReady) return;
  assistantBusy = true;
  get("ask-assistant").disabled = true;
  get("clear-assistant").disabled = true;
  assistantFeedback.textContent = "Gemini sta rispondendo…";
  const user = { role: "user", text };
  const messages = [...conversation.slice(-8), user];
  while (messages.length > 1 && (messages[0].role !== "user" ||
         messages.some((message) => message.text.length > 4000) ||
         messages.reduce((length, message) => length + message.text.length, 0) > 12000)) messages.shift();
  try {
    const result = await api("/api/assistant", { messages });
    conversation = [...messages, { role: "model", text: result.answer }];
    logMessage("user", text);
    logMessage("model", result.answer);
    if (question.value.trim() === text) question.value = "";
    get("clear-assistant").hidden = false;
    readAnswer.hidden = false;
    assistantFeedback.textContent = "";
  } catch (error) {
    assistantFeedback.textContent = error.message || "Richiesta a Gemini non riuscita.";
  } finally {
    assistantBusy = false;
    get("ask-assistant").disabled = !assistantReady;
    get("clear-assistant").disabled = false;
  }
});

function aslLessons() {
  return documents.filter((doc) => doc.collection === "asl")
    .sort((a, b) => a.lesson.number - b.lesson.number);
}

function aslNumber(doc) {
  return String(doc.lesson.number).padStart(2, "0");
}

function aslPosition(doc) {
  const saved = bestPosition(doc, "full")?.time || 0;
  return saved >= doc.versions.full.duration - 1 ? 0 : saved;
}

function updateAslProgress() {
  const course = get("asl-course");
  if (!course) return;
  const lessons = aslLessons();
  const count = lessons.filter((doc) => aslCompleted.has(doc.id)).length;
  const status = `${count} di ${lessons.length} lezioni completate · ${Math.round(100 * count / lessons.length)}%`;
  if (get("asl-status").textContent !== status) get("asl-status").textContent = status;
  get("asl-total-progress").value = count;
  for (const card of course.querySelectorAll("[data-lesson-id]")) {
    const doc = lessons.find((lesson) => lesson.id === card.dataset.lessonId);
    const current = playing?.doc.id === doc.id;
    const completed = aslCompleted.has(doc.id);
    card.querySelector("progress").value = current ? playbackPosition()
      : completed ? doc.versions.full.duration : aslPosition(doc);
    card.querySelector(".asl-completed").hidden = !completed;
    const control = card.querySelector(".asl-play");
    const label = current && !audio.paused ? "Pausa" : "Ascolta";
    if (control.textContent !== label) control.textContent = label;
    control.setAttribute("aria-label", label + " lezione " + aslNumber(doc));
  }
}

function makeAslCourse(search) {
  const course = node("section", "", "asl-course");
  course.id = "asl-course";
  course.setAttribute("aria-labelledby", "asl-title");
  const heading = node("h3", "Corso ASL Viterbo");
  heading.id = "asl-title";
  const filters = node("div", "", "filters");
  filters.setAttribute("aria-label", "Percorsi del corso ASL");
  for (const [value, name] of aslFilters) {
    const choice = button(name, () => { aslFilter = value; draw(); });
    choice.setAttribute("aria-pressed", String(value === aslFilter));
    filters.append(choice);
  }
  const all = aslLessons();
  const selected = all.filter((doc) => aslFilter === "all" || doc.lesson.competition === "comune" || doc.lesson.competition === aslFilter);
  const playable = selected.filter((doc) => canPlay(doc, "full"));
  const start = (doc, seconds) => {
    aslQueue = playable.map((entry) => entry.id);
    return play(doc, "full", 0, seconds);
  };
  const controls = node("div", "", "card-actions");
  controls.append(button("Continua ad ascoltare", () => {
    const previous = playable.find((doc) => doc.id === readStored("asl-current", ""));
    const next = previous && !aslCompleted.has(previous.id) ? previous
      : playable.find((doc) => !aslCompleted.has(doc.id) && doc.lesson.number > (previous?.lesson.number || 0))
        || playable.find((doc) => !aslCompleted.has(doc.id)) || playable[0];
    return start(next, aslPosition(next));
  }, true, !playable.length));
  controls.append(button("Riproduci tutto", () => start(playable[0], 0), false, !playable.length));
  const status = node("p", "", "muted");
  status.id = "asl-status";
  status.setAttribute("aria-live", "polite");
  const progress = node("progress");
  progress.id = "asl-total-progress";
  progress.max = all.length;
  progress.setAttribute("aria-label", "Avanzamento complessivo del corso ASL");
  course.append(heading, filters, controls, status, progress);
  const visible = selected.filter((doc) => (aslNumber(doc) + " " + doc.title).toLocaleLowerCase("it").includes(search));
  for (const [part, label] of Object.entries(aslParts)) {
    const lessons = visible.filter((doc) => doc.lesson.part === part);
    if (!lessons.length) continue;
    const group = node("section", "", "asl-part");
    group.dataset.part = part;
    group.append(node("h4", label));
    for (const doc of lessons) {
      const card = node("article", "", "document asl-lesson");
      card.dataset.lessonId = doc.id;
      const info = node("div", "", "asl-info");
      info.append(node("h5", aslNumber(doc) + ". " + doc.title, "doc-title"));
      const length = node("span", duration(doc.versions.full.duration), "doc-info");
      const complete = node("span", "Completata", "asl-completed");
      const bar = node("progress");
      bar.max = doc.versions.full.duration;
      bar.setAttribute("aria-label", "Avanzamento lezione " + aslNumber(doc));
      info.append(length, bar, complete);
      const actions = node("div", "", "asl-actions");
      const playButton = button("Ascolta", () => {
        if (playing?.doc.id === doc.id && !audio.paused) return audio.pause();
        return start(doc, aslPosition(doc));
      }, true, !canPlay(doc, "full"));
      playButton.classList.add("asl-play");
      actions.append(playButton, audioActions(doc, "full", 0, doc.title));
      if (window.studyTools) actions.append(window.studyTools.doneTrack(doc, "full", 0, doc.title));
    window.palaceLink?.(doc, actions);
      card.append(info, actions);
      group.append(card);
    }
    course.append(group);
  }
  if (!visible.length) course.append(node("p", "Nessuna lezione corrisponde alla ricerca.", "empty"));
  return course;
}

function updateResidualProgress() {
  for (const card of get("documents").querySelectorAll("[data-recording-id]")) {
    const doc = documents.find((item) => item.id === card.dataset.recordingId);
    if (!doc) continue;
    const current = playing?.doc.id === doc.id;
    const position = current ? playbackPosition() : bestPosition(doc, "full")?.time || 0;
    const label = current && !audio.paused ? "Pausa" : "Ascolta";
    const playButton = card.querySelector(".residual-play");
    if (playButton.textContent !== label) playButton.textContent = label;
    playButton.setAttribute("aria-label", label + " " + doc.title.toLocaleLowerCase("it"));
    card.querySelector("progress").value = position;
    const status = card.querySelector(".residual-time");
    const time = duration(position) + " / " + duration(doc.versions.full.duration);
    if (status.textContent !== time) status.textContent = time;
  }
}

function makeResidualCard(doc) {
  const card = node("article", "", "document residual-card");
  card.dataset.recordingId = doc.id;
  const info = node("div", "", "residual-info");
  const icon = node("span", { INTEGRALE: "▤", SINTESI: "≡", MAPPA_MENTALE: "⌘" }[doc.recording.mode], "file-glyph");
  icon.setAttribute("aria-hidden", "true");
  const title = node("div");
  const progress = node("progress");
  progress.max = doc.versions.full.duration;
  progress.setAttribute("aria-label", "Avanzamento " + doc.title.toLocaleLowerCase("it"));
  title.append(node("h4", doc.title, "doc-title"), node("span", "", "doc-info residual-time"), progress);
  info.append(icon, title);
  const actions = node("div", "", "asl-actions");
  const playButton = button("Ascolta", () => {
    if (playing?.doc.id === doc.id && !audio.paused) return audio.pause();
    const saved = bestPosition(doc, "full")?.time || 0;
    return play(doc, "full", 0, saved >= doc.versions.full.duration - 1 ? 0 : saved);
  }, true, !canPlay(doc, "full"));
  playButton.classList.add("residual-play");
  actions.append(playButton, audioActions(doc, "full", 0, doc.title));
  if (window.studyTools) {
    actions.append(window.studyTools.doneTrack(doc, "full", 0, doc.title));
    window.palaceLink?.(doc, actions);
    if (doc.recording.mode === "MAPPA_MENTALE") actions.append(button("🧠 Mappa mentale", () => window.studyTools.open(doc, "mappa")));
  }
  card.append(info, actions);
  if (doc.recording.markers.length) {
    const index = node("details", "", "residual-index");
    index.open = openDocuments.has(doc.id);
    index.addEventListener("toggle", () => {
      if (index.open) openDocuments.add(doc.id);
      else openDocuments.delete(doc.id);
    });
    const markers = node("ol");
    for (const marker of doc.recording.markers) {
      const row = node("li");
      const jump = button(duration(marker.time) + " · " + marker.title,
        () => play(doc, "full", 0, marker.time), false, !canPlay(doc, "full"));
      row.append(jump);
      if (doc.recording.mode === 'INTEGRALE' && marker.time>0) window.palaceLink?.(doc,row,{marker:marker.title});
      if (window.studyTools) row.append(window.studyTools.doneItem({id: doc.id, mode: "full", track: 0, marker: marker.title}, marker.title));
      markers.append(row);
    }
    index.append(node("summary", doc.recording.mode === "INTEGRALE" ? "Vai a un capitolo" : "Vai a una mappa"), markers);
    card.append(index);
  }
  return card;
}

function makeResidualSection(search) {
  const container = node("section", "", "residual-section");
  container.setAttribute("aria-label", "Materie residuali");
  const tabs = node("div", "", "filters residual-tabs");
  tabs.setAttribute("aria-label", "Materie residuali");
  for (const subject of ["ASMEL", "ASFP", "TRASVERSALE"]) {
    const choice = button(subject, () => { residualSubject = subject; draw(); });
    choice.setAttribute("aria-pressed", String(subject === residualSubject));
    choice.dataset.subject = subject;
    tabs.append(choice);
  }
  const group = node("section", "", "residual-group");
  group.dataset.subject = residualSubject;
  group.setAttribute("aria-label", residualSubject);
  const records = documents.filter((doc) => doc.collection === "residual" && doc.subject === residualSubject
    && (doc.title + " " + doc.subject).toLocaleLowerCase("it").includes(search));
  records.sort((a, b) => a.order - b.order);
  group.append(...(records.length ? records.map(makeResidualCard) : [node("p", "Nessuna registrazione corrisponde alla ricerca.", "empty")]));
  container.append(tabs, group);
  return container;
}

function draw() {
  get("master-study").hidden = !documents.some((doc) => doc.collection === "review");
  const search = get("search").value.trim().toLocaleLowerCase("it");
  const populated = categories.filter(([value]) => documents.some((doc) => filterMatches(doc, value)));
  const filters = populated.length ? populated : categories.slice(0, 3);
  if (!filters.some(([value]) => value === filter)) filter = filters[0][0];
  const library = documents.filter((doc) => doc.collection !== "asl" && doc.collection !== "residual");
  const total = library.length;
  const ready = library.filter((doc) => Object.keys(versionLabels).every((mode) => hasAudio(versionFor(doc, mode)))).length;
  if (voiceDialog.open) updateVoiceNote();
  const offlineBytes = Object.values(offline).reduce((sum, size) => sum + size, 0);
  get("counts").textContent = [
    total + (total === 1 ? " documento" : " documenti"),
    ready + " con entrambi gli MP3",
    offlineBytes ? (offlineBytes / 1024 / 1024).toLocaleString("it", { maximumFractionDigits: 1 }) + " MB offline" : "",
  ].filter(Boolean).join(" · ");
  get("filters").replaceChildren(...filters.map(([value, name]) => {
    const choice = button(name, () => { filter = value; draw(); });
    choice.setAttribute("aria-pressed", String(value === filter));
    return choice;
  }));
  if (filter === "asl") {
    get("documents").replaceChildren(makeAslCourse(search));
    updateAslProgress();
    return;
  }
  if (filter === "residual") {
    get("documents").replaceChildren(makeResidualSection(search));
    updateResidualProgress();
    return;
  }
  const available = library.filter((doc) => filterMatches(doc, filter) && [
    doc.title, doc.kind, doc.subject,
    ...Object.keys(versionLabels).flatMap((mode) => versionFor(doc, mode).tracks.map((track) => track.title)),
  ].some((value) => value?.toLocaleLowerCase("it").includes(search)));
  get("documents").replaceChildren(...(available.length ? available.map(makeCard) : [
    node("p", total ? "Nessun documento corrisponde alla ricerca." :
      cloud ? "Gli audio della biblioteca saranno visibili dopo l’accesso." : "Carica o importa i tuoi documenti per iniziare.", "empty"),
  ]));
}

function showConvert(doc, mode) {
  if (get("settings").open) return;
  const version = versionFor(doc, mode);
  get("convert-form").dataset.id = doc.id;
  get("convert-title").textContent = doc.title;
  get("mode").value = mode;
  get("use-ai").disabled = !health.gemini;
  get("use-ai").checked = health.gemini && Boolean(version.use_ai);
  get("ai-option").hidden = mode !== "summary" || !health.gemini;
  get("voice-error").hidden = Object.keys(health.voices).length > 0;
  get("convert-start").disabled = !get("voice-error").hidden;
  get("settings").showModal();
}

function showEditor(doc, mode = "full", track = null) {
  editing = { doc, mode, track };
  get("edit-heading").textContent = track ? "Rinomina traccia" : "Modifica documento";
  get("edit-title").value = track?.title || doc.title;
  get("edit-subject").value = doc.subject;
  get("subject-field").hidden = Boolean(track);
  get("editor").showModal();
}

function bestPosition(doc, mode) {
  const previous = versionFor(doc, mode).position;
  const local = readStored("position-" + doc.id + "-" + mode, mode === "full" ? readStored("position-" + doc.id, null) : null);
  return local && (!previous || local.saved >= previous.saved) ? local : previous;
}

function playbackDuration() {
  return playing?.clip?.duration ?? (Number.isFinite(audio.duration) ? audio.duration : 0);
}

function playbackPosition() {
  return Math.max(0, Math.min(playbackDuration(), audio.currentTime - (playing?.clip?.start || 0)));
}

function seekTo(seconds) {
  audio.currentTime = (playing?.clip?.start || 0) + Math.max(0, Math.min(playbackDuration(), seconds));
}

function savePosition(send = false) {
  if (!playing || playing.doc.ripassoBreve || !Number.isFinite(audio.duration)) return;
  const saved = { track: playing.id, time: playbackPosition(), saved: Date.now() / 1000 };
  store("position-" + playing.doc.id + "-" + playing.mode, saved);
  if (send && online && !cloud && !playing.doc.studyAudio) api("/api/documents/" + playing.doc.id + "/edit", { mode: playing.mode, position: saved }).catch(() => {});
}

async function play(doc, mode, id, seconds = 0) {
  if (!canPlay(doc, mode, id)) throw new Error("Questa versione audio non è ancora disponibile.");
  const version = versionFor(doc, mode);
  if ((doc.lesson || doc.recording) && playing?.doc.id === doc.id && playing.doc.versions.full.revision === version.revision
      && !audio.error) {
    audio.currentTime = audio.readyState ? Math.min(playbackDuration(), seconds) : seconds;
    await audio.play();
    if (doc.lesson) store("asl-current", doc.id);
    return;
  }
  const track = version.tracks.find((item) => item.id === id);
  if (id !== 0 && !track) return;
  const path = mediaUrl(doc, mode, id);
  savePosition(true);
  if (blobUrl) {
    URL.revokeObjectURL(blobUrl);
    blobUrl = "";
  }
  const savedPath = cachedMediaPath(doc, mode, id);
  const offlineCopy = !online && offline[savedPath]
    ? window.studyTools ? await window.studyTools.savedFile(savedPath)
      : await (await caches.open(offlineCache)).match(savedPath) : null;
  if (!online && !offlineCopy) throw new Error("Questa traccia non è disponibile offline.");
  const cachedAudio = offlineCopy ? new Uint8Array(await offlineCopy.arrayBuffer()) : null;
  if (cachedAudio) blobUrl = URL.createObjectURL(new Blob([cachedAudio], {type: "audio/mpeg"}));
  const remote = blobUrl ? null : doc.studyAudio || cloud?.playback(version, track);
  const title = doc.studyAudio ? doc.title : doc.lesson ? "Lezione " + aslNumber(doc) : track?.title || (doc.recording ? doc.title : versionLabels[mode]);
  if (doc.ripassoBreve && !doc.ripassoBreve.valid()) return;
  playing = { doc, mode, id, clip: doc.ripassoBreve?.clip || remote?.clip };
  get("player").hidden = false;
  get("track-title").textContent = title;
  get("document-title").textContent = doc.recording ? doc.subject : doc.title;
  get("remaining").hidden = !doc.recording;
  get("download").href = blobUrl || downloadUrl(doc, mode, id);
  get("download").download = doc.lesson?.filename || doc.recording?.filename || (track?.title || doc.title) + " - " + versionLabels[mode] + ".mp3";
  audio.src = blobUrl || remote?.url || path;
  const start = playing.clip?.start || 0;
  if (start > 0 || seconds > 0) audio.currentTime = start + Math.min(seconds, playing.clip?.duration ?? seconds);
  audio.playbackRate = doc.ripassoBreve?.rate || Number(get("rate").value);
  if ("mediaSession" in navigator && "MediaMetadata" in window) {
    navigator.mediaSession.metadata = new MediaMetadata({
      title, album: doc.recording ? doc.subject : doc.title, artist: "Audio Studio AI",
      artwork: [{ src: new URL("./icon-512.png", location.href).href, sizes: "512x512", type: "image/png" }],
    });
  }
  const current = playing;
  try {
    await audio.play();
  } catch (error) {
    if (!cachedAudio || playing !== current || !navigator.serviceWorker?.controller
        || error.name !== "NotSupportedError") throw error;
    audio.src = savedPath + "?offline=1";
    if (seconds > 0 || doc.ripassoBreve) audio.currentTime = (doc.ripassoBreve?.clip.start || 0) + seconds;
    audio.playbackRate = doc.ripassoBreve?.rate || Number(get("rate").value);
    try {
      await audio.play();
    } catch (failure) {
      if (failure.name !== "NotSupportedError") throw failure;
      throw new Error("Il browser non riproduce la copia locale. Apri Archiviazione offline e scegli Esporta MP3.");
    }
  }
  if (doc.lesson) store("asl-current", doc.id);
}

function adjacent(direction) {
  if (!playing) return;
  if (playing.doc.lesson) {
    const index = aslQueue.indexOf(playing.doc.id);
    const target = documents.find((doc) => doc.id === aslQueue[index + direction]);
    if (index < 0 || !target || !canPlay(target, "full")) return false;
    play(target, "full", 0).catch((error) => report(error.message, true));
    return true;
  }
  if (playing.doc.recording) {
    const markers = playing.doc.recording.markers;
    const position = playbackPosition();
    const target = direction > 0 ? markers.find((marker) => marker.time > position + 0.5)
      : markers.findLast((marker) => marker.time < position - 2);
    if (!target) return false;
    seekTo(target.time);
    return true;
  }
  const target = versionFor(playing.doc, playing.mode).tracks.find((track) => track.id === playing.id + direction);
  if (!target) return false;
  play(playing.doc, playing.mode, target.id).catch((error) => report(error.message, true));
  return true;
}

function seekBy(seconds) {
  if (Number.isFinite(audio.duration)) seekTo(playbackPosition() + seconds);
}

function renderTime() {
  const position = playbackPosition();
  get("elapsed").textContent = duration(position);
  get("duration").textContent = duration(playbackDuration());
  get("seek").max = playbackDuration();
  get("seek").value = position;
  get("remaining").textContent = "−" + duration(playbackDuration() - position);
  if (playing?.doc.lesson) updateAslProgress();
  if (playing?.doc.recording) updateResidualProgress();
}

function updatePlayButton() {
  get("toggle").textContent = audio.paused ? "▶" : "❚❚";
  get("toggle").setAttribute("aria-label", audio.paused ? "Riproduci" : "Pausa");
  if (playing?.doc.lesson) updateAslProgress();
  if (playing?.doc.recording) updateResidualProgress();
}

async function upload(files) {
  if (!files.length || !online) return;
  const totals = { added: 0, existing: 0, errors: [] };
  get("upload").disabled = true;
  for (const [index, file] of files.entries()) {
    report("Caricamento " + (index + 1) + " di " + files.length + " · " + file.name);
    try {
      const result = await api("/api/upload", file, true, file.name);
      totals.added += result.added;
      totals.existing += result.existing;
      totals.errors.push(...result.errors);
    } catch (error) {
      totals.errors.push(file.name + " · " + error.message);
    }
  }
  await refresh(true);
  importMessage(totals);
}

function importMessage(result) {
  const counts = result.added + " importati · " + result.existing + " già in biblioteca";
  report([counts, ...result.errors].join(" · "), result.errors.length > 0);
}

get("upload").addEventListener("click", () => get("files").click());
get("files").addEventListener("change", (event) => {
  const files = Array.from(event.target.files);
  event.target.value = "";
  upload(files);
});
get("import").addEventListener("click", async () => {
  get("import").disabled = true;
  try {
    report("Importazione dalle cartelle sul PC…");
    const result = await api("/api/import", {});
    await refresh(true);
    importMessage(result);
  } catch (error) {
    report(error.message, true);
  } finally {
    get("import").disabled = !online;
  }
});
get("search").addEventListener("input", draw);
const uploadZone = get("upload-zone");
uploadZone.addEventListener("dragenter", (event) => {
  event.preventDefault();
  uploadDepth += 1;
  uploadZone.dataset.dragging = "";
});
uploadZone.addEventListener("dragover", (event) => event.preventDefault());
uploadZone.addEventListener("dragleave", () => {
  if (--uploadDepth <= 0) delete uploadZone.dataset.dragging;
});
uploadZone.addEventListener("drop", (event) => {
  event.preventDefault();
  uploadDepth = 0;
  delete uploadZone.dataset.dragging;
  upload(Array.from(event.dataTransfer.files));
});
get("cancel").addEventListener("click", () => get("settings").close());
get("edit-cancel").addEventListener("click", () => get("editor").close());
get("mode").addEventListener("change", () => {
  get("ai-option").hidden = get("mode").value !== "summary" || !health.gemini;
});
get("convert-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const mode = get("mode").value;
  const options = { mode, use_ai: mode === "summary" && get("use-ai").checked };
  try {
    await api("/api/documents/" + event.target.dataset.id + "/convert", options);
    get("settings").close();
    await refresh();
  } catch (error) {
    get("settings").close();
    report(error.message, true);
  }
});
get("edit-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const { doc, mode, track } = editing;
  const title = get("edit-title").value;
  const payload = track
    ? { mode, track: track.id, track_title: title }
    : { title, subject: get("edit-subject").value };
  try {
    await api("/api/documents/" + doc.id + "/edit", payload);
    get("editor").close();
    await refresh();
  } catch (error) {
    get("editor").close();
    report(error.message, true);
  }
});
get("toggle").addEventListener("click", () => {
  if (audio.paused) {
    if (playing?.clip && playbackPosition() >= playbackDuration()) seekTo(0);
    audio.play().catch((error) => report(error.message, true));
  }
  else audio.pause();
});
get("previous").addEventListener("click", () => adjacent(-1));
get("next").addEventListener("click", () => adjacent(1));
get("rewind").addEventListener("click", () => seekBy(-15));
get("forward").addEventListener("click", () => seekBy(15));
get("seek").addEventListener("input", (event) => seekTo(Number(event.target.value)));
const savedRate = readStored("rate", "1");
get("rate").value = Array.from(get("rate").options).some((option) => option.value === savedRate) ? savedRate : "1";
audio.preservesPitch = true;
get("rate").addEventListener("change", () => {
  audio.playbackRate = Number(get("rate").value);
  store("rate", get("rate").value);
});
audio.addEventListener("durationchange", renderTime);
audio.addEventListener("play", updatePlayButton);
audio.addEventListener("pause", () => { updatePlayButton(); savePosition(true); });
audio.addEventListener("error", async () => {
  const interrupted = playing;
  if (!interrupted || !cloud || !online) return;
  const previous = versionFor(interrupted.doc, interrupted.mode).revision;
  const seconds = playbackPosition() || bestPosition(interrupted.doc, interrupted.mode)?.time || 0;
  await refresh(true);
  if (!online || playing !== interrupted) return;
  const updated = documents.find((doc) => doc.id === interrupted.doc.id);
  if (!updated || versionFor(updated, interrupted.mode).revision === previous) {
    report("La traccia audio è temporaneamente indisponibile.", true);
    return;
  }
  try {
    await play(updated, interrupted.mode, interrupted.id, seconds);
  } catch {
    report("È disponibile la nuova versione. Tocca Riproduci per continuare.");
  }
});
audio.addEventListener("timeupdate", () => {
  renderTime();
  if (playing?.clip && !audio.paused && playbackPosition() >= playbackDuration()) {
    if (window.studyTools?.ended(true)) return;
    if (!adjacent(1)) audio.pause();
    return;
  }
  if (Date.now() - lastSaved > 2500) {
    lastSaved = Date.now();
    savePosition();
  }
});
audio.addEventListener("ended", () => {
  savePosition(true);
  if (window.palaceEnded?.() || window.studyTools?.ended()) return;
  if (playing?.doc.lesson) {
    aslCompleted.add(playing.doc.id);
    store("asl-completed", [...aslCompleted]);
    updatePlayButton();
    adjacent(1);
  } else if (playing?.doc.recording) {
    updatePlayButton();
  } else if (playing?.id) adjacent(1);
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) savePosition();
});
window.addEventListener("pagehide", () => savePosition());
window.addEventListener("online", () => refresh());
window.addEventListener("offline", () => refresh());
if ("mediaSession" in navigator) {
  const handlers = {
    play: () => audio.play().catch(() => {}), pause: () => audio.pause(),
    seekforward: () => seekBy(15), seekbackward: () => seekBy(-15),
    previoustrack: () => adjacent(-1), nexttrack: () => adjacent(1),
    seekto: ({ seekTime }) => seekTo(seekTime),
  };
  for (const [action, handler] of Object.entries(handlers)) {
    try { navigator.mediaSession.setActionHandler(action, handler); } catch { /* Browser-specific */ }
  }
}
function pollLibrary(task, interval) {
  setInterval(() => {
    if (!playing?.doc.recording || audio.paused) task();
  }, interval);
}

if (cloud) {
  get("upload-zone").hidden = true;
  cloud.bind(() => { refresh(true); updateOnlineQueue(); });
  updateOnlineQueue();
  pollLibrary(updateOnlineQueue, 15000);
}
if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(() => {});
api("/api/health").then((value) => { health = value; }).catch(() => {});
refresh(true);
pollLibrary(refresh, 3000);
