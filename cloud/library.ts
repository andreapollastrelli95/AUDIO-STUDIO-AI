const bucket = "audio-studio-private";
const siteOrigin = "https://andreapollastrelli95.github.io";
const storage = Deno.env.get("SUPABASE_URL")! + "/storage/v1";
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const readHash = "__STUDIO_READ_SHA256__";
const writeHash = "__STUDIO_WRITE_SHA256__";
const audioPath = /^[a-f0-9]{64}\/[a-f0-9]{16}\.mp3$/;
const previewId = /^[a-z][a-z0-9-]{0,40}$/;
const previewPath = /^samples\/[a-z][a-z0-9-]{0,40}\.mp3$/;
const signedLifetime = 6 * 60 * 60;
const assistantModel = "gemini-3.1-flash-lite";
const speechModel = "gemini-2.5-flash-preview-tts";
const speechVoices = new Set(["Orus", "Charon", "Kore"]);
const googleEndpoint = "https://generativelanguage.googleapis.com/v1beta/models/";
const encoder = new TextEncoder();
const privateObject = "/object/authenticated/" + bucket + "/";
const storedObject = "/object/" + bucket + "/";

class RequestError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

function json(body: unknown, status: number, headers: Headers) {
  return Response.json(body, { status, headers });
}

async function authorized(key: string | null, wanted: string) {
  if (!key || !/^[a-f0-9]{64}$/.test(key) || !/^[a-f0-9]{64}$/.test(wanted)) return false;
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)));
  const expected = Uint8Array.from(wanted.match(/../g)!, (part) => parseInt(part, 16));
  let different = 0;
  for (let index = 0; index < bytes.length; index++) different |= bytes[index] ^ expected[index];
  return different === 0;
}

function store(path: string, method = "GET", data?: unknown, upsert = false) {
  const headers: Record<string, string> = { apikey: serviceKey, Authorization: "Bearer " + serviceKey };
  if (data !== undefined) headers["Content-Type"] = "application/json";
  if (upsert) headers["x-upsert"] = "true";
  return fetch(storage + path, { method, headers, body: data === undefined ? undefined : JSON.stringify(data) });
}

function signedUrl(path: string) {
  const value = new URL(path.startsWith("http") ? path : storage + path);
  if (value.origin !== new URL(storage).origin || !value.pathname.startsWith("/storage/v1/object/")) {
    throw new Error("Indirizzo di archiviazione non valido.");
  }
  return value.href;
}

async function privateJson(path: string, fallback: unknown) {
  const response = await store(privateObject + path);
  if ([400, 404].includes(response.status)) return fallback;
  if (!response.ok) throw new Error("Impostazioni non disponibili.");
  return response.json();
}

async function saveJson(path: string, value: unknown) {
  if (!(await store(storedObject + path, "POST", value, true)).ok) {
    throw new Error("Impostazioni non salvate.");
  }
}

async function settingsKey() {
  const namespace = encoder.encode("audio-studio:google-settings:v1:" + serviceKey);
  const hash = await crypto.subtle.digest("SHA-256", namespace);
  return crypto.subtle.importKey("raw", hash, "AES-GCM", false, ["encrypt", "decrypt"]);
}

function encodeBytes(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes));
}

function decodeBytes(value: string) {
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
}

async function googleKey() {
  const record = await privateJson("settings/google.json", {});
  if (!record.encrypted) return null;
  try {
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: decodeBytes(record.iv) }, await settingsKey(), decodeBytes(record.encrypted),
    );
    return new TextDecoder().decode(plain);
  } catch {
    throw new RequestError("Salva di nuovo la chiave API Google nelle impostazioni.", 409);
  }
}

async function google(key: string, input?: unknown, model = assistantModel) {
  let response: Response;
  try {
    response = await fetch(googleEndpoint + model + (input ? ":generateContent" : ""), {
      method: input ? "POST" : "GET",
      headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
      body: input ? JSON.stringify(input) : undefined,
      signal: AbortSignal.timeout(input ? 65_000 : 15_000),
    });
  } catch {
    throw new RequestError("Google Gemini non è raggiungibile. Riprova tra poco.", 502);
  }
  if (response.status === 429) throw new RequestError("Quota Google esaurita. Riprova dopo il ripristino.", 429);
  if ([400, 401, 403, 404].includes(response.status)) {
    throw new RequestError("Google ha rifiutato la richiesta. Verifica la chiave e l’accesso al modello.");
  }
  if (!response.ok) throw new RequestError("Google Gemini non è disponibile. Riprova tra poco.", 502);
  return response.json();
}

async function speechClip(input: { text?: string; voice?: string }) {
  const text = typeof input.text === "string" ? input.text.trim() : "";
  if (!text || text.length > 3000) throw new RequestError("Inserisci da 1 a 3000 caratteri da leggere.");
  if (!input.voice || !speechVoices.has(input.voice)) throw new RequestError("Scegli una voce Gemini disponibile.");
  const key = await googleKey();
  if (!key) throw new RequestError("Aggiungi una chiave Google nell’Assistente AI.");

  const result = await google(key, {
    contents: [{ parts: [{ text: "Leggi in italiano con dizione chiara, ritmo naturale e pause appropriate. " +
      "Pronuncia soltanto il testo fra <lettura> e </lettura>, senza aggiungere o modificare parole.\n\n" +
      "<lettura>\n" + text + "\n</lettura>" }] }],
    generationConfig: {
      responseModalities: ["AUDIO"],
      speechConfig: { languageCode: "it-IT", voiceConfig: { prebuiltVoiceConfig: { voiceName: input.voice } } },
    },
  }, speechModel);
  const candidate = result.candidates?.[0];
  if (candidate?.finishReason === "MAX_TOKENS") {
    throw new RequestError("La lettura supera la durata disponibile. Prova con un testo più breve.");
  }
  const parts: { inlineData?: { data?: string; mimeType?: string } }[] = candidate?.content?.parts ?? [];
  const data = parts.find((part) => part.inlineData?.data)?.inlineData;
  if (!data?.data) throw new RequestError("Gemini non ha restituito audio.", 502);
  const rate = Number(data.mimeType?.match(/\brate=(\d+)/)?.[1] ?? 24000);
  const pcm = decodeBytes(data.data);
  if (!pcm.length || pcm.length % 2 || rate < 8000 || rate > 48000) {
    throw new RequestError("Gemini ha restituito un audio non valido.", 502);
  }
  const wav = new Uint8Array(44 + pcm.length);
  const header = new DataView(wav.buffer);
  wav.set(encoder.encode("RIFF"), 0);
  header.setUint32(4, wav.length - 8, true);
  wav.set(encoder.encode("WAVEfmt "), 8);
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, rate, true);
  header.setUint32(28, rate * 2, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  wav.set(encoder.encode("data"), 36);
  header.setUint32(40, pcm.length, true);
  wav.set(pcm, 44);
  return wav;
}

async function inputJson(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) throw new RequestError("Richiesta mancante.");
  const decoder = new TextDecoder();
  let input = "";
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 65536) {
        await reader.cancel();
        throw new RequestError("La richiesta supera la dimensione consentita.", 413);
      }
      input += decoder.decode(value, { stream: true });
    }
    const value = JSON.parse(input + decoder.decode());
    if (!value || Array.isArray(value) || typeof value !== "object") throw new Error();
    return value;
  } catch (error) {
    if (error instanceof RequestError) throw error;
    throw new RequestError("Richiesta non valida.");
  } finally {
    reader.releaseLock();
  }
}

async function googleSettings(input: { key?: string | null }) {
  if (!("key" in input)) {
    return { configured: Boolean((await privateJson("settings/google.json", {})).encrypted), model: assistantModel };
  }
  const key = typeof input.key === "string" ? input.key.trim() : input.key;
  if (key !== null) {
    if (typeof key !== "string" || !/^[A-Za-z0-9_-]{20,128}$/.test(key)) {
      throw new RequestError("Inserisci una chiave API Google valida.");
    }
    await google(key);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await settingsKey(), encoder.encode(key));
    await saveJson("settings/google.json", { iv: encodeBytes(iv), encrypted: encodeBytes(new Uint8Array(encrypted)) });
  } else {
    await saveJson("settings/google.json", { encrypted: null });
  }
  return { configured: Boolean(key), model: assistantModel };
}

async function askAssistant(input: { messages: { role: string; text: string }[] }) {
  if (!Array.isArray(input.messages) || input.messages.length < 1 || input.messages.length > 9) {
    throw new RequestError("Inserisci una domanda per l’assistente.");
  }
  let remaining = 12000;
  const contents = input.messages.map((message) => {
    if (!message || !["user", "model"].includes(message.role) || typeof message.text !== "string") {
      throw new RequestError("Messaggio non valido.");
    }
    const text = message.text.trim();
    remaining -= text.length;
    if (!text || text.length > 4000 || remaining < 0) throw new RequestError("La conversazione è troppo lunga.");
    return { role: message.role, parts: [{ text }] };
  });
  if (contents.at(-1)?.role !== "user") throw new RequestError("Inserisci una domanda per l’assistente.");
  const key = await googleKey();
  if (!key) throw new RequestError("Aggiungi una chiave Google nell’Assistente AI.");
  const result = await google(key, {
    systemInstruction: { parts: [{ text: "Sei l’assistente di studio privato di AUDIO STUDIO AI. Rispondi in italiano, con chiarezza. Distingui fatti, interpretazioni e incertezze. Per domande giuridiche non inventare norme, date o citazioni. Precisa quando serve consultare una fonte ufficiale." }] },
    contents,
    generationConfig: { maxOutputTokens: 1600, temperature: 0.3 },
  });
  const parts: { text?: string; thought?: boolean }[] = result.candidates?.[0]?.content?.parts ?? [];
  const answer = parts.filter((part) => part.text && !part.thought).map((part) => part.text!.trim()).join("\n\n");
  if (!answer) throw new RequestError("L’assistente non ha restituito una risposta. Prova a riformulare la domanda.");
  return { answer };
}

async function sign(paths: string[]) {
  if (!paths.length) return {};
  const res = await store("/object/sign/" + bucket, "POST", { paths, expiresIn: signedLifetime });
  if (!res.ok) throw new Error("Firma degli audio non riuscita.");
  const allowed = await res.json();
  return Object.fromEntries(allowed.map(({ path, signedURL, signedUrl: alias }: {
    path: string; signedURL?: string; signedUrl?: string;
  }) => [path, signedUrl(signedURL ?? alias!)]));
}

async function voiceSettings(input: { voice?: string }) {
  const data = await privateJson("samples.json", { preferred: "giuseppe", samples: [] });
  if (!Array.isArray(data.samples)) throw new Error("Provini non disponibili.");
  const samples = data.samples.filter((sample: { id: string }) => previewId.test(sample.id));
  const filename = (id: string) => "samples/" + id + ".mp3";
  const preference = await privateJson("settings/voice.json", {});
  const saved = samples.some((sample: { id: string }) => sample.id === preference.voice);
  let voice = saved ? preference.voice : data.preferred;
  if ("voice" in input) {
    if (typeof input.voice !== "string" || !samples.some((sample: { id: string }) => sample.id === input.voice)) {
      throw new RequestError("La voce scelta non è disponibile.");
    }
    voice = input.voice;
    await saveJson("settings/voice.json", { voice });
    return { voice };
  }
  const urls = await sign(samples.map((sample: { id: string }) => filename(sample.id)));
  return {
    voice,
    saved,
    voices: Object.fromEntries(samples.map((sample: { id: string; label: string }) => [sample.id, sample.label])),
    samples: samples.map((sample: { id: string }) => ({ ...sample, url: urls[filename(sample.id)] })),
  };
}

Deno.serve(async (request: Request) => {
  const origin = request.headers.get("Origin");
  const headers = new Headers({
    "Cache-Control": "no-store",
    "Vary": "Origin",
    "X-Content-Type-Options": "nosniff",
  });
  if (origin && origin !== siteOrigin) return json({ error: "Origine non autorizzata." }, 403, headers);
  if (origin) {
    headers.set("Access-Control-Allow-Origin", siteOrigin);
    headers.set("Access-Control-Allow-Headers", "X-Studio-Key, Content-Type");
    headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
  }
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (request.method !== "POST") return json({ error: "Metodo non consentito." }, 405, headers);
  const action = new URL(request.url).pathname.split("/").pop();
  const read = ["catalog", "assistant", "google-settings", "voices", "gemini-speech"].includes(action ?? "");
  const write = action === "upload";
  if (!read && !write) return json({ error: "Risorsa non trovata." }, 404, headers);

  try {
    if (!await authorized(request.headers.get("X-Studio-Key"), read ? readHash : writeHash)) {
      return json({ error: "Codice privato non valido." }, 401, headers);
    }
    if (write) {
      const { path } = await inputJson(request);
      if (typeof path !== "string" || (path !== "catalog.json" && path !== "samples.json"
          && !audioPath.test(path) && !previewPath.test(path))) {
        return json({ error: "Percorso non valido." }, 400, headers);
      }
      const result = await store("/object/upload/sign/" + bucket + "/" + path, "POST", {}, true);
      if (!result.ok) throw new Error("Preparazione caricamento non riuscita.");
      const token = await result.json();
      return json({ url: signedUrl(token.url ?? token.signedURL) }, 200, headers);
    }
    if (action === "google-settings") return json(await googleSettings(await inputJson(request)), 200, headers);
    if (action === "assistant") return json(await askAssistant(await inputJson(request)), 200, headers);
    if (action === "gemini-speech") {
      const wav = await speechClip(await inputJson(request));
      headers.set("Content-Type", "audio/wav");
      return new Response(wav, { headers });
    }
    if (action === "voices") return json(await voiceSettings(await inputJson(request)), 200, headers);

    const record = await store(privateObject + "catalog.json");
    if (record.status === 404 || record.status === 400) {
      return json({ error: "La biblioteca è in preparazione." }, 503, headers);
    }
    if (!record.ok) throw new Error("Catalogo non disponibile.");
    const catalog = await record.json();
    const paths = catalog.documents.flatMap((doc: { versions: Record<string, { cloud_path: string }> }) =>
      Object.values(doc.versions).map((version) => version.cloud_path));
    if (paths.some((path: string) => !audioPath.test(path))) throw new Error("Catalogo non valido.");
    const urls = await sign(paths);
    if (paths.some((path: string) => !urls[path])) throw new Error("Audio non disponibile.");
    return json({ documents: catalog.documents, urls, expiresAt: Date.now() + signedLifetime * 1000 }, 200, headers);
  } catch (error) {
    if (error instanceof RequestError) return json({ error: error.message }, error.status, headers);
    return json({ error: "La biblioteca privata non è disponibile. Riprova tra poco." }, 502, headers);
  }
});
