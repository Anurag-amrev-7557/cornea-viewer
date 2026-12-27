# Cornea · on-device viewer

[Open the viewer](https://anurag-amrev-7557.github.io/cornea-viewer/)

This site runs corneal endothelial image analysis inside a dedicated web worker. It supports native 333 × 600 micrographs and supported 1024 × 692 Tomey EM-4000 Photo screens. Use Open image, wait for the local computation, then select a layer or export results. The initial analysis downloads approximately 30 MiB of application resources before HTTP compression. If supported, the browser caches these resources for reuse. Images and report entries are not uploaded by the application.

Use a modern 64-bit browser with WebAssembly SIMD and sufficient free memory. Older phones may be slow or run out of memory. The worker is released after each analysis. This is research software with no clinical validation. Cell borders and measurements use separate pipelines. Browser arithmetic can change individual boundaries and measurements compared with the original Python implementation. Suspected guttata are unvalidated and calibration is approximate.

The public files include three ONNX neural networks and numerical decision trees inside engine.zip. No image dataset is included. The static build uses Pyodide 0.27.7, CPython, NumPy, SciPy, Pillow and ONNX Runtime Web 1.22.0. See the licenses directory and the license files in individual packages. Pyodide source is available from https://github.com/pyodide/pyodide/tree/0.27.7 and ONNX Runtime from https://github.com/microsoft/onnxruntime/tree/v1.22.0.

## Browser performance update

The app uses a trimmed Pyodide runtime. The bundled wheels are application-specific subsets. Unused developer resources, unused codecs, example cascades and unrelated SciPy modules were excluded. A small WebAssembly module handles Gaussian and box filters. The logistic function and neighbour queries retain their original kernels. No OpenBLAS runtime is loaded. The OpenBLAS notice remains for attribution.

The app prepares static assets on the import screen unless data saving or a slow connection is detected. On supported devices, it starts the engine when the image picker opens and overlaps network execution with cell analysis. iPhones, iPads and low-memory browsers use one analysis worker, reuse feature buffers and run the networks sequentially to reduce peak demand. This can take longer. If a step fails, include the displayed stage and browser version in your report, without including any patient information. Each network can run single-threaded without shared memory. On subsequent visits, when cross-origin isolation and sufficient resources are available, the viewer uses up to four CPU threads. Waiting time varies by hardware, browser, cache and network.

All 17 neural network passes are retained for a typical panel. The engine retains only the spatial region required by the query decoder, releases inference sessions between networks and computes the common exclusion grid once. The browser comparison on three synthetic fixtures found identical decoded label maps, overlay pixels, CSV records and measurement JSON versus the initial browser release. This is a regression check, not clinical validation.
