(() => {
  // One network worker owns all sessions, reusing inputs across the two models.
  importScripts("ort.wasm.min.js");
  ort.env.wasm.wasmPaths = new URL("./", location.href).href;
  const stride = 648 * 384;
  const inputs = [],
    spare = [];
  let session, binaries;
  // Only keys need the 20-pixel decoding halo. Query centres are in the native field.
  const keyStride = 640 * 373,
    queryStride = 600 * 333,
    keySize = 12 * keyStride;
  function pack(a, recycled) {
    const m = recycled ?? new Float32Array(keySize + 18 * queryStride);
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
    return m;
  }

  async function init(threads) {
    ort.env.wasm.numThreads = threads;
    const preload = Promise.all(
      ["control.onnx", "measure.onnx"].map(async (f) =>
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

    [session, binaries] = await Promise.all([start(), preload]);
  }
  async function predict(id, input) {
    const t = new ort.Tensor("float32", input, [1, 3, 648, 384]);
    const { features } = await session.run({ image: t });
    const a = features.data;
    const map = pack(a, spare.pop());
    const heat = a.slice(0, stride);
    features.dispose();
    if (self.serialMode) return { map, heat };
    postMessage({ id, map, heat }, [map.buffer, heat.buffer]);
  }
  async function startRemaining() {
    await session.release();
    session = await ort.InferenceSession.create(binaries[0], {
      executionProviders: ["wasm"],
    });
    await predict("control0", inputs[0]);
    await session.release();
    session = await ort.InferenceSession.create(binaries[1], {
      executionProviders: ["wasm"],
    });
    for (let i = 0; i < 8; i++) {
      await predict("measure" + i, inputs[i]);
      inputs[i] = null;
    }
    await session.release();
    close();
  }
  // Memory-constrained browsers execute in the analysis worker. Each input
  // is recreated from the same source, so no transformed panel needs retaining.
  if (self.serialMode) {
    self.serialNet = {
      init: () => init(1),
      predict,
      async release(name, used) {
        await session.release();
        session = null;
        spare.push(...used);
        if (name === "measure") {
          spare.length = 0;
          return;
        }
        session = await ort.InferenceSession.create(
          binaries[name === "segment" ? 0 : 1],
          { executionProviders: ["wasm"] },
        );
      },
    };
    return;
  }
  onmessage = async ({ data }) => {
    try {
      if (data.spare) {
        spare.push(...data.spare);
        return;
      }
      if (data.threads) {
        await init(data.threads);
        postMessage({ id: "ready" });
        return;
      }
      const i = inputs.length;
      inputs.push(data.input);
      await predict("segment" + i, data.input);
      if (i === 7) await startRemaining();
    } catch (e) {
      postMessage({ error: String(e) });
    }
  };
})();
