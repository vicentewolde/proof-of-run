import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
// the app imports the GPX parser and proof encoder straight from ../circuits, so the browser and Node share them.
// share.html is the public page of one challenge, served by the server at /c/<id> with Open Graph tags filled in;
// passport.html is the runner passport, served at /p/<G...> the same way.
export default defineConfig({
  server: { fs: { allow: [".."] }, proxy: { "/api": "http://localhost:8787", "/zk": "http://localhost:8787" } },
  build: {
    target: "es2022", chunkSizeWarningLimit: 4000,
    rollupOptions: { input: { main: fileURLToPath(new URL("index.html", import.meta.url)), share: fileURLToPath(new URL("share.html", import.meta.url)),
      passport: fileURLToPath(new URL("passport.html", import.meta.url)) } },
  },
});
