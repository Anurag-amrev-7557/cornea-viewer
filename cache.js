// Only immutable application assets can enter this cache. Never cache user input.
const prefix = "cornea-engine-" + self.registration.scope + "-";
const version = prefix + "dd77da6877ea79e9";
const assets = new Set(
  ["control.onnx", "engine.zip", "measure.onnx", "numpy-2.0.2-cp312-cp312-pyodide_2024_0_wasm32.whl", "opencv_python-4.10.0.84-cp312-cp312-pyodide_2024_0_wasm32.whl", "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm", "ort.wasm.min.js", "pillow-10.2.0-cp312-cp312-pyodide_2024_0_wasm32.whl", "pyodide-lock.json", "pyodide.asm.js", "pyodide.asm.wasm", "pyodide.js", "python_stdlib.zip", "scipy-1.14.1-cp312-cp312-pyodide_2024_0_wasm32.whl", "segment.onnx", "worker.js"].map((path) => new URL(path, self.registration.scope).href),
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
  event.respondWith(
    (async () => {
      let cache;
      try {
        cache = await caches.open(version);
        const hit = await cache.match(req);
        if (hit) return hit;
      } catch {}
      let response = await fetch(req, { cache: "reload" });
      if (response.ok) {
        const headers = new Headers(response.headers);
        headers.set("Cross-Origin-Embedder-Policy", "require-corp");
        response = new Response(response.body, {
          headers,
          status: response.status,
        });
      }
      if (cache && response.ok && response.status === 200) {
        try {
          await cache.put(req, response.clone());
        } catch {}
      }
      return response;
    })(),
  );
});
