// Only immutable application assets can enter this cache. Never cache user input.
const prefix = "cornea-engine-" + self.registration.scope + "-";
const version = prefix + "3f03a2aa3d2080bb";
const assets = new Set(
  ["control.onnx", "engine.zip", "filters.wasm", "infer.js", "measure.onnx", "numpy-2.0.2-cp312-cp312-pyodide_2024_0_wasm32.whl", "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm", "ort.wasm.min.js", "pillow-10.2.0-cp312-cp312-pyodide_2024_0_wasm32.whl", "pyodide-lock.json", "pyodide.asm.js", "pyodide.asm.wasm", "pyodide.js", "python_stdlib.zip", "scipy-1.14.1-cp312-cp312-pyodide_2024_0_wasm32.whl", "segment.onnx", "worker.js"].map((path) => new URL(path, self.registration.scope).href),
);
self.addEventListener("install", (event) =>
  event.waitUntil(self.skipWaiting()),
);
self.addEventListener("activate", (event) =>
  event.waitUntil(
    (async () => {
      await self.clients.claim();
      for (const k of await caches.keys())
        if (k.startsWith(prefix) && k !== version) await caches.delete(k);
    })(),
  ),
);
// Prepare static dependencies while the user reads the import screen.
// Never initialise a model or allocate its tensors during this step.
self.addEventListener("message", (event) => {
  if (event.data !== "prepare") return;
  for (const url of assets) {
    if (!/\.(wasm|zip|whl|onnx|mjs)$|pyodide.asm.js$/.test(url)) continue;
    event.waitUntil(prepare(url));
  }
});
function prepare(url) {
  if (pending.has(url)) return pending.get(url);
  const work = load(new Request(url))
    .then(({ response, write }) => {
      if (write) response.body?.cancel().catch(() => {});
      return write;
    })
    .catch(() => {})
    .finally(() => pending.delete(url));
  pending.set(url, work);
  return work;
}
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  // Enable browser CPU threads on subsequent navigations without forcing a reload.
  if (req.mode === "navigate") {
    event.respondWith(
      (async () => {
        const res = await fetch(req);
        if (!res.ok || res.type === "opaque" || res.redirected) return res;
        const headers = new Headers(res.headers);
        headers.set("Cross-Origin-Opener-Policy", "same-origin");
        headers.set("Cross-Origin-Embedder-Policy", "require-corp");
        return new Response(res.body, {
          status: res.status,
          statusText: res.statusText,
          headers,
        });
      })(),
    );
    return;
  }
  if (!assets.has(req.url)) return;
  // Start the wheels before Python requests them. Share the pending cache
  // write with late consumers so there is only one download per wheel.
  if (req.url.endsWith("/worker.js")) {
    for (const url of assets) {
      if (!url.endsWith(".whl") || pending.has(url)) continue;
      event.waitUntil(prepare(url));
    }
  }
  const result = Promise.resolve(pending.get(req.url)).then(() => load(req));
  event.waitUntil(result.then((item) => item.write).catch(() => {}));
  event.respondWith(result.then((item) => item.response));
});
const pending = new Map();
async function load(req) {
  let cache;
  try {
    cache = await caches.open(version);
    const hit = await cache.match(req);
    if (hit) return { response: hit };
  } catch {}
  let response = await fetch(req, { cache: "reload" });
  if (!response.ok) return { response };
  const headers = new Headers(response.headers);
  headers.set("Cross-Origin-Embedder-Policy", "require-corp");
  response = new Response(response.body, { headers, status: response.status });
  // Stream the response to the compiler while the cache fills.
  const write =
    cache && response.status === 200
      ? cache.put(req, response.clone()).catch(() => {})
      : null;
  return { response, write };
}
