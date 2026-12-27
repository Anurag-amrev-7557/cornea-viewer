# Cornea · on-device viewer

[Open the viewer](https://anurag-amrev-7557.github.io/cornea-viewer/)

This site runs corneal endothelial image analysis inside a dedicated web worker. It supports native 333 × 600 micrographs and supported 1024 × 692 Tomey EM-4000 Photo screens. Use Open image, wait for the local computation, then select a layer or export results. The initial analysis downloads approximately 60 MiB of application resources. If supported, the browser caches these resources for reuse. Images and report entries are not uploaded by the application.

Use a modern 64-bit browser with WebAssembly SIMD and sufficient free memory. Older phones may be slow or run out of memory. The worker is released after each analysis. This is research software with no clinical validation. Cell borders and measurements use separate pipelines. Browser arithmetic can change individual boundaries and measurements compared with the original Python implementation. Suspected guttata are unvalidated and calibration is approximate.

The public files include three ONNX neural networks and numerical decision trees inside engine.zip. No image dataset is included. The static build uses Pyodide 0.27.7, CPython, NumPy, SciPy, OpenBLAS, Pillow, OpenCV and ONNX Runtime Web 1.22.0. See the licenses directory and the license files in individual packages. Pyodide source is available from https://github.com/pyodide/pyodide/tree/0.27.7 and ONNX Runtime from https://github.com/microsoft/onnxruntime/tree/v1.22.0.
