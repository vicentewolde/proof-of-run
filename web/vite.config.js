import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
// the app imports the GPX parser and proof encoder straight from ../circuits, so the browser and Node share them.
// share.html is the public page of one challenge, served by the server at /c/<id> with Open Graph tags filled in;
// passport.html is the runner passport, served at /p/<G...> the same way.
// event.html is an event's invite page, served at /e/<id>?code=… the same way.
// duel.html is a 1-to-1 duel's page, served at /d/<id>?code=… the same way.
// orgs.html is the page for companies, insurers, municipalities and clubs, served at /empresas and /orgs.
// ceremony.html is the open trusted-setup ceremony for the v2 key, served at /ceremonia and /ceremony.
// privacy.html (ES, /privacidad) and privacy-en.html (EN, /privacy) are the privacy pages; coach.html is the coach's
// public page in English (/coach), for runners, clubs and Garmin.
// bounty.html is a brand bounty's page (/b/<id>, and /b/new to post one); ranking.html is the public ranking (/r).
const page = (f) => fileURLToPath(new URL(f, import.meta.url));
export default defineConfig({
  server: { fs: { allow: [".."] }, proxy: { "/api": "http://localhost:8787", "/zk": "http://localhost:8787" } },
  build: {
    target: "es2022", chunkSizeWarningLimit: 4000,
    rollupOptions: { input: { main: page("index.html"), share: page("share.html"), event: page("event.html"), passport: page("passport.html"), duel: page("duel.html"), orgs: page("orgs.html"), bounty: page("bounty.html"), ranking: page("ranking.html"), ceremony: page("ceremony.html"), privacy: page("privacy.html"), privacyEn: page("privacy-en.html"), coach: page("coach.html") } },
  },
});
