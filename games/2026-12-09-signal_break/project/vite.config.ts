import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { defineConfig, type Plugin } from "vite";
import wasm from "vite-plugin-wasm";

const root = dirname(fileURLToPath(import.meta.url));

// the debug tools' dev endpoints live beside them; the open-source copy has neither
// (a path variable, not a literal: typecheck must pass in the copy without the file)
const endpoints = join(root, "tools/dev/dev_endpoints.ts");
const devPlugins: Plugin[] = existsSync(endpoints) ? [(await import(pathToFileURL(endpoints).href)).devEndpoints] : [];

export default defineConfig(({ mode }) => ({
  // relative paths: a build works under any folder (harrymonkeyexe.com/game/<slug>/)
  base: "./",
  plugins: [wasm(), ...devPlugins],
  define: {
    // debug tools ship in dev and in `--mode test` builds (browser tests); never in release
    __DEBUG__: JSON.stringify(mode !== "production"),
  },
  server: { port: Number(process.env.PORT) || 5173, strictPort: false },
  build: {
    target: "es2022",
    outDir: mode === "test" ? "dist-test" : "dist",
    // raw .wasm for Rapier: streamed and compiled instead of base64-decoded from JS
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 800,
  },
}));
