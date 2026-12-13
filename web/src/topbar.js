// The small bar under the header of every secondary page (/c, /p, /d, /e, /b, /r, /ceremonia, /empresas): back to the
// app, and, when this browser already has a wallet (W.restore(): no prompt), "Mi agenda" and "Mi pasaporte". Importing
// this file draws it; the pages need nothing else. Spanish and English, like the rest (?lang, the saved choice, or the
// browser's language). No i18n.js import, so the small pages stay small.
import "./topbar.css";
import { restore } from "./wallet.js";

const pickLang = () => {
  // the page's own choice first (each page sets <html lang> when it starts; the bar is drawn right after)
  const page = document.documentElement.lang;
  if (page === "es" || page === "en") return page;
  try { const q = new URLSearchParams(location.search).get("lang"); if (q === "es" || q === "en") return q; } catch { /* fine */ }
  try { const s = localStorage.getItem("rop-lang"); if (s === "es" || s === "en") return s; } catch { /* fine */ }
  return /^es\b/i.test(navigator.language ?? "") ? "es" : "en";
};
const T = {
  es: { home: "← Run or Pay", agenda: "Mi agenda", passport: "Mi pasaporte", ranking: "Ranking", brands: "Para marcas", nav: "Navegación" },
  en: { home: "← Run or Pay", agenda: "My schedule", passport: "My passport", ranking: "Ranking", brands: "For brands", nav: "Navigation" },
};

function draw(me) {
  const t = T[pickLang()], path = location.pathname;
  const here = (re) => (re.test(path) ? ' aria-current="page"' : "");
  let bar = document.querySelector(".rop-topbar");
  if (!bar) {
    bar = document.createElement("nav");
    bar.className = "rop-topbar";
    const header = document.querySelector("header.top");
    if (header) header.append(bar); else document.body.prepend(bar);
  }
  bar.setAttribute("aria-label", t.nav);
  const mine = me && new RegExp(`^/p/${me}/?$`).test(path);
  bar.innerHTML = `<div class="wrap tb-row">
    <a class="tb-home" href="/">${t.home}</a>
    <span class="tb-links">
      ${me ? `<a href="/#agenda">${t.agenda}</a>` : ""}
      <a href="/r"${here(/^\/r\/?$/)}>${t.ranking}</a>
      ${me ? "" : `<a href="/b/new"${here(/^\/b\/new/)}>${t.brands}</a>`}
      ${me ? `<a class="tb-pass" href="/p/${me}"${mine ? ' aria-current="page"' : ""}>${t.passport}</a>` : ""}
    </span>
  </div>`;
}

let me = null;
setTimeout(() => draw(me), 0); // after the page's module has set <html lang>
restore().then((a) => { if (a) { me = a; draw(me); } }).catch(() => { /* no wallet here: the bar keeps the home link */ });
