importScripts("pyodide.js", "ort.wasm.min.js");
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = new URL("./", location.href).href;
const models = {},
  maps = [];
let current = 0;
function progress(message) {
  postMessage({ message });
}
function resetMaps() {
  current = 0;
}
async function network(name, x) {
  if (!models[name])
    models[name] = await ort.InferenceSession.create(name + ".onnx", {
      executionProviders: ["wasm"],
    });
  const buffer = x.getBuffer("f32");
  try {
    const input = new ort.Tensor("float32", buffer.data, [1, 3, 648, 384]);
    const { features } = await models[name].run({ image: input });
    const a = features.data;
    if (!maps[current]) maps[current] = new Float32Array(a.length);
    maps[current++].set(a);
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
      const center = p.data[i] * 384 + p.data[i + 1];
      const q = [];
      for (let j = 13; j < 31; j++) q.push(a[j * stride + center]);
      for (let y = -20; y <= 20; y++)
        for (let x = -20; x <= 20; x++) {
          const off = center + y * 384 + x;
          let score = 0;
          for (let j = 0; j < 12; j++)
            score += a[(1 + j) * stride + off] * q[j];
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
  progress("Loading the on-device engine");
  const ortReady = ort.InferenceSession.create("segment.onnx", {
    executionProviders: ["wasm"],
  });
  const py = await loadPyodide({ indexURL: new URL("./", location.href).href });
  await py.loadPackage(["numpy", "scipy", "pillow", "opencv-python"]);
  const res = await fetch("engine.zip");
  py.unpackArchive(await res.arrayBuffer(), "zip");
  models.segment = await ortReady;
  await py.runPythonAsync("from engine import run");
  return py;
}
let ready;
onmessage = async ({ data }) => {
  try {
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
      error:
        "Unable to complete on-device analysis. Try a current browser with more available memory.",
    });
  } finally {
    maps.length = 0;
  }
};
