importScripts("pyodide.js", "ort.wasm.min.js");
// Shared memory is available only on a cross-origin isolated page.
const threads =
  self.crossOriginIsolated &&
  typeof SharedArrayBuffer !== "undefined" &&
  (navigator.deviceMemory ?? 4) >= 4
    ? Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 2) - 1))
    : 1;
ort.env.wasm.numThreads = threads;
ort.env.wasm.wasmPaths = new URL("./", location.href).href;
const models = {},
  maps = [];
let current = 0;
function progress(message) {
  postMessage({ message });
}
async function releaseModel(name) {
  await models[name].release();
  delete models[name];
  current = 0;
}
// Only keys need the 20-pixel decoding halo. Query centres are in the native field.
const keyStride = 640 * 373,
  queryStride = 600 * 333,
  keySize = 12 * keyStride;
function pack(a) {
  const m = (maps[current] ??= new Float32Array(keySize + 18 * queryStride));
  current++;
  let offset = 0;
  for (let c = 1; c < 31; c++) {
    const pad = c <= 12 ? 4 : 24,
      width = c <= 12 ? 373 : 333;
    let src = c * stride + pad * 384 + pad;
    for (let row = pad; row < 648 - pad; row++, src += 384) {
      m.set(a.subarray(src, src + width), offset);
      offset += width;
    }
  }
}
async function network(name, x) {
  if (!models[name])
    models[name] = await ort.InferenceSession.create(binaries[name], {
      executionProviders: ["wasm"],
    });
  const buffer = x.getBuffer("f32");
  try {
    const input = new ort.Tensor("float32", buffer.data, [1, 3, 648, 384]);
    const { features } = await models[name].run({ image: input });
    const a = features.data;
    pack(a);
    const heat = a.slice(0, 648 * 384);
    features.dispose();
    return heat;
  } finally {
    buffer.release();
  }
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
  const preload = Promise.all(
    ["engine.zip", "control.onnx", "measure.onnx"].map(async (f) =>
      (await fetch(f)).arrayBuffer(),
    ),
  );
  const start = async () => {
    const bytes = await (await fetch("segment.onnx")).arrayBuffer();
    const session = ort.InferenceSession.create(bytes, {
      executionProviders: ["wasm"],
    });
    if (ort.env.wasm.numThreads === 1) return session;
    // A browser may advertise shared memory but block nested worker creation.
    let timer;
    try {
      return await Promise.race([
        session,
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(Error("CPU threads failed to start")),
            15000,
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  };
  const ortReady = start();
  ortReady.catch(() => {});
  const py = await loadPyodide({ indexURL: new URL("./", location.href).href });
  await py.loadPackage(["numpy", "scipy", "pillow", "opencv-python"]);
  const [zip, control, measure] = await preload;
  binaries = { control, measure };
  py.unpackArchive(zip, "zip");
  models.segment = await ortReady;
  await py.runPythonAsync("from engine import run");
  return py;
}
let ready, binaries;
onmessage = async ({ data }) => {
  try {
    if (data.single) ort.env.wasm.numThreads = 1;
    if (data.warm) {
      ready ??= initialize();
      await ready;
      return;
    }
    progress("Loading the on-device engine");
    const py = await (ready ??= initialize());
    py.globals.set("payload", new Uint8Array(data.file));
    py.globals.set("side", data.side);
    const result = await py.runPythonAsync(
      "await run(bytes(payload.to_py()),side)",
    );
    postMessage({ result });
  } catch (e) {
    console.error(String(e));
    postMessage({
      retry: ort.env.wasm.numThreads > 1,
      error:
        "Unable to complete on-device analysis. Try a current browser with more available memory.",
    });
  } finally {
    maps.length = 0;
  }
};
