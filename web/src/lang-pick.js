// The page's language: English by default (the demo and the judges), Spanish when asked. ?lang=es|en wins and is
// remembered for the next page; then the remembered choice (the ES/EN switch); then English.
export function pickLang() {
  try {
    const q = new URLSearchParams(location.search).get("lang");
    if (q === "es" || q === "en") { try { localStorage.setItem("rop-lang", q); } catch { /* private */ } return q; }
    const s = localStorage.getItem("rop-lang");
    if (s === "es" || s === "en") return s;
  } catch { /* fine */ }
  return "en";
}
