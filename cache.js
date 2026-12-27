// Only immutable application assets can enter this cache. Never cache user input.
const prefix = "cornea-engine-" + self.registration.scope + "-";
const version = prefix + "4c4992b3c5543ae7";
const assets = new Set(
  ["control.onnx", "engine.zip", "measure.onnx", "numpy-2.0.2-cp312-cp312-pyodide_2024_0_wasm32.whl", "openblas-0.3.26.zip", "opencv_python-4.10.0.84-cp312-cp312-pyodide_2024_0_wasm32.whl", "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm", "ort.wasm.min.js", "pillow-10.2.0-cp312-cp312-pyodide_2024_0_wasm32.whl", "pyodide-lock.json", "pyodide.asm.js", "pyodide.asm.wasm", "pyodide.js", "python_stdlib.zip", "scipy-1.14.1-cp312-cp312-pyodide_2024_0_wasm32.whl", "segment.onnx", "worker.js"].map((path) => new URL(path, self.registration.scope).href),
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
  if (req.method !== "GET" || !assets.has(req.url)) return;
  event.respondWith(
    (async () => {
      let cache;
      try {
        cache = await caches.open(version);
        const hit = await cache.match(req);
        if (hit) return hit;
      } catch {}
      const response = await fetch(req);
      if (cache && response.ok && response.status === 200) {
        try {
          await cache.put(req, response.clone());
        } catch {}
      }
      return response;
    })(),
  );
});
