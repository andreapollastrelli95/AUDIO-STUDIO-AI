const bucket = "audio-studio-private";
const siteOrigin = "https://andreapollastrelli95.github.io";
const storage = Deno.env.get("SUPABASE_URL")! + "/storage/v1";
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const readHash = "__STUDIO_READ_SHA256__";
const writeHash = "__STUDIO_WRITE_SHA256__";
const audioPath = /^[a-f0-9]{64}\/[a-f0-9]{16}\.mp3$/;
const signedLifetime = 6 * 60 * 60;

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
  const read = action === "catalog";
  const write = action === "upload";
  if (!read && !write) return json({ error: "Risorsa non trovata." }, 404, headers);

  try {
    if (!await authorized(request.headers.get("X-Studio-Key"), read ? readHash : writeHash)) {
      return json({ error: "Codice privato non valido." }, 401, headers);
    }
    if (write) {
      const { path } = await request.json();
      if (typeof path !== "string" || (path !== "catalog.json" && !audioPath.test(path))) {
        return json({ error: "Percorso non valido." }, 400, headers);
      }
      const result = await store("/object/upload/sign/" + bucket + "/" + path, "POST", {}, true);
      if (!result.ok) throw new Error("Preparazione caricamento non riuscita.");
      const token = await result.json();
      return json({ url: signedUrl(token.url ?? token.signedURL) }, 200, headers);
    }

    const record = await store("/object/authenticated/" + bucket + "/catalog.json");
    if (record.status === 404 || record.status === 400) {
      return json({ error: "La biblioteca è in preparazione." }, 503, headers);
    }
    if (!record.ok) throw new Error("Catalogo non disponibile.");
    const catalog = await record.json();
    const paths = catalog.documents.flatMap((doc: { versions: Record<string, { cloud_path: string }> }) =>
      Object.values(doc.versions).map((version) => version.cloud_path));
    if (paths.some((path: string) => !audioPath.test(path))) throw new Error("Catalogo non valido.");
    const res = await store("/object/sign/" + bucket, "POST", { paths, expiresIn: signedLifetime });
    if (!res.ok) throw new Error("Firma degli audio non riuscita.");
    const allowed = await res.json();
    const urls = Object.fromEntries(allowed.map(({ path, signedURL, signedUrl: alias }: {
      path: string; signedURL?: string; signedUrl?: string;
    }) => [path, signedUrl(signedURL ?? alias!)]));
    if (paths.some((path: string) => !urls[path])) throw new Error("Audio non disponibile.");
    return json({ documents: catalog.documents, urls, expiresAt: Date.now() + signedLifetime * 1000 }, 200, headers);
  } catch {
    return json({ error: "La biblioteca privata non è disponibile. Riprova tra poco." }, 502, headers);
  }
});
