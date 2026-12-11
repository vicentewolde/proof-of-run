import { defineConfig } from "vite";
// the app imports the GPX parser and proof encoder straight from ../circuits, so the browser and Node share them
export default defineConfig({
  server: { fs: { allow: [".."] }, proxy: { "/api": "http://localhost:8787", "/zk": "http://localhost:8787" } },
  build: { target: "es2022", chunkSizeWarningLimit: 4000 },
});
