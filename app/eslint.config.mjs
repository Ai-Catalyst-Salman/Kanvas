import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Batch 9: vendored tesseract.js worker/core copied by scripts/copy-ocr-assets.mjs (not our source).
    "public/ocr/**",
    // Batch 14: vendored onnxruntime-web glue copied by scripts/copy-ort-assets.mjs (not our source).
    "public/ort/**",
    // Batch 35: vendored pdf.js worker / wasm glue copied by scripts/copy-pdfjs-assets.mjs (not our source).
    "public/pdfjs/**",
  ]),
]);

export default eslintConfig;
