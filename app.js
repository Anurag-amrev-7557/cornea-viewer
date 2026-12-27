// Start fetching while the file picker is open. Only static assets are cached.
const compactDevice =
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1) ||
  (navigator.deviceMemory ?? 4) < 4;
let warmed = null,
  expiry;
function preheat() {
  if (
    warmed ||
    document.hidden ||
    navigator.connection?.saveData ||
    compactDevice
  )
    return;
  try {
    const w = (warmed = new Worker("worker.js"));
    function retire() {
      if (warmed === w) {
        w.terminate();
        warmed = null;
      }
    }
    w.onerror = retire;
    w.onmessage = (e) => {
      if (e.data.error) retire();
    };
    expiry = setTimeout(retire, 45000);
    w.postMessage({ warm: true });
  } catch {
    warmed = null;
  }
}
document.getElementById("choose").addEventListener("click", preheat);
async function onDevice(file, side) {
  const w = warmed;
  warmed = null;
  clearTimeout(expiry);
  try {
    return await processImage(w || new Worker("worker.js"), file, side);
  } catch (err) {
    if (!err.retry) throw err;
    return processImage(new Worker("worker.js"), file, side, true);
  }
}
function processImage(worker, file, side, single = false) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(
      () => finish(null, "Analysis timed out. Try a faster device."),
      240000,
    );
    function finish(value, error, retry = false) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      worker.terminate();
      if (error)
        reject(Object.assign(new Error(error), { retry: retry && !single }));
      else resolve(value);
    }
    worker.onerror = () =>
      finish(
        null,
        "On-device engine failed to load. Check your connection and browser support.",
        crossOriginIsolated,
      );
    worker.onmessage = ({ data }) => {
      if (data.message) {
        el("phase").textContent = data.message;
        return;
      }
      if (data.error) {
        finish(null, data.error, data.retry);
        return;
      }
      try {
        finish(JSON.parse(data.result));
      } catch {
        finish(null, "Cannot read the analysis result.");
      }
    };
    file
      .arrayBuffer()
      .then((buf) =>
        worker.postMessage(
          { file: buf, side, single, compact: compactDevice },
          [buf],
        ),
      )
      .catch(() => finish(null, "Cannot open this file."));
  });
}
if ("serviceWorker" in navigator)
  navigator.serviceWorker
    .register("./cache.js")
    .then(async () => {
      if (
        document.hidden ||
        navigator.connection?.saveData ||
        /2g/.test(navigator.connection?.effectiveType || "")
      )
        return;
      const registration = await navigator.serviceWorker.ready;
      registration.active?.postMessage("prepare");
    })
    .catch(() => {});

const views = Array.from(document.querySelectorAll(".viewport")),
  levels = [1, 1.5, 2, 3, 4, 6, 8];
let index = 0,
  x = 0.5,
  y = 0.5,
  drag = null;
const el = (id) => document.getElementById(id),
  clamp = (v, min, max) => Math.max(min, Math.min(v, max));
function draw() {
  const z = levels[index];
  if (el("ratio").textContent !== z + "×") el("ratio").textContent = z + "×";
  document.querySelector(".pair").classList.toggle("magnified", index > 0);
  el("less").setAttribute("aria-disabled", String(index === 0));
  el("more").setAttribute("aria-disabled", String(index === levels.length - 1));
  for (const view of views) {
    const { width: w, height: h } = view.getBoundingClientRect(),
      W = Math.min(w, (h * 333) / 600) * z,
      H = (W * 600) / 333;
    for (const img of view.querySelectorAll("img")) {
      x = W <= w ? 0.5 : clamp(x, w / (2 * W), 1 - w / (2 * W));
      y = H <= h ? 0.5 : clamp(y, h / (2 * H), 1 - h / (2 * H));
      Object.assign(img.style, {
        width: "333px",
        height: "600px",
        left: "0",
        top: "0",
        transform:
          "translate(" +
          (w / 2 - x * W) +
          "px," +
          (h / 2 - y * H) +
          "px) scale(" +
          W / 333 +
          ")",
      });
    }
  }
}
// Follow layout resizes immediately. Only animate user-initiated zoom.
let zoomTimer;
function zoom(i, animate = true) {
  clearTimeout(zoomTimer);
  views.forEach((v) => v.classList.toggle("zooming", animate));
  if (animate)
    zoomTimer = setTimeout(
      () => views.forEach((v) => v.classList.remove("zooming")),
      270,
    );
  index = clamp(i, 0, levels.length - 1);
  draw();
}
el("more").onclick = () => zoom(index + 1);
el("less").onclick = () => zoom(index - 1);
el("reset").onclick = () => zoom(0);
for (const v of views) {
  v.ondblclick = (e) => {
    const rect = v.firstElementChild.getBoundingClientRect();
    x = (e.clientX - rect.left) / rect.width;
    y = (e.clientY - rect.top) / rect.height;
    zoom(index === levels.length - 1 ? 0 : index + 2);
  };
  v.onpointerdown = (e) => {
    views.forEach((o) => o.classList.add("pan"));
    v.setPointerCapture(e.pointerId);
    drag = [e.clientX, e.clientY, x, y];
  };
  v.onpointermove = (e) => {
    if (!drag) return;
    let img = v.firstElementChild.getBoundingClientRect();
    x = drag[2] - (e.clientX - drag[0]) / img.width;
    y = drag[3] - (e.clientY - drag[1]) / img.height;
    draw();
  };
  v.onpointerup = (e) => {
    if (!drag || Math.hypot(e.clientX - drag[0], e.clientY - drag[1]) > 4)
      return;
    const rect = v.firstElementChild.getBoundingClientRect();
    if (el("target").getAttribute("aria-pressed") === "true") {
      mark(
        e.clientX - v.getBoundingClientRect().left,
        e.clientY - v.getBoundingClientRect().top,
      );
    } else if (index > 0 && e.detail < 2) {
      x = (e.clientX - rect.left) / rect.width;
      y = (e.clientY - rect.top) / rect.height;
      draw();
    }
  };
  v.onlostpointercapture = () => {
    drag = null;
    views.forEach((o) => o.classList.remove("pan"));
  };
}
window.onresize = draw;
new ResizeObserver(draw).observe(views[0]);
draw();
// Decorative cellular linework, independent of uploaded images.
function texture() {
  const c = el("pattern"),
    ctx = c.getContext("2d");
  ctx.scale(1.45, 1.45);
  ctx.translate(500, 500);
  let seed = 138;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const circle = (r) => {
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, 2 * Math.PI);
    ctx.stroke();
  };
  ctx.strokeStyle = "#68928b55";
  ctx.lineWidth = 1;
  circle(452);
  circle(422);
  for (let i = 0; i < 180; i++) {
    ctx.rotate(Math.PI / 90);
    ctx.beginPath();
    ctx.moveTo(452, 0);
    ctx.lineTo(i % 15 ? 458 : 474, 0);
    ctx.stroke();
  }
  for (let i = 0; i < 4; i++) {
    ctx.rotate(Math.PI / 2);
    ctx.fillStyle = "#145755";
    ctx.fillRect(443, -1, 19, 2);
    ctx.fillRect(451, -9, 2, 18);
  }
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, 410, 0, 2 * Math.PI);
  ctx.fillStyle = "#99e6db";
  ctx.shadowColor = "#04423a38";
  ctx.shadowBlur = 54;
  ctx.shadowOffsetY = 28;
  ctx.fill();
  ctx.clip();
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  const pts = [];
  for (let i = -9; i <= 9; i++)
    for (let j = -9; j <= 9; j++)
      pts.push([
        (j + 0.5 * (i % 2) + 0.69 * random()) * 66,
        (i + 0.62 * random()) * 57,
      ]);
  for (const [a, b] of pts) {
    const r = Math.hypot(a, b);
    if (r > 495) continue;
    let poly = [
      [-600, -600],
      [600, -600],
      [600, 600],
      [-600, 600],
    ];
    for (const [u, v] of pts) {
      if ((u === a && v === b) || Math.hypot(u - a, v - b) > 155) continue;
      const dist = ([x, y]) =>
        (x - (a + u) / 2) * (u - a) + (y - (b + v) / 2) * (v - b);
      const next = [];
      poly.forEach((p, i) => {
        const q = poly[(i + 1) % poly.length],
          m = dist(p),
          n = dist(q);
        if (m <= 0) next.push(p);
        if (m > 0 != n > 0)
          next.push(p.map((val, k) => val + ((q[k] - val) * m) / (m - n)));
      });
      poly = next;
    }
    const warp = ([x, y]) => {
      const k = 1.22 - 0.22 * (Math.hypot(x, y) / 410) ** 2;
      return [x * k, y * k];
    };
    const [x, y] = warp([a, b]);
    const nodes = poly.map(warp);
    // Share the exact rounded outline between the illustration and its loading layer.
    let outline = "";
    nodes.forEach(([u, v], i) => {
      const [w, z] = nodes[(i + 1) % nodes.length],
        [s, t] = nodes[(i + nodes.length - 1) % nodes.length];
      outline +=
        (i ? "L" : "M") + (0.83 * u + 0.17 * s) + " " + (0.83 * v + 0.17 * t);
      outline +=
        "Q" +
        u +
        " " +
        v +
        " " +
        (0.83 * u + 0.17 * w) +
        " " +
        (0.83 * v + 0.17 * z);
    });
    outline += "Z";
    const cell = new Path2D(outline);
    const trace = document.createElementNS(
      "http://www.w3.org/2000/svg",
      "path",
    );
    trace.setAttribute("d", outline);
    trace.setAttribute("pathLength", "1");
    // Three neighbouring groups light up in sequence, with a small offset per cell.
    const distances = [
      Math.hypot(x + 210, y - 15),
      Math.hypot(x - 130, y + 195),
      Math.hypot(x - 130, y - 195),
    ];
    const distance = Math.min(...distances);
    const phase =
      distances.indexOf(distance) * 1200 + distance * 4 + 130 * Math.sin(a + b);
    trace.style.animationDelay = (phase % 3600) - 3600 + "ms";
    el("traces").append(trace);
    const light =
      16 +
      32 * random() ** 2 +
      17 * Math.cos(x / 110 + y / 170) +
      14 * Math.sin(y / 105) +
      (12 * r) / 410;
    const hue = 173 + 16 * Math.sin((x - y) / 155) + 10 * random();
    const fill = ctx.createRadialGradient(x - 9, y - 11, 1, x, y, 52);
    const color = (l) => "hsl(" + hue + " 76% " + clamp(l, 8, 96) + "%)";
    fill.addColorStop(0, color(light + 14));
    fill.addColorStop(0.6, color(light));
    fill.addColorStop(0.87, color(light - 12));
    fill.addColorStop(1, color(light + 13));
    ctx.fillStyle = fill;
    ctx.fill(cell);
    ctx.lineWidth = 2.6;
    ctx.strokeStyle = "#032d3a55";
    ctx.stroke(cell);
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = "#d4fff3cd";
    ctx.stroke(cell);
  }
  const glaze = ctx.createRadialGradient(-135, -150, 15, 0, 0, 410);
  glaze.addColorStop(0, "#e9fffeb5");
  glaze.addColorStop(0.55, "#eafff611");
  glaze.addColorStop(0.89, "#032a3f66");
  glaze.addColorStop(0.985, "#09706a44");
  glaze.addColorStop(1, "#dffffbde");
  ctx.fillStyle = glaze;
  ctx.fillRect(-415, -415, 830, 830);
  ctx.restore();
}
texture();
function hideOptions(list) {
  list.hidden = true;
  list.inert = true;
  list
    .closest(".picker")
    .querySelector("button")
    .setAttribute("aria-expanded", "false");
}
function picker(id, options, current, choose) {
  const button = el(id),
    list = el(id + "s");
  button.textContent = options[current];
  button.setAttribute(
    "aria-label",
    (id === "side" ? "Panel" : "Overlay") + ", " + options[current],
  );
  button.disabled = options.length < 2;
  if (id === "side") button.parentElement.hidden = button.disabled;
  button.selectedIndex = current;
  function close() {
    hideOptions(list);
  }
  function open() {
    list.hidden = false;
    list.inert = false;
    button.setAttribute("aria-expanded", "true");
    const selected = list.children[button.selectedIndex];
    selected.focus({ preventScroll: true });
    list.scrollTop +=
      selected.getBoundingClientRect().top -
      list.getBoundingClientRect().top -
      4;
  }
  list.replaceChildren(
    ...options.map((label, i) => {
      const option = document.createElement("button");
      option.setAttribute("role", "option");
      option.tabIndex = -1;
      option.textContent =
        id === "layer" && i === 4 ? "Suspected guttata, not validated" : label;
      option.setAttribute("aria-selected", i === current);
      option.onclick = () => {
        close();
        button.focus({ preventScroll: true });
        if (button.selectedIndex === i || (id === "side" && !discardAllowed()))
          return;
        button.selectedIndex = i;
        button.textContent = label;
        button.setAttribute(
          "aria-label",
          (id === "side" ? "Panel" : "Overlay") + ", " + label,
        );
        Array.from(list.children).forEach((o, j) =>
          o.setAttribute("aria-selected", i === j),
        );
        choose(i);
        if (id === "layer" && viewToggle.offsetWidth) {
          closeTools();
          viewToggle.focus({ preventScroll: true });
        }
      };
      return option;
    }),
  );
  button.onclick = () => (list.hidden ? open() : close());
  button.onkeydown = (e) => {
    if (["ArrowDown", "ArrowUp"].includes(e.key)) {
      e.preventDefault();
      open();
    }
  };
  list.onkeydown = (e) => {
    const i = Array.from(list.children).indexOf(e.target),
      n = options.length;
    const next = {
      ArrowDown: (i + 1) % n,
      ArrowUp: (i + n - 1) % n,
      Home: 0,
      End: n - 1,
    }[e.key];
    if (e.key === "Escape") {
      close();
      button.focus();
    }
    if (next !== undefined) {
      e.preventDefault();
      list.children[next].focus();
    }
  };
  list.onpointerdown = (e) => {
    if (e.pointerType === "mouse") e.preventDefault();
  };
  button.parentElement.onfocusout = (e) => {
    if (e.relatedTarget && !button.parentElement.contains(e.relatedTarget))
      close();
  };
  close();
}
document.addEventListener("pointerdown", (e) => {
  for (const list of document.querySelectorAll(
    "[role=listbox]:not([hidden])",
  )) {
    if (!list.closest(".picker").contains(e.target)) {
      hideOptions(list);
    }
  }
});
const fields = [
  ["CD", "Cell density", "cells/mm²"],
  ["AVG", "Mean cell area", "µm²"],
  ["SD", "Area SD", "µm²"],
  ["CV", "Variation", "%"],
  ["6A", "Hexagonality", "%"],
];
let file, data;
const viewerBar = el("viewerBar");
const viewToggle = el("viewToggle");
const compactView = matchMedia("(max-width: 1030px)");
compactView.addEventListener("change", closeTools);
function closeTools() {
  el("viewerTools").inert = compactView.matches;
  viewerBar
    .querySelectorAll("[role=listbox]:not([hidden])")
    .forEach(hideOptions);
  viewToggle.setAttribute("aria-expanded", "false");
}
viewToggle.onclick = () => {
  if (viewToggle.getAttribute("aria-expanded") === "true") closeTools();
  else {
    el("viewerTools").inert = false;
    viewToggle.setAttribute("aria-expanded", "true");
  }
};
viewerBar.addEventListener("keydown", (event) => {
  if (
    event.key === "Escape" &&
    !event.target.closest('[role="listbox"]') &&
    viewToggle.getAttribute("aria-expanded") === "true"
  ) {
    closeTools();
    viewToggle.focus();
  }
});
// Snapshot only the screen change. Never hold up analysis for an animation.
async function switchScreen(update) {
  if (
    !document.startViewTransition ||
    document.body.classList.contains("still") ||
    document.hidden ||
    document.querySelector("dialog[open]")
  ) {
    update();
    return;
  }
  const transition = document.startViewTransition(update);
  await transition.updateCallbackDone;
}
function page(id) {
  for (const k of ["start", "busy", "workspace"]) el(k).hidden = id !== k;
  el("drop").hidden = id === "workspace";
  el("actions").hidden = id !== "workspace";
  viewerBar.hidden = id !== "workspace";
  closeTools();
  el("drop").classList.toggle("processing", id === "busy");
  if (id === "busy") {
    el("busy").focus({ preventScroll: true });
    announce("Analysis in progress. Tracing cell borders.");
  }
  document.title =
    {
      start: "Open image",
      busy: "Analysing image",
      workspace: "Panel analysis",
    }[id] + " · Cornea";
  el("file").disabled = id !== "start";
  el("error").hidden = true;
  window.scrollTo(0, 0);
}
function clear() {
  clearTimeout(speech);
  el("announcement").textContent = "";
  file = data = null;
  el("file").value = "";
  for (const k of ["raw", "underlay", "overlay"]) el(k).removeAttribute("src");
  el("download").removeAttribute("href");
  for (const k of [
    "metrics",
    "extra",
    "stats",
    "count",
    "warnings",
    "note",
    "caption",
    "legend",
    "side",
    "sides",
    "layers",
    "layer",
  ])
    el(k).replaceChildren();
  el("review").hidden = true;
  page("start");
  el("choose").focus({ preventScroll: true });
}
el("choose").onclick = () => el("file").click();
function discardAllowed() {
  return (
    !Array.from(el("extra").querySelectorAll("input")).some(
      (i) => i.value || i.validity.badInput,
    ) ||
    confirm("Discard the manually entered report values? Cancel to keep them.")
  );
}
el("clear").onclick = () => {
  if (discardAllowed()) switchScreen(clear);
};
el("file").onchange = (e) => load(e.target.files[0]);

const drop = el("drop");
window.ondragover = (e) => e.preventDefault();
window.ondrop = (e) => e.preventDefault();
drop.ondragover = (e) => {
  e.preventDefault();
  drop.classList.add("over");
};
drop.ondragleave = () => drop.classList.remove("over");
drop.ondrop = (e) => {
  e.preventDefault();
  drop.ondragleave();
  load(e.dataTransfer.files[0]);
};
async function load(f, side = "") {
  if (!f || !el("busy").hidden) return;
  el("phase").textContent = side
    ? "Processing the " + side.toLowerCase() + " panel"
    : "Segmenting cells";
  try {
    if (side) await switchScreen(() => page("busy"));
    else page("busy");
    if (f.size > 16 * 1024 * 1024) throw Error("Choose a file under 16 MiB.");
    const out=await onDevice(f,side);
    if(out.error) throw new Error(out.error);
    data = out;
    file = f;
    el("phase").textContent = "Preparing overlays";
    await Promise.all(
      [out.raw, ...out.images, ...out.dark, ...Object.values(out.report)].map(
        (src) => {
          const img = new Image();
          img.src = src;
          return img.decode();
        },
      ),
    );
    picker(
      "side",
      out.sides.map((s) => s + " panel"),
      out.sides.indexOf(out.side),
      (i) => load(file, data.sides[i]),
    );
    picker(
      "layer",
      [
        "Cell borders",
        "CV cells",
        "Closed territories",
        "Six neighbours",
        "Dark regions",
      ],
      0,
      layer,
    );
    document.querySelector("aside").scrollTop = 0;
    el("raw").src = el("underlay").src = data.raw;
    el("strength").value = 100;
    blend();
    el("target").setAttribute("aria-pressed", "false");
    hideTargets();
    el("download").href = "data:application/zip;base64," + data.archive;

    el("borders").checked = false;
    el("gaps").checked = true;
    el("uncertainMask").checked = false;
    results();
    await switchScreen(() => {
      page("workspace");
      layer();
      zoom(0, false);
      if (!el("settings").open) el("workspace").focus({ preventScroll: true });
    });
    announce(
      out.side +
        " panel. " +
        out.result.instances +
        " cells outlined. " +
        (out.result.measurements
          ? "Measurements available."
          : "Measurements withheld. " + out.result.reason),
    );
  } catch (err) {
    await switchScreen(() => {
      clear();
      el("error").hidden = false;
      el("error").textContent =
        err instanceof TypeError
          ? "Unable to load the on-device engine. Check your browser and connection."
          : err.message;
      if (!el("settings").open) el("error").focus();
    });
  }
}
function table(cols, rows) {
  return (
    "<table><thead><tr>" +
    cols.map((c) => '<th scope="col">' + c + "</th>").join("") +
    "</tr></thead><tbody>" +
    rows
      .map(
        (row) =>
          "<tr>" +
          row
            .map((v, i) =>
              i === 0
                ? '<td role="rowheader">' + v + "</td>"
                : "<td>" + (v ?? "—") + "</td>",
            )
            .join("") +
          "</tr>",
      )
      .join("") +
    "</tbody></table>"
  );
}
function connectTabs(listId, contentId) {
  const tabs = Array.from(el(listId).querySelectorAll('[role="tab"]'));
  function selectTab(tab) {
    for (const button of tabs) {
      const active = button === tab;
      button.setAttribute("aria-selected", String(active));
      button.tabIndex = active ? 0 : -1;
      el(button.getAttribute("aria-controls")).hidden = !active;
    }
    el(contentId).scrollTop = 0;
  }
  tabs.forEach((tab, i) => {
    tab.onclick = () => selectTab(tab);
    tab.onkeydown = (event) => {
      const n = tabs.length;
      const index = {
        ArrowLeft: (i + n - 1) % n,
        ArrowRight: (i + 1) % n,
        Home: 0,
        End: n - 1,
      }[event.key];
      if (index === undefined) return;
      event.preventDefault();
      selectTab(tabs[index]);
      tabs[index].focus();
    };
  });
  return () => selectTab(tabs[0]);
}
const resetDetails = connectTabs("detailTabs", "extra");
const resetHelp = connectTabs("helpTabs", "helpBody");
function metricLabel(key, name, unit) {
  return `<span class="metricName">${name}</span><span class="metricMeta">${key} · ${unit}</span>`;
}
el("showDetails").onclick = () => {
  el("measurementDetails").showModal();
  el("measurementDetails").scrollTop = 0;
};
function results() {
  const r = data.result,
    v = r.measurements,
    report = !!data.report.CD;
  const sens =
    r.max_absolute_change_omitting_one_closed_cell_fixed_CV_and_graph;
  el("warnings").replaceChildren();
  const flags = [r.segmentation_warning];
  if (!v) flags.push("Measurements withheld. " + r.reason);
  else {
    const high = Object.keys(sens).filter(
      (k) => sens[k] > 0.05 * Math.abs(v[k]),
    );
    if (high.length)
      flags.push(
        "Omitting one territory can change " + high.join(", ") + " by over 5%.",
      );
  }
  for (const warning of flags.filter(Boolean)) {
    const p = document.createElement("div");
    p.className = "warn";
    p.textContent = warning;
    el("warnings").append(p);
  }
  el("metrics").innerHTML = table(
    ["Metric", "Estimate", ...(report ? ["Tomey"] : [])],
    fields.map(([k, n, u]) => [
      `<span class="code">${k}</span><span class="desc">${n}</span>`,
      `<b>${v ? v[k].toFixed(1) : "—"}</b><span class="unit">${u}</span>`,
      ...(report
        ? [`<img alt="Tomey reference ${k}" src="${data.report[k]}">`]
        : []),
    ]),
  );
  el("metrics").classList.toggle("compared", report);
  el("note").hidden = !report;
  el("note").textContent = report ? "Tomey values are reference crops." : "";
  el("count").textContent = r.instances;
  el("extra").replaceChildren();
  el("showDetails").hidden = !v;
  if (!v) return;
  const comparison = table(
    ["Metric", "Estimate", "Report", "Difference", "Relative"],
    fields.map(([k, n, u]) => [
      metricLabel(k, n, u),
      `<strong>${v[k].toFixed(1)}</strong>`,
      `<div class="reportEntry">${report ? `<img alt="Tomey reference ${k}" src="${data.report[k]}">` : ""}<input aria-label="${k} ${n} report value in ${u}" aria-describedby="instructions entryFeedback" inputmode="decimal" type="number" min="0" step="any" ${k === "6A" ? 'max="100"' : ""}></div>`,
      "—",
      "—",
    ]),
  );
  const sensitivity = table(
    ["Metric", "Estimate", "Max change", "Relative"],
    fields
      .filter(([k]) => k !== "CV")
      .map(([k, n, u]) => {
        const baseline = Math.abs(v[k]);
        const change = sens[k];
        const relative = baseline
          ? ((100 * change) / baseline).toFixed(2) + "%"
          : "—";
        return [
          metricLabel(k, n, u),
          v[k].toFixed(1),
          `<strong>${change.toFixed(2)}</strong> <span class="changeUnit">${k === "6A" ? "points" : u}</span>`,
          change > 0.05 * baseline
            ? `<span class="flag">Flag · ${relative}</span>`
            : relative,
        ];
      }),
  );
  const cells = table(
    ["Cell ID", "CV area", "Closed area", "Sides"],
    data.cells.map((c) => [
      c.R164_id,
      c.CV_area_um2?.toFixed(1),
      c.closed_area_um2?.toFixed(1),
      c.neighbours,
    ]),
  );
  el("extra").innerHTML = `
    <section id="comparison" role="tabpanel" aria-labelledby="compareTab">
      <p id="instructions">Enter nonnegative report values. For 6A, enter a percentage from 0 to 100.</p>
      <p id="entryFeedback" role="alert"></p>
      ${comparison}
      <p class="detailNote">Difference = estimate − report. Relative difference = difference ÷ report, shown as a percentage. Relative difference is undefined at zero. Entries stay out of downloads.</p>
    </section>
    <section id="sensitivity" role="tabpanel" aria-labelledby="sensitivityTab" tabindex="0" hidden>
      <p>Largest change in each estimate when one closed cell territory is omitted. CV and the neighbour relationships stay fixed.</p>
      ${sensitivity}
      <p class="detailNote">Relative change uses the original estimate as its baseline. A change above 5% triggers a research flag.</p>
    </section>
    <section id="contributing" role="tabpanel" aria-labelledby="cellsTab" hidden>
      <dl class="cellTotals">
        <div><dt>CV cells</dt><dd>${r.dispersion_cells}</dd></div>
        <div><dt>Closed territories</dt><dd>${r.closed_cells}</dd></div>
        <div><dt>Six neighbours</dt><dd>${r.six_neighbour_count}</dd></div>
      </dl>
      <p>Measurements use an independent set of cells. Dashes mark excluded values.</p>
      <div class="scroll" tabindex="0" role="region" aria-label="Contributing cell table">${cells}</div>
      <p class="detailNote">Areas in µm² · Calibrated to machine reports, approximate.</p>
    </section>`;
  resetDetails();
  el("extra")
    .querySelectorAll("input")
    .forEach(
      (input, i) =>
        (input.oninput = () => {
          const t = input.closest("tr").cells,
            ref = input.valueAsNumber,
            d = v[fields[i][0]] - ref,
            ok = input.validity.valid && Number.isFinite(d);
          input.setAttribute("aria-invalid", String(!input.validity.valid));
          const invalid = Array.from(
            el("extra").querySelectorAll("input"),
          ).flatMap((field, j) =>
            field.validity.valid
              ? []
              : [
                  fields[j][0] +
                    (j === 4
                      ? " must be between 0 and 100."
                      : " must be zero or greater."),
                ],
          );
          el("entryFeedback").textContent = invalid.join(" ");
          if (ok)
            announce(
              fields[i][0] +
                " difference " +
                d.toFixed(2) +
                (ref
                  ? ", relative " + ((100 * d) / ref).toFixed(1) + " percent."
                  : ". Relative change unavailable."),
            );
          t[3].textContent = ok ? d.toFixed(2) : "—";
          t[4].textContent =
            ok && ref ? ((100 * d) / ref).toFixed(1) + "%" : "—";
        }),
    );
}
function blend() {
  const v = el("strength").value;
  el("overlay").style.opacity = v / 100;
  el("percent").textContent = v + "%";
  el("strength").setAttribute("aria-valuetext", v + " percent");
  el("strength").style.setProperty("--level", v + "%");
}
el("strength").oninput = blend;
function hideTargets() {
  views.forEach((v) => v.classList.remove("aim"));
}
el("target").onclick = () => {
  const active = el("target").getAttribute("aria-pressed") === "true";
  el("target").setAttribute("aria-pressed", String(!active));
  hideTargets();
  if (!active) mark(views[0].clientWidth / 2, views[0].clientHeight / 2);
};
for (const view of views) {
  view.addEventListener("pointermove", (e) => {
    if (el("target").getAttribute("aria-pressed") !== "true") return;
    const rect = view.getBoundingClientRect(),
      im = view.firstElementChild.getBoundingClientRect();
    if (
      e.clientX < im.left ||
      e.clientX > im.right ||
      e.clientY < im.top ||
      e.clientY > im.bottom
    )
      return hideTargets();
    views.forEach((v) => {
      v.style.setProperty("--x", e.clientX - rect.left + "px");
      v.style.setProperty("--y", e.clientY - rect.top + "px");
      v.classList.add("aim");
    });
  });
  view.addEventListener("pointerleave", (e) => {
    if (e.pointerType === "mouse") hideTargets();
  });
}
function layer() {
  const i = el("layer").selectedIndex,
    s = data.stats;
  el("review").inert = el("review").hidden = i !== 4;
  // The caption already identifies the default overlay.
  const key = el("legend").parentElement;
  key.inert = key.hidden = i === 0;
  el("overlay").src =
    i === 4
      ? data.dark[
          Number(el("gaps").checked) + 2 * Number(el("borders").checked)
        ]
      : data.images[i];
  el("caption").textContent = [
    "Cell borders",
    "CV cells",
    "Closed territories",
    "Six neighbours",
    s.status,
  ][i];
  el("legend").style.setProperty(
    "--dot",
    ["#30f5cd", "#ffc324", "#cda6ff", "#30f5cd", "#ff628e"][i],
  );
  el("legend").textContent = [
    "Cell borders",
    "Amber · Interior cells used for CV and SD",
    "Lavender · Territories used for CD, AVG, SD and 6A",
    "Green · Six neighbours   /   Lavender · Other closed territories",
    "Pink · " +
      s.status +
      (el("gaps").checked ? "   /   Lavender · Uncertain, excluded" : "") +
      (el("borders").checked ? "   /   Green · Cell borders" : ""),
  ][i];
  const high = el("mono").checked && !!data.outlines;
  const unsure = high && el("uncertainMask").checked;
  el("blend").hidden = high;
  el("overlay").style.opacity = high ? 1 : el("strength").value / 100;
  el("uncertainOnly").hidden = !high;
  for (const key of ["borders", "gaps"]) el(key).parentElement.hidden = high;
  el("save").textContent = high
    ? "Save colour preview"
    : "Save captioned overlay";
  if (high) {
    el("overlay").src =
      i === 4 ? (unsure ? data.uncertain : data.candidates) : data.outlines[i];
    el("legend").style.setProperty("--dot", "white");
    el("legend").textContent =
      "White · " +
      [
        "Cell borders",
        "CV cell borders",
        "Closed territories",
        "Six-neighbour territories only",
        unsure ? "Uncertain tissue only, excluded" : s.status,
      ][i];
    if (i === 4 && unsure) el("caption").textContent = "Uncertain tissue";
  }
  const counts = [
    data.result.instances,
    data.result.dispersion_cells,
    data.result.closed_cells,
    data.result.six_neighbour_count,
  ];
  el("raw").alt =
    (data.sides.length > 1 ? data.side + " " : "") +
    "Grayscale micrograph, 333 by 600 pixels.";
  el("overlay").alt =
    el("caption").textContent +
    ". " +
    (i === 4
      ? unsure
        ? "Uncertain tissue only."
        : s.regions +
          " connected regions, " +
          s.panel_percent +
          " percent of panel."
      : (counts[i] ?? 0) + " cells highlighted.") +
    " " +
    el("legend").textContent;
  announce(el("overlay").alt);
  el("stats").innerHTML =
    "<b>" +
    s.status +
    "</b><br>" +
    s.regions +
    " regions · " +
    s.pixels +
    " candidate pixels · " +
    s.panel_percent.toFixed(2) +
    "% of panel" +
    table(
      ["Size (px²)", "Regions", "Pixels"],
      ["small", "medium", "large"].map((k, j) => [
        ["40–399", "400–1,599", "≥1,600"][j],
        s.counts[k],
        s.area_by_size[k],
      ]),
    ) +
    '<p class="fine">Large regions may be missed. Blur and shadows can mimic candidates. The outer 12 pixels are excluded. Only candidate pixels count. Cell measurements stay unchanged.</p>';
  draw();
}
for (const id of ["borders", "gaps", "uncertainMask"]) el(id).onchange = layer;
el("save").onclick = async () => {
  const c = document.createElement("canvas"),
    ctx = c.getContext("2d"),
    im = new Image();
  c.width = 333;
  c.height = 688;
  const green = el("borders").checked,
    lavender = el("gaps").checked;
  im.src = data.dark[Number(lavender) + 2 * Number(green)];
  const notice = data.stats.status;
  await im.decode();
  ctx.fillStyle = "#102731";
  ctx.fillRect(0, 0, 333, 688);
  ctx.drawImage(im, 0, 38);
  ctx.fillStyle = "#ff92ad";
  ctx.font = "bold 15px sans-serif";
  ctx.fillText(notice, 8, 24);
  ctx.fillStyle = "white";
  ctx.font = "12px sans-serif";
  ctx.fillText(
    "Pink = review only" + (green ? "    Green = Cell borders" : ""),
    8,
    656,
  );
  ctx.fillText(
    lavender ? "Lavender = uncertain, excluded" : "Uncertain areas hidden",
    8,
    675,
  );
  const a = document.createElement("a");
  a.download = "suspected_guttata_not_validated.png";
  a.href = c.toDataURL();
  a.click();
};

let speech;
function announce(message) {
  clearTimeout(speech);
  speech = setTimeout(() => {
    el("announcement").textContent = message;
  }, 200);
}
function mark(left, top) {
  const view = views[0],
    img = view.firstElementChild.getBoundingClientRect(),
    box = view.getBoundingClientRect();
  const px = clamp(
    left,
    Math.max(0, img.left - box.left),
    Math.min(box.width, img.right - box.left) - 1,
  );
  const py = clamp(
    top,
    Math.max(0, img.top - box.top),
    Math.min(box.height, img.bottom - box.top) - 1,
  );
  for (const v of views) {
    v.style.setProperty("--x", px + "px");
    v.style.setProperty("--y", py + "px");
    v.classList.add("aim");
  }
  announce(
    "Column " +
      (1 + Math.floor((333 * (box.left + px - img.left)) / img.width)) +
      ", row " +
      (1 + Math.floor((600 * (box.top + py - img.top)) / img.height)),
  );
}
document.querySelector(".pair").onkeydown = (e) => {
  const arrows = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
  };
  if (e.key === "Home") {
    zoom(0);
    e.preventDefault();
    return;
  }
  if (!arrows[e.key]) return;
  e.preventDefault();
  const [dx, dy] = arrows[e.key],
    v = views[0],
    rect = v.firstElementChild.getBoundingClientRect();
  if (e.shiftKey && el("target").getAttribute("aria-pressed") === "true") {
    const px = parseFloat(v.style.getPropertyValue("--x")) || v.clientWidth / 2;
    const py =
      parseFloat(v.style.getPropertyValue("--y")) || v.clientHeight / 2;
    mark(px + (dx * rect.width) / 333, py + (dy * rect.height) / 600);
  } else {
    x += (dx * v.clientWidth * 0.15) / rect.width;
    y += (dy * v.clientHeight * 0.15) / rect.height;
    draw();
    announce(
      "View centred at " +
        Math.round(100 * x) +
        " percent across and " +
        Math.round(100 * y) +
        " percent down.",
    );
  }
};
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
function updateMotion() {
  const still = el("still").checked || reduced.matches;
  document.body.classList.toggle("still", still);
}
el("still").onchange = updateMotion;
reduced.addEventListener("change", updateMotion);
updateMotion();
for (const id of ["mono", "spaced"])
  el(id).onchange = () => {
    document.body.classList.toggle(id, el(id).checked);
    if (data && !el("workspace").hidden) layer();
  };
el("preferences").onclick = () => {
  resetHelp();
  el("settings").showModal();
  el("settings").scrollTop = 0;
};
el("settings").onclose = () => {
  if (!el("error").hidden) el("error").focus();
};
