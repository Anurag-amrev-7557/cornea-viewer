importScripts("pyodide.js");
// Shared memory is available only on a cross-origin isolated page.
const threads =
  self.crossOriginIsolated &&
  typeof SharedArrayBuffer !== "undefined" &&
  (navigator.deviceMemory ?? 4) >= 4
    ? Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 2) - 1))
    : 1;
const maps = [];
const keyStride = 640 * 373,
  keySize = keyStride * 12,
  queryStride = 600 * 333;
let current = 0,
  runner,
  failed,
  single = false;
const waiting = new Map(),
  completed = new Map();
let phase = "Starting analysis";
function progress(message) {
  phase = message;
  postMessage({ message });
}
function receive(id) {
  if (failed) return Promise.reject(failed);
  if (completed.has(id)) {
    const item = completed.get(id);
    completed.delete(id);
    return Promise.resolve(item);
  }
  return new Promise((resolve, reject) => waiting.set(id, { resolve, reject }));
}
function startRunner() {
  runner = new Worker("infer.js");
  function fail(reason) {
    failed = Error(reason);
    for (const pending of waiting.values()) pending.reject(failed);
    waiting.clear();
  }
  runner.onerror = (e) => fail(e.message);
  runner.onmessage = ({ data }) => {
    if (data.error) {
      fail(data.error);
      return;
    }
    if (waiting.has(data.id)) {
      waiting.get(data.id).resolve(data);
      waiting.delete(data.id);
    } else completed.set(data.id, data);
  };
  runner.postMessage({ threads: single ? 1 : threads });
  return receive("ready");
}
async function releaseModel(name) {
  if (self.serialMode) await serialNet.release(name, maps);
  else if (name === "segment")
    runner.postMessage(
      { spare: maps },
      maps.map((a) => a.buffer),
    );
  maps.length = current = 0;
}
async function network(name, x) {
  if (self.serialMode) {
    const view = x.getBuffer("f32");
    let input;
    try {
      input = view.data.slice();
    } finally {
      view.release();
    }
    const { map, heat } = await serialNet.predict(name, input);
    maps[current++] = map;
    return heat;
  }
  if (name === "segment") {
    const buf = x.getBuffer("f32");
    try {
      const input = buf.data.slice();
      runner.postMessage({ input }, [input.buffer]);
    } finally {
      buf.release();
    }
  }
  const { map, heat } = await receive(name + current);
  maps[current++] = map;
  return heat;
}
function forest(a, b, c, bias) {
  const x = a.getBuffer("f32"),
    n = b.getBuffer("f64"),
    r = c.getBuffer("i32");
  try {
    const nodes = n.data,
      xi = x.data,
      out = new Float64Array(x.shape[0]);
    for (let i = 0; i < out.length; i++) {
      let sum = bias;
      for (let root of r.data) {
        let k = root * 7;
        while (!nodes[k + 6]) {
          const value = xi[i * x.shape[1] + nodes[k + 1]];
          const left = Number.isNaN(value)
            ? nodes[k + 3]
            : value <= nodes[k + 2];
          k = nodes[k + (left ? 4 : 5)] * 7;
        }
        sum += nodes[k];
      }
      out[i] = sum;
    }
    return out;
  } finally {
    x.release();
    n.release();
    r.release();
  }
}
const stride = 648 * 384;
function decode(idx, points) {
  const p = points.getBuffer("i32");
  try {
    const a = maps[idx],
      out = new Float32Array(p.shape[0] * 1681);
    let k = 0;
    for (let i = 0; i < p.data.length; i += 2) {
      const cy = p.data[i] - 24,
        cx = p.data[i + 1] - 24;
      const center = (cy + 20) * 373 + cx + 20;
      const q = [];
      for (let j = 0; j < 18; j++)
        q.push(a[keySize + j * queryStride + cy * 333 + cx]);
      for (let y = -20; y <= 20; y++)
        for (let x = -20; x <= 20; x++) {
          const off = center + y * 373 + x;
          let score = 0;
          for (let j = 0; j < 12; j++) score += a[j * keyStride + off] * q[j];
          const u = x / 10,
            v = y / 10;
          out[k++] =
            score +
            u * q[12] +
            v * q[13] +
            u * u * q[14] +
            v * v * q[15] +
            u * v * q[16] +
            q[17];
        }
    }
    return out;
  } finally {
    p.release();
  }
}
async function initialize() {
  const filtersReady = fetch("filters.wasm")
    .then((r) => r.arrayBuffer())
    .then((b) => WebAssembly.instantiate(b));
  const preload = fetch("engine.zip").then((r) => r.arrayBuffer());
  if (self.serialMode) importScripts("infer.js");
  const ortReady = self.serialMode ? serialNet.init() : startRunner();
  ortReady.catch(() => {});
  const py = await loadPyodide({ indexURL: new URL("./", location.href).href });
  progress("Loading image tools");
  await py.loadPackage(["numpy", "scipy", "pillow"]);
  const zip = await preload;
  py.unpackArchive(zip, "zip");
  filters = (await filtersReady).instance.exports;
  progress("Starting the models");
  await ortReady;
  await py.runPythonAsync("from engine import run");
  return py;
}
let ready;
onmessage = async ({ data }) => {
  try {
    single = !!data.single;
    self.serialMode =
      single ||
      typeof Worker === "undefined" ||
      (navigator.deviceMemory ?? 4) < 4 ||
      /iPhone|iPad|iPod/.test(navigator.userAgent) ||
      data.compact;
    if (data.warm) {
      ready ??= initialize();
      await ready;
      return;
    }
    progress("Loading the on-device engine");
    const py = await (ready ??= initialize());
    progress("Reading the image");
    py.globals.set("payload", new Uint8Array(data.file));
    py.globals.set("side", data.side);
    const result = await py.runPythonAsync(
      "await run(bytes(payload.to_py()),side)",
    );
    postMessage({ result });
  } catch (e) {
    const detail = String(e);
    const hint =
      /out of memory|memory access|cannot enlarge|allocation failed|array buffer allocation|RangeError/i.test(
        detail,
      )
        ? "Memory limit reached. Close other tabs and retry."
        : /fetch|load failed|network|download|importScripts|integrity/i.test(
              detail,
            )
          ? "Engine download failed. Check the connection and reload."
          : /wasm|WebAssembly|backend|SIMD/i.test(detail)
            ? "The browser could not start the WebAssembly engine. Reload and retry."
            : "Analysis stopped. Reload and retry. If it repeats, report this step.";
    console.error(phase, hint);
    postMessage({
      retry: !self.serialMode,
      error: phase + " — " + hint,
    });
  } finally {
    maps.length = 0;
  }
};

let filters;
function filtered(image, kernel, r, reflect) {
  const src = image.getBuffer("f32"),
    k = kernel?.getBuffer("f32");
  try {
    const [h, w] = src.shape;
    if (
      h > 600 ||
      w > 333 ||
      r < 1 ||
      r >= Math.min(w, h) ||
      r > 174 ||
      (!k && r > 36)
    )
      throw Error("Unexpected filter dimensions");
    const buf = filters.memory.buffer;
    new Float32Array(buf, filters.src(), w * h).set(src.data);
    if (k) {
      new Float32Array(buf, filters.kernel(), r * 2 + 1).set(k.data);
      filters.gaussian(w, h, r, reflect);
    } else filters.box(w, h, r);
    return new Float32Array(buf, filters.dst(), w * h).slice();
  } finally {
    src.release();
    k?.release();
  }
}
