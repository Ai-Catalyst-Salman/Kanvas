// Batch 14: onnxruntime-web's "./wasm" export (ort.wasm.bundle.min.mjs) ships without a "types"
// condition, so TypeScript can't see its declarations. Its API is onnxruntime-common's (the
// package's own types.d.ts says the same: 'onnxruntime-web/wasm' re-exports 'onnxruntime-common').
declare module "onnxruntime-web/wasm" {
  export * from "onnxruntime-common";
}
