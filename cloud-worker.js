async function cloudAudio(request, base) {
  const address = new URL(request.url);
  const cache = await caches.open("audio-studio-stream:" + base.pathname);
  const catalog = await cache.match(new URL("./cloud-catalog", base).href);
  const item = catalog && (await catalog.json())[address.pathname];
  if (!item || !Number.isSafeInteger(item.bytes) || item.bytes <= 0) return new Response(null, { status: 404 });

  const last = item.bytes - 1;
  let first = 0;
  let end = last;
  const range = request.headers.get("Range");
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (match?.[1]) {
      first = Number(match[1]);
      if (match[2]) end = Math.min(end, Number(match[2]));
    } else if (match?.[2] && Number(match[2]) > 0) {
      first = Math.max(0, item.bytes - Number(match[2]));
    } else {
      first = item.bytes;
    }
    if (!Number.isSafeInteger(first) || first > end) {
      return new Response(null, { status: 416, headers: { "Content-Range": "bytes */" + item.bytes } });
    }
  }

  const bytes = end - first + 1;
  const headers = new Headers({
    "Accept-Ranges": "bytes",
    "Content-Type": "audio/mpeg",
    "Content-Length": String(bytes),
    "Cache-Control": "private, no-store",
  });
  const status = range ? 206 : 200;
  if (range) headers.set("Content-Range", "bytes " + first + "-" + end + "/" + item.bytes);
  if (address.searchParams.get("download") === "1") {
    const filename = /^ASL_\d{2}_[A-Za-z0-9_]+\.mp3$/.test(item.filename) ? item.filename : "audio-studio.mp3";
    headers.set("Content-Disposition", `attachment; filename="${filename}"`);
  }
  if (request.method === "HEAD") return new Response(null, { status, headers });

  const needsRange = Boolean(range) || item.start !== 0 || item.total !== item.bytes;
  const start = item.start + first;
  try {
    const upstream = await fetch(item.url, {
      headers: needsRange ? { Range: "bytes=" + start + "-" + (start + bytes - 1) } : {},
      cache: "no-store",
      referrerPolicy: "no-referrer",
    });
    if (upstream.status !== (needsRange ? 206 : 200) || Number(upstream.headers.get("Content-Length")) !== bytes) {
      await upstream.body?.cancel();
      return new Response(null, { status: 502 });
    }
    return new Response(upstream.body, { status, headers });
  } catch {
    return new Response(null, { status: 503 });
  }
}
