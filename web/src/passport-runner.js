// The runner-profile half of the passport (/p/<G…>): profile photo and header, official race results with their proof,
// best marks, the history imported from Strava, run photos, and the organizer's review panel. passport.js draws the
// stamp book and calls into this file; the data comes from GET /api/runner (server/runner.mjs).
//
// Only the account's own wallet can write (photo, import, results, photos): the first write asks the wallet to sign a
// challenge (no transaction is sent) and gets a 30-minute session (server/owner.mjs). A known race organizer's wallet
// sees "Confirmar" / "Rechazar" on results and signs each decision (server/results.mjs).
import * as W from "./wallet.js";
import { fillNames, who } from "./names.js";
import { cropSquare, exifTime, readExif, reencode, sha256Hex, toBase64 } from "./media.js";
import { forgetProgress, importHistory, savedProgress, stravaConnected } from "./strava-import.js";
import { stravaLinks } from "./strava-link.js";

const EXPERT = "https://stellar.expert/explorer/testnet";

const T = {
  es: {
    km: "km", zkKm: "km probados con ZK", stravaKm: "km importados de Strava", official: (n) => `${n} resultado${n === 1 ? "" : "s"} oficial${n === 1 ? "" : "es"}`,
    since: (d) => `En Proof of Run desde ${d}`, changePhoto: "Cambiar foto", addPhoto: "Agregar foto", removePhoto: "Quitar foto",
    cropTitle: "Encuadra tu foto", zoom: "Zoom", save: "Guardar", cancel: "Cancelar", photoSaved: "Foto guardada.", working: "Un momento…",
    ownerTitle: "Tu perfil", ownerHint: "Solo tú ves estas herramientas: lo que guardes se firma con tu wallet (no se envía ninguna transacción).",
    signing: "Firma en tu wallet para probar que la cuenta es tuya…", connectToEdit: "¿Es tu pasaporte? Conecta tu wallet para editarlo",
    // results
    resTitle: "Registros oficiales", resWhat: "¿Qué es esto? Tiempos de carreras con el link a los resultados oficiales de la organización. Proof of Run guarda una huella (sha256) de esa página, revisa que tu nombre y tu tiempo estén en la misma fila y ancla todo en Stellar, para que otra carrera pueda comprobar que el tiempo es real.",
    resAdd: "Agregar resultado oficial", resEmpty: "Aún no hay resultados oficiales.", resRace: "Carrera", resRacePh: "Maratón de Santiago 2025", resDate: "Fecha", resDist: "Distancia", resOther: "Otra (km)",
    resTime: "Tiempo oficial (chip)", resTimePh: "3:15:22", resBib: "Dorsal (opcional)", resUrl: "Link a los resultados oficiales", resUrlPh: "https://…",
    resUrlHint: "El link a tu resultado en la página de la organización o del cronometraje. Mejor si es la ficha de tu resultado.",
    resName: "Tu nombre tal como aparece en los resultados", resNameHint: "Así lo buscamos en la página (mayúsculas y tildes no importan).",
    resSend: "Guardar y verificar", resChecking: "Abriendo la página de resultados y buscando tu nombre…",
    st_auto: "Verificado automáticamente", st_pending: "Enlace guardado, pendiente", st_organizer: (n) => `Verificado por organizador · ${n}`, st_rejected: (n) => `Rechazado por ${n}`,
    anchored: "Anclado en Stellar ↗", anchoring: "Anclando en Stellar…", stampN: (n) => `Sello #${n} ↗`, officialLink: "Resultados oficiales ↗", proofLink: "Copiar link de prueba", proofCopied: "¡Link copiado!",
    how: "Cómo se verificó", recheck: "Revisar de nuevo", del: "Borrar", delAsk: "¿Borrar este resultado? Lo que ya está anclado en Stellar queda ahí.",
    r_js: "La página parece una app de JavaScript: sus resultados se cargan después y una descarga simple no los ve. El link queda guardado; un organizador puede confirmarlo, o prueba con el link directo a tu ficha.",
    r_notFound: "No encontramos tu nombre y tu tiempo en esa página. Revisa cómo aparece tu nombre o usa el link directo a tu resultado.",
    r_apart: "Encontramos tu nombre y el tiempo en la página, pero no en la misma fila.",
    r_fetch: (e) => `No pudimos abrir la página${e ? `: ${e}` : ""}.`, r_http: (c) => `La página respondió con un error (HTTP ${c}).`,
    p_page: "Página", p_fetched: (d) => `Descargada por Proof of Run el ${d}`, p_sha: "sha256 de la página", p_bytes: (n, tr) => `${n} bytes${tr ? " (cortada en 3 MB)" : ""}`,
    p_check: "Revisión automática", p_name: "Nombre en la página", p_time: "Tiempo en la página", p_row: "En la misma fila", yes: "sí", no: "no", p_snip: "Lo que encontramos",
    p_org: "Organizador", p_orgSigned: (n, d) => `${n} firmó con su wallet el ${d}`, p_orgXdr: "Desafío firmado (XDR)",
    p_commit: "Compromiso (sha256 de este JSON)", p_anchor: "Ancla en Stellar", p_anchorTx: "Transacción con memo = compromiso", p_stamp: "Sello soulbound (tipo 5)", p_attAnchor: "Ancla de la firma del organizador",
    p_explain: "Cualquiera puede comprobarlo: descarga la página, calcula su sha256 y compáralo; calcula el sha256 del JSON de arriba y búscalo como memo en la transacción de Stellar.",
    // organizer
    orgConfirm: "Confirmar", orgReject: "Rechazar", orgSigning: "Firma la decisión en tu wallet…", orgTitle: (n) => `Panel de organizador · ${n}`,
    orgWhat: "¿Qué es esto? Eres una organización de carreras conocida por Proof of Run. Revisa estos resultados contra tus registros y confírmalos o recházalos firmando con tu wallet; tu firma queda guardada y anclada en Stellar.",
    orgEmpty: "No hay resultados por revisar.", orgOf: "de",
    // PRs
    prTitle: "Mejores marcas", prWhat: "¿Qué es esto? Tu mejor tiempo en 5K, 10K, media maratón y maratón: de un resultado oficial verificado si lo hay, si no del historial importado de Strava.",
    pr5k: "5K", pr10k: "10K", prHalf: "Media maratón", prMarathon: "Maratón", prOfficial: "Oficial", prStrava: "Strava", prNone: "–",
    // history
    hTitle: "Historial de Strava", hBadge: "Importado de Strava (no probado con ZK)",
    hWhat: "¿Qué es esto? Las actividades pasadas que esta persona importó de Strava (Garmin y la mayoría de los relojes sincronizan con Strava): solo un resumen, sin rutas ni GPS. No están probadas con conocimiento cero: los km probados son los de los desafíos.",
    hImport: "Importar mi historial de Strava", hReimport: "Actualizar desde Strava", hConnect: "Conectar Strava", hConnectHint: "Primero conecta Strava (vuelves a esta página).",
    hListing: (p, n) => `Leyendo Strava: página ${p} · ${n} actividades…`, hDetails: (i, n) => `Mejores esfuerzos de tus carreras: ${i} de ${n}…`,
    hWait: (m, n) => `Pausa por el límite de Strava (100 pedidos cada 15 min): sigue en ${m} min · ${n} actividades leídas. Puedes cerrar la página y volver: continúa donde quedó.`,
    hSaving: "Guardando el resumen…", hDone: (n) => `Listo: ${n} actividades importadas.`, hResume: "Hay una importación a medias: continúa donde quedó.", hStop: "Detener", hDelete: "Borrar historial importado",
    hRuns: "carreras", hHours: "horas", hElev: "m de desnivel", hFrom: (a, b) => `${a} – ${b}`, hYears: "Km corridos por año", hRaces: "Carreras marcadas en Strava",
    hOther: { walk: "caminata", bike: "bici", swim: "natación", other: "otros" }, hImported: (d) => `Importado el ${d}`, hLongest: "Más larga", hLast12: "últimos 12 meses",
    hExpired: "Strava pidió conectarse de nuevo.", hEmpty: "Aún no hay historial importado.",
    gTitle: "Historial de Garmin", gBadge: "Desde el reloj (no probado con ZK)", gKm: "km registrados en Garmin", prGarmin: "Garmin",
    gWhat: "¿Qué es esto? Las carreras que registró su reloj Garmin, leídas directo de Garmin Connect (API oficial): solo un resumen, sin rutas ni GPS. Se actualiza sola cada 3 horas. No están probadas con conocimiento cero: los km probados son los de los desafíos.",
    gSynced: (d) => `Sincronizado desde Garmin · ${d}`, gAuto: "Se actualiza sola desde tu Garmin. Strava ya no hace falta.",
    fUp: "Subir archivos .FIT", fHint: "¿Polar, COROS, Suunto, Wahoo u otro reloj? Exporta la actividad como .FIT desde su app y súbela aquí (hasta 20 a la vez).",
    fReading: (i, n) => `Leyendo archivos: ${i} de ${n}…`, fDone: (a, d) => `Listo: ${a} actividad${a === 1 ? "" : "es"} nueva${a === 1 ? "" : "s"}${d ? `, ${d} ya estaba${d === 1 ? "" : "n"}` : ""}.`,
    // photos
    phTitle: "Fotos de las carreras", phWhat: "¿Qué es esto? Fotos del día de una carrera probada, como evidencia extra. La hora de la foto (EXIF) se compara con la ventana del desafío; la ubicación GPS se borra antes de subirla y nunca se publica.",
    phAdd: "Agregar fotos", phPick: "Desafío", phNone: "Las fotos van en un desafío con al menos una carrera probada.", phIn: "Dentro de la ventana", phOut: "Fuera de la ventana", phNoTime: "Sin hora en la foto",
    phGps: "GPS borrado", phTzGuess: "hora local del teléfono", phUp: (i, n) => `Subiendo ${i} de ${n}…`, phDone: (n) => `${n} foto${n === 1 ? "" : "s"} agregada${n === 1 ? "" : "s"}.`, phDel: "Quitar", phOf: "Desafío",
    phSha: "sha256 del original", phEmpty: "Aún no hay fotos.",
    err: "No se pudo: ",
  },
  en: {
    km: "km", zkKm: "km proven with ZK", stravaKm: "km imported from Strava", official: (n) => `${n} official result${n === 1 ? "" : "s"}`,
    since: (d) => `On Proof of Run since ${d}`, changePhoto: "Change photo", addPhoto: "Add photo", removePhoto: "Remove photo",
    cropTitle: "Frame your photo", zoom: "Zoom", save: "Save", cancel: "Cancel", photoSaved: "Photo saved.", working: "One moment…",
    ownerTitle: "Your profile", ownerHint: "Only you see these tools: what you save is signed with your wallet (no transaction is sent).",
    signing: "Sign in your wallet to prove the account is yours…", connectToEdit: "Is this your passport? Connect your wallet to edit it",
    resTitle: "Official results", resWhat: "What is this? Race times with the link to the organizer's official results. Proof of Run keeps a fingerprint (sha256) of that page, checks that your name and your time are on the same row, and anchors it all on Stellar, so another race can check the time is real.",
    resAdd: "Add official result", resEmpty: "No official results yet.", resRace: "Race", resRacePh: "Santiago Marathon 2025", resDate: "Date", resDist: "Distance", resOther: "Other (km)",
    resTime: "Official (chip) time", resTimePh: "3:15:22", resBib: "Bib (optional)", resUrl: "Link to the official results", resUrlPh: "https://…",
    resUrlHint: "The link to your result on the organizer's or the timing company's site. Best if it is your own result page.",
    resName: "Your name as it shows in the results", resNameHint: "That is what we look for on the page (case and accents do not matter).",
    resSend: "Save and verify", resChecking: "Opening the results page and looking for your name…",
    st_auto: "Verified automatically", st_pending: "Link saved, pending", st_organizer: (n) => `Verified by organizer · ${n}`, st_rejected: (n) => `Rejected by ${n}`,
    anchored: "Anchored on Stellar ↗", anchoring: "Anchoring on Stellar…", stampN: (n) => `Stamp #${n} ↗`, officialLink: "Official results ↗", proofLink: "Copy proof link", proofCopied: "Link copied!",
    how: "How it was verified", recheck: "Check again", del: "Delete", delAsk: "Delete this result? What is already anchored on Stellar stays there.",
    r_js: "The page looks like a JavaScript app: its results load later and a plain download does not see them. The link is saved; an organizer can confirm it, or try the direct link to your own result.",
    r_notFound: "We did not find your name and your time on that page. Check how your name is written there, or use the direct link to your result.",
    r_apart: "We found your name and the time on the page, but not on the same row.",
    r_fetch: (e) => `We could not open the page${e ? `: ${e}` : ""}.`, r_http: (c) => `The page answered with an error (HTTP ${c}).`,
    p_page: "Page", p_fetched: (d) => `Downloaded by Proof of Run on ${d}`, p_sha: "sha256 of the page", p_bytes: (n, tr) => `${n} bytes${tr ? " (cut at 3 MB)" : ""}`,
    p_check: "Automatic check", p_name: "Name on the page", p_time: "Time on the page", p_row: "On the same row", yes: "yes", no: "no", p_snip: "What we found",
    p_org: "Organizer", p_orgSigned: (n, d) => `${n} signed with its wallet on ${d}`, p_orgXdr: "Signed challenge (XDR)",
    p_commit: "Commitment (sha256 of this JSON)", p_anchor: "Anchor on Stellar", p_anchorTx: "Transaction with memo = commitment", p_stamp: "Soulbound stamp (kind 5)", p_attAnchor: "Anchor of the organizer's signature",
    p_explain: "Anyone can check it: download the page, compute its sha256 and compare; compute the sha256 of the JSON above and find it as the memo of the Stellar transaction.",
    orgConfirm: "Confirm", orgReject: "Reject", orgSigning: "Sign the decision in your wallet…", orgTitle: (n) => `Organizer panel · ${n}`,
    orgWhat: "What is this? You are a race organizer known to Proof of Run. Check these results against your records and confirm or reject them by signing with your wallet; your signature is kept and anchored on Stellar.",
    orgEmpty: "Nothing to review.", orgOf: "by",
    prTitle: "Best marks", prWhat: "What is this? Your best 5K, 10K, half marathon and marathon: from a verified official result when there is one, otherwise from the history imported from Strava.",
    pr5k: "5K", pr10k: "10K", prHalf: "Half marathon", prMarathon: "Marathon", prOfficial: "Official", prStrava: "Strava", prNone: "–",
    hTitle: "Strava history", hBadge: "Imported from Strava (not proven with ZK)",
    hWhat: "What is this? The past activities this person imported from Strava (Garmin and most watches sync to Strava): a summary only, no routes, no GPS. They are not proven with zero knowledge: the proven km are the challenges'.",
    hImport: "Import my Strava history", hReimport: "Update from Strava", hConnect: "Connect Strava", hConnectHint: "Connect Strava first (you come back to this page).",
    hListing: (p, n) => `Reading Strava: page ${p} · ${n} activities…`, hDetails: (i, n) => `Best efforts of your races: ${i} of ${n}…`,
    hWait: (m, n) => `Paused for Strava's limit (100 requests per 15 min): resumes in ${m} min · ${n} activities read. You can close the page and come back: it continues where it stopped.`,
    hSaving: "Saving the summary…", hDone: (n) => `Done: ${n} activities imported.`, hResume: "An import is half done: it continues where it stopped.", hStop: "Stop", hDelete: "Delete imported history",
    hRuns: "runs", hHours: "hours", hElev: "m climbed", hFrom: (a, b) => `${a} – ${b}`, hYears: "Km run per year", hRaces: "Races marked on Strava",
    hOther: { walk: "walk", bike: "bike", swim: "swim", other: "other" }, hImported: (d) => `Imported on ${d}`, hLongest: "Longest", hLast12: "last 12 months",
    hExpired: "Strava asked to connect again.", hEmpty: "No imported history yet.",
    gTitle: "Garmin history", gBadge: "From the watch (not proven with ZK)", gKm: "km recorded on Garmin", prGarmin: "Garmin",
    gWhat: "What is this? The runs this person's Garmin watch recorded, read straight from Garmin Connect (official API): a summary only, no routes, no GPS. It updates by itself every 3 hours. They are not proven with zero knowledge: the proven km are the challenges'.",
    gSynced: (d) => `Synced from Garmin · ${d}`, gAuto: "It updates by itself from your Garmin. Strava is no longer needed.",
    fUp: "Upload .FIT files", fHint: "Polar, COROS, Suunto, Wahoo or another watch? Export the activity as .FIT from its app and upload it here (up to 20 at a time).",
    fReading: (i, n) => `Reading files: ${i} of ${n}…`, fDone: (a, d) => `Done: ${a} new activit${a === 1 ? "y" : "ies"}${d ? `, ${d} already there` : ""}.`,
    phTitle: "Race photos", phWhat: "What is this? Photos from the day of a proven run, as extra evidence. The photo's time (EXIF) is compared with the challenge window; the GPS location is removed before upload and never published.",
    phAdd: "Add photos", phPick: "Challenge", phNone: "Photos go on a challenge with at least one proven run.", phIn: "Inside the window", phOut: "Outside the window", phNoTime: "No time in the photo",
    phGps: "GPS removed", phTzGuess: "phone's local time", phUp: (i, n) => `Uploading ${i} of ${n}…`, phDone: (n) => `${n} photo${n === 1 ? "" : "s"} added.`, phDel: "Remove", phOf: "Challenge",
    phSha: "sha256 of the original", phEmpty: "No photos yet.",
    err: "Could not: ",
  },
};

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const $ = (id) => document.getElementById(id);

export function createRunner({ address, lang }) {
  const t = T[lang], LOCALE = lang === "es" ? "es-CL" : "en-US";
  const km = (m, d = 1) => (m / 1000).toLocaleString(LOCALE, { maximumFractionDigits: d });
  const num = (n) => Number(n ?? 0).toLocaleString(LOCALE);
  const day = (s) => new Date(s * 1000).toLocaleDateString(LOCALE, { day: "numeric", month: "short", year: "numeric" }).replace(/\./g, "");
  const dayTime = (s) => new Date(s * 1000).toLocaleString(LOCALE, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }).replace(/\./g, "");
  const isoDay = (iso) => day(Date.parse(`${iso}T12:00:00Z`) / 1000);
  const dur = (s) => { s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return h ? `${h}:${String(m).padStart(2, "0")}:${String(x).padStart(2, "0")}` : `${m}:${String(x).padStart(2, "0")}`; };
  const dec = lang === "es" ? "," : ".";
  const distLabel = (m) => ({ 5000: "5K", 10000: "10K", 21097: `21${dec}1K`, 21098: `21${dec}1K`, 42195: `42${dec}2K` })[Math.round(m)] ?? `${km(m, 2)} km`;

  const S = {
    data: null, passport: null, me: null, session: null, orgReview: null,
    open: { photo: false, result: false }, msg: {}, err: {}, busy: {},
    form: { race: "", date: "", dist: "42195", other: "", time: "", bib: "", url: "", name: "" },
    importing: null, abort: null,
  };
  // "Import my Strava history" connects Strava first: the token comes back through the hand-off (strava-link.js)
  stravaLinks((p) => {
    if (!p.error) try { localStorage.setItem("rop-strava", JSON.stringify({ ...p, seen: true })); } catch { /* private */ }
    location.reload();
  });
  const owner = () => S.me === address;
  const organizers = () => S.data?.organizers ?? [];
  const asOrganizer = () => organizers().find((o) => o.address === S.me) ?? null;

  async function getJson(path, body) {
    const r = await fetch(path, body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error ?? `HTTP ${r.status}`), { status: r.status });
    return j;
  }

  async function load() {
    try { S.data = await getJson(`/api/runner?address=${address}`); } catch { S.data ??= null; }
    if (asOrganizer() && S.me === address) { try { S.orgReview = (await getJson("/api/results/review")).results; } catch { /* none */ } }
    draw();
    const m = /^#r-([0-9a-f]{10})$/.exec(location.hash);
    if (m) {
      const el = $(`r-${m[1]}`);
      if (el) { el.querySelector("details")?.setAttribute("open", ""); el.classList.add("is-target"); el.scrollIntoView({ block: "start" }); }
    }
  }

  // ---------- owner session: one wallet signature, 30 minutes ----------
  async function session(note) {
    const s = S.session;
    if (s && s.address === address && s.expires * 1000 > Date.now() + 60_000) return s.token;
    try { const c = JSON.parse(sessionStorage.getItem(`rop-owner-${address}`) ?? "null"); if (c && c.expires * 1000 > Date.now() + 60_000) { S.session = c; return c.token; } } catch { /* none */ }
    note?.(t.signing);
    const ch = await getJson(`/api/names/challenge?address=${address}`);
    const xdr = await W.sign(ch.xdr);
    S.session = await getJson("/api/owner/session", { address, xdr });
    try { sessionStorage.setItem(`rop-owner-${address}`, JSON.stringify(S.session)); } catch { /* private */ }
    return S.session.token;
  }
  /** Runs an owner write; a 401 (session gone after a server restart) asks for a new signature once. */
  async function asOwner(note, fn) {
    try { return await fn(await session(note)); }
    catch (e) {
      if (e.status !== 401) throw e;
      S.session = null; try { sessionStorage.removeItem(`rop-owner-${address}`); } catch { /* */ }
      return fn(await session(note));
    }
  }

  // ---------- header ----------
  function head(p) {
    const d = S.data, h = d?.history;
    const verified = (d?.results ?? []).filter((r) => r.status === "auto" || r.status === "organizer").length;
    const chips = [
      `<span class="rp-chip zk"><b>${km(p?.totals?.proven_m ?? 0)}</b> ${esc(t.zkKm)}</span>`,
      h?.imported && h.sports?.run ? `<span class="rp-chip strava"><b>${num(Math.round(h.sports.run.km))}</b> ${esc(h.source === "garmin" ? t.gKm : t.stravaKm)}</span>` : "",
      verified ? `<a class="rp-chip official" href="#resultados"><b>${verified}</b> ${esc(t.official(verified).replace(/^\d+ /, ""))}</a>` : "",
    ].join("");
    const av = d?.avatar;
    return `<section class="rp-head">
      <div class="rp-avatar${av ? "" : " is-empty"}">${av ? `<img src="${esc(av)}" alt="" width="128" height="128">` : `<svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="7" fill="currentColor"/><path d="M9 22l5-12 4 7 2-3 3 8" stroke="#050810" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`}
        ${owner() ? `<button class="rp-avatar-btn" id="rpPhotoBtn" type="button">${esc(av ? t.changePhoto : t.addPhoto)}</button>` : ""}</div>
      <div class="rp-id">
        <h2 class="rp-name">${who(address, { link: `${EXPERT}/account/${address}`, external: true, cls: "rp-who" })}</h2>
        <p class="hint">${p?.memberSince ? esc(t.since(day(p.memberSince))) : ""}${h?.imported && h.first ? `${p?.memberSince ? " · " : ""}${h.source === "garmin" ? "Garmin" : "Strava"} ${esc(new Date(h.first * 1000).getFullYear())}–${esc(new Date(h.last * 1000).getFullYear())}` : ""}</p>
        <div class="rp-chips">${chips}</div>
        ${owner() && av ? `<button class="btn link rp-rm" id="rpPhotoRm" type="button">${esc(t.removePhoto)}</button>` : ""}
        ${S.msg.photo ? `<div class="note ok">${esc(S.msg.photo)}</div>` : ""}${S.err.photo ? `<div class="errbox">${esc(S.err.photo)}</div>` : ""}
      </div>
    </section>`;
  }

  async function changePhoto() {
    const inp = Object.assign(document.createElement("input"), { type: "file", accept: "image/*" });
    inp.addEventListener("change", async () => {
      const f = inp.files?.[0];
      if (!f) return;
      S.err.photo = S.msg.photo = "";
      try {
        const blob = await cropSquare(f, { title: t.cropTitle, zoom: t.zoom, save: t.save, cancel: t.cancel });
        if (!blob) return;
        S.msg.photo = t.working; draw();
        const data = await toBase64(blob);
        const r = await asOwner((m) => { S.msg.photo = m; draw(); }, (token) => getJson("/api/avatar", { token, address, data }));
        S.data.avatar = r.url; S.msg.photo = t.photoSaved;
      } catch (e) { S.msg.photo = ""; S.err.photo = t.err + e.message; }
      draw();
    });
    inp.click();
  }
  async function removePhoto() {
    try { await asOwner(null, (token) => getJson("/api/avatar/delete", { token, address })); S.data.avatar = null; } catch (e) { S.err.photo = t.err + e.message; }
    draw();
  }

  // ---------- official results ----------
  function statusTag(r) {
    if (r.status === "auto") return `<span class="tag ok">${esc(t.st_auto)}</span>`;
    if (r.status === "organizer") return `<span class="tag ok rp-org">✓ ${esc(t.st_organizer(r.attest?.name ?? ""))}</span>`;
    if (r.status === "rejected") return `<span class="tag bad">${esc(t.st_rejected(r.attest?.name ?? ""))}</span>`;
    return `<span class="tag warn">${esc(t.st_pending)}</span>`;
  }
  function reason(r) {
    const c = r.check ?? {};
    if (r.status !== "pending") return "";
    const why = c.reason === "js-app" ? t.r_js : c.reason === "apart" ? t.r_apart : c.reason === "fetch-failed" ? t.r_fetch(c.error) : /^http-/.test(c.reason ?? "") ? t.r_http(c.reason.slice(5)) : t.r_notFound;
    return `<p class="hint rp-why">${esc(why)}</p>`;
  }
  function proof(r) {
    const f = r.fetch ?? {}, c = r.check ?? {};
    const yn = (b) => `<b class="${b ? "ok" : "no"}">${esc(b ? t.yes : t.no)}</b>`;
    return `<details class="rp-proof"><summary>${esc(t.how)}</summary><dl>
      <div><dt>${esc(t.p_page)}</dt><dd><a href="${esc(r.url)}" target="_blank" rel="noopener nofollow" class="rp-url">${esc(r.url)}</a>${f.finalUrl && f.finalUrl !== r.url ? `<br><span class="hint">→ ${esc(f.finalUrl)}</span>` : ""}<br><span class="hint">${f.at ? esc(t.p_fetched(dayTime(f.at))) : ""}${f.status ? ` · HTTP ${esc(f.status)}` : ""}${f.bytes ? ` · ${esc(t.p_bytes(num(f.bytes), f.truncated))}` : ""}</span></dd></div>
      ${f.sha256 ? `<div><dt>${esc(t.p_sha)}</dt><dd class="mono rp-hash">${esc(f.sha256)}</dd></div>` : ""}
      <div><dt>${esc(t.p_check)}</dt><dd>${esc(t.p_name)}: ${yn(c.nameFound)} · ${esc(t.p_time)}: ${yn(c.timeFound)} · ${esc(t.p_row)}: ${yn(c.together)}${c.snippet ? `<br><span class="hint">${esc(t.p_snip)}: “…${esc(c.snippet)}…”</span>` : ""}</dd></div>
      ${r.attest ? `<div><dt>${esc(t.p_org)}</dt><dd>${esc(t.p_orgSigned(r.attest.name, dayTime(r.attest.at)))} · ${who(r.attest.organizer, { link: `${EXPERT}/account/${r.attest.organizer}`, external: true })}<br><span class="hint">${esc(t.p_orgXdr)}:</span> <code class="rp-xdr">${esc(r.attest.xdr)}</code>
        ${r.attest.anchor ? `<br><a href="${EXPERT}/tx/${esc(r.attest.anchor.tx)}" target="_blank" rel="noopener">${esc(t.p_attAnchor)} ↗</a>` : ""}</dd></div>` : ""}
      <div><dt>${esc(t.p_commit)}</dt><dd class="mono rp-hash">${esc(r.commitment)}</dd><dd><pre class="rp-json">${esc(r.commitmentJson)}</pre></dd></div>
      ${r.anchor ? `<div><dt>${esc(t.p_anchor)}</dt><dd><a href="${EXPERT}/tx/${esc(r.anchor.tx)}" target="_blank" rel="noopener">${esc(t.p_anchorTx)} ↗</a> · ${esc(dayTime(r.anchor.at))}</dd></div>` : ""}
      ${r.stamp?.id != null ? `<div><dt>${esc(t.p_stamp)}</dt><dd>${r.stamp.tx ? `<a href="${EXPERT}/tx/${esc(r.stamp.tx)}" target="_blank" rel="noopener">#${esc(r.stamp.id)} ↗</a>` : `#${esc(r.stamp.id)}`}</dd></div>` : ""}
    </dl><p class="hint">${esc(t.p_explain)}</p></details>`;
  }
  function resultRow(r) {
    const verified = r.status === "auto" || r.status === "organizer";
    const org = asOrganizer();
    return `<article class="rp-res is-${esc(r.status)}" id="r-${esc(r.id)}">
      <div class="rp-res-main">
        <div class="rp-res-time">${esc(r.time)}</div>
        <div class="rp-res-what"><b>${esc(r.race)}</b><span class="hint">${esc(isoDay(r.date))} · ${esc(distLabel(r.distance_m))}${r.bib ? ` · #${esc(r.bib)}` : ""}</span></div>
      </div>
      <div class="rp-res-tags">${statusTag(r)}
        ${verified ? (r.anchor ? `<a class="tag run" href="${EXPERT}/tx/${esc(r.anchor.tx)}" target="_blank" rel="noopener">${esc(t.anchored)}</a>` : `<span class="tag">${esc(t.anchoring)}</span>`) : ""}
        ${r.stamp?.id != null ? `<span class="tag">${esc(t.stampN(r.stamp.id).replace(" ↗", ""))}</span>` : ""}</div>
      ${reason(r)}
      <div class="rp-res-links"><a href="${esc(r.url)}" target="_blank" rel="noopener nofollow">${esc(t.officialLink)}</a>
        <button class="btn link" type="button" data-copy="${esc(`${location.origin}/p/${address}#r-${r.id}`)}">${esc(t.proofLink)}</button>
        ${owner() && r.status === "pending" && !r.anchor ? `<button class="btn link" type="button" data-recheck="${esc(r.id)}">${esc(t.recheck)}</button>` : ""}
        ${owner() ? `<button class="btn link" type="button" data-del="${esc(r.id)}">${esc(t.del)}</button>` : ""}
        ${org && r.status !== "organizer" && r.status !== "rejected" ? `<button class="btn sm primary" type="button" data-att="confirm" data-id="${esc(r.id)}" data-owner="${esc(r.owner)}">${esc(t.orgConfirm)}</button><button class="btn sm dark" type="button" data-att="reject" data-id="${esc(r.id)}" data-owner="${esc(r.owner)}">${esc(t.orgReject)}</button>` : ""}</div>
      ${S.msg[`r${r.id}`] ? `<div class="note">${esc(S.msg[`r${r.id}`])}</div>` : ""}${S.err[`r${r.id}`] ? `<div class="errbox">${esc(S.err[`r${r.id}`])}</div>` : ""}
      ${proof(r)}
    </article>`;
  }
  function resultForm() {
    const f = S.form;
    const dists = [["5000", "5K"], ["10000", "10K"], ["21097", distLabel(21097)], ["42195", distLabel(42195)], ["other", t.resOther]];
    return `<form class="rp-form" id="resForm" novalidate>
      <label class="rp-f wide"><span class="field-l">${esc(t.resRace)}</span><input name="race" maxlength="80" required placeholder="${esc(t.resRacePh)}" value="${esc(f.race)}"></label>
      <label class="rp-f"><span class="field-l">${esc(t.resDate)}</span><input name="date" type="date" required value="${esc(f.date)}"></label>
      <label class="rp-f"><span class="field-l">${esc(t.resDist)}</span><select name="dist">${dists.map(([v, l]) => `<option value="${v}"${f.dist === v ? " selected" : ""}>${esc(l)}</option>`).join("")}</select></label>
      <label class="rp-f"${f.dist === "other" ? "" : " hidden"} id="resOther"><span class="field-l">${esc(t.resOther)}</span><input name="other" inputmode="decimal" value="${esc(f.other)}" placeholder="15"></label>
      <label class="rp-f"><span class="field-l">${esc(t.resTime)}</span><input name="time" required inputmode="numeric" placeholder="${esc(t.resTimePh)}" value="${esc(f.time)}"></label>
      <label class="rp-f"><span class="field-l">${esc(t.resBib)}</span><input name="bib" maxlength="12" value="${esc(f.bib)}"></label>
      <label class="rp-f wide"><span class="field-l">${esc(t.resUrl)}</span><input name="url" type="url" required placeholder="${esc(t.resUrlPh)}" value="${esc(f.url)}"><span class="hint">${esc(t.resUrlHint)}</span></label>
      <label class="rp-f wide"><span class="field-l">${esc(t.resName)}</span><input name="name" maxlength="80" required value="${esc(f.name)}"><span class="hint">${esc(t.resNameHint)}</span></label>
      <div class="rp-f wide row"><button class="btn primary" type="submit" ${S.busy.result ? "disabled" : ""}>${S.busy.result ? '<span class="spin"></span>' : ""} ${esc(t.resSend)}</button><button class="btn link" type="button" id="resCancel">${esc(t.cancel)}</button></div>
      ${S.msg.result ? `<div class="note wide">${esc(S.msg.result)}</div>` : ""}${S.err.result ? `<div class="errbox wide">${esc(S.err.result)}</div>` : ""}
    </form>`;
  }
  function results() {
    const list = S.data?.results ?? [];
    if (!list.length && !owner()) return "";
    return `<section class="pp-log rp-sec" id="resultados">
      <div class="pp-head"><h2>${esc(t.resTitle)}</h2><p class="hint">${esc(t.resWhat)}</p></div>
      ${list.length ? `<div class="rp-res-list">${list.map(resultRow).join("")}</div>` : `<p class="hint">${esc(t.resEmpty)}</p>`}
      ${owner() ? (S.open.result ? resultForm() : `<button class="btn dark" type="button" id="resOpen">+ ${esc(t.resAdd)}</button>`) : ""}
      ${S.msg.resultDone ? `<div class="note ok">${esc(S.msg.resultDone)}</div>` : ""}
    </section>`;
  }
  async function sendResult(form) {
    const fd = new FormData(form), f = S.form;
    for (const k of Object.keys(f)) if (fd.has(k)) f[k] = String(fd.get(k));
    const distance_m = f.dist === "other" ? Math.round(Number(String(f.other).replace(",", ".")) * 1000) : Number(f.dist);
    S.busy.result = true; S.err.result = ""; S.msg.result = ""; S.msg.resultDone = ""; draw();
    try {
      const r = await asOwner((m) => { S.msg.result = m; draw(); }, (token) => { S.msg.result = t.resChecking; draw(); return getJson("/api/results", { token, owner: address, race: f.race, date: f.date, distance_m, time: f.time, bib: f.bib || null, url: f.url, nameOnResults: f.name }); });
      S.data.results = [r, ...(S.data.results ?? [])].sort((a, b) => b.date.localeCompare(a.date));
      S.open.result = false; S.msg.result = "";
      S.form = { race: "", date: "", dist: "42195", other: "", time: "", bib: "", url: "", name: f.name };
      setTimeout(() => $(`r-${r.id}`)?.scrollIntoView({ block: "center" }), 50);
    } catch (e) { S.msg.result = ""; S.err.result = t.err + e.message; }
    S.busy.result = false;
    draw();
  }
  async function resultAction(kind, id, extra) {
    const key = `r${id}`;
    S.err[key] = ""; S.msg[key] = t.working; draw();
    try {
      if (kind === "recheck") {
        const r = await asOwner((m) => { S.msg[key] = m; draw(); }, (token) => getJson("/api/results/recheck", { token, owner: address, id }));
        S.data.results = S.data.results.map((x) => (x.id === id ? r : x));
      } else if (kind === "del") {
        if (!confirm(t.delAsk)) { S.msg[key] = ""; return draw(); }
        await asOwner((m) => { S.msg[key] = m; draw(); }, (token) => getJson("/api/results/delete", { token, owner: address, id }));
        S.data.results = S.data.results.filter((x) => x.id !== id);
        if (S.orgReview) S.orgReview = S.orgReview.filter((x) => x.id !== id);
      } else if (kind === "att") {
        S.msg[key] = t.orgSigning; draw();
        const q = new URLSearchParams({ organizer: S.me, owner: extra.owner, id, decision: extra.decision });
        const ch = await getJson(`/api/results/attest-challenge?${q}`);
        const xdr = await W.sign(ch.xdr);
        const r = await getJson("/api/results/attest", { organizer: S.me, owner: extra.owner, id, decision: extra.decision, xdr });
        if (S.data?.results) S.data.results = S.data.results.map((x) => (x.id === id ? r : x));
        if (S.orgReview) S.orgReview = S.orgReview.map((x) => (x.id === id ? r : x));
      }
      S.msg[key] = "";
    } catch (e) { S.msg[key] = ""; S.err[key] = t.err + e.message; }
    draw();
  }

  // ---------- organizer panel (on the organizer's own passport) ----------
  function orgPanel() {
    const o = asOrganizer();
    if (!o || S.me !== address || !S.orgReview) return "";
    const rows = S.orgReview.filter((r) => r.owner !== address);
    return `<section class="pp-log rp-sec rp-orgpanel">
      <div class="pp-head"><h2>${esc(t.orgTitle(o.name))}</h2><p class="hint">${esc(t.orgWhat)}</p></div>
      ${rows.length ? `<div class="rp-res-list">${rows.map((r) => resultRow(r).replace('<div class="rp-res-what">', `<div class="rp-res-what"><span class="hint">${esc(t.orgOf)} ${who(r.owner, { link: `/p/${r.owner}#r-${r.id}` })}</span>`)).join("")}</div>` : `<p class="hint">${esc(t.orgEmpty)}</p>`}
    </section>`;
  }

  // ---------- best marks ----------
  function prs() {
    const h = S.data?.history, list = S.data?.results ?? [];
    const keys = [["5k", 5000, t.pr5k], ["10k", 10000, t.pr10k], ["half", 21097.5, t.prHalf], ["marathon", 42195, t.prMarathon]];
    const cells = keys.map(([k, m, label]) => {
      const off = list.filter((r) => (r.status === "auto" || r.status === "organizer") && Math.abs(r.distance_m - m) <= m * 0.025).sort((a, b) => a.time_s - b.time_s)[0];
      const st = h?.prs?.[k];
      if (!off && !st) return null;
      return `<div class="rp-pr">
        <span class="label">${esc(label)}</span>
        ${off ? `<b>${esc(dur(off.time_s))}</b><a class="rp-pr-src official" href="#r-${esc(off.id)}">✓ ${esc(t.prOfficial)} · ${esc(off.race)}</a>` : `<b>${esc(dur(st.s))}</b><span class="rp-pr-src strava">${esc(S.data?.history?.source === "garmin" ? t.prGarmin : t.prStrava)} · ${esc(day(st.date))}</span>`}
        ${off && st && st.s < off.time_s ? `<span class="hint">${esc(S.data?.history?.source === "garmin" ? t.prGarmin : t.prStrava)}: ${esc(dur(st.s))}</span>` : ""}
      </div>`;
    }).filter(Boolean);
    if (!cells.length) return "";
    return `<section class="rp-sec"><div class="pp-head"><h2>${esc(t.prTitle)}</h2><p class="hint">${esc(S.data?.history?.source === "garmin" ? t.prWhat.replace(/Strava\.?$/, "Garmin.") : t.prWhat)}</p></div><div class="rp-prs">${cells.join("")}</div></section>`;
  }

  // ---------- Strava history ----------
  function history() {
    const h = S.data?.history;
    const has = h?.imported, g = h?.source === "garmin";
    if (!has && !owner()) return "";
    let body = "";
    if (has) {
      const run = h.sports?.run ?? { count: 0, km: 0, hours: 0, elev_m: 0 };
      const others = Object.entries(h.sports ?? {}).filter(([k]) => k !== "run").map(([k, v]) => `${num(Math.round(v.km))} km ${t.hOther[k] ?? k}`).join(" · ");
      const years = (h.years ?? []).filter((y) => y.run_km > 0 || y.all_km > 0);
      const max = Math.max(1, ...years.map((y) => y.run_km));
      body = `<div class="rp-hist-tot">
          <div><b>${num(Math.round(run.km))}</b><span>${esc(t.km)} · ${num(run.count)} ${esc(t.hRuns)}</span></div>
          <div><b>${num(Math.round(run.hours))}</b><span>${esc(t.hHours)}</span></div>
          <div><b>${num(run.elev_m)}</b><span>${esc(t.hElev)}</span></div>
          <div><b>${num(Math.round(h.last12m_run_km ?? 0))}</b><span>${esc(t.km)} · ${esc(t.hLast12)}</span></div>
        </div>
        ${others ? `<p class="hint">${esc(others)}</p>` : ""}
        ${years.length ? `<h3 class="pp-sub">${esc(t.hYears)}</h3><div class="rp-years">${years.map((y) => `<div class="rp-year"><span>${y.year}</span><span class="rp-bar"><i style="width:${Math.max(1.5, (100 * y.run_km) / max)}%"></i></span><b>${num(Math.round(y.run_km))}</b></div>`).join("")}</div>` : ""}
        ${h.longest ? `<p class="hint">${esc(t.hLongest)}: ${esc(km(h.longest.m))} km · ${esc(dur(h.longest.s))} · ${esc(day(h.longest.date))}</p>` : ""}
        ${g ? `<p class="hint rp-garmin-attr">${lang === "en" ? "Data from Garmin Connect, shown because the runner chose to share it." : "Datos de Garmin Connect, visibles porque el corredor eligió compartirlos."}</p>` : ""}
        ${h.races?.length ? `<h3 class="pp-sub">${esc(t.hRaces)}</h3><div class="rp-races">${h.races.slice(0, 24).map((r) => `<div class="rp-race"><span class="hint">${esc(day(r.date))}</span><b>${esc(distLabel(r.m))}</b><span>${esc(dur(r.s))}</span></div>`).join("")}</div>` : ""}
        <p class="hint">${esc(g ? t.gSynced(day(h.importedAt)) : t.hImported(day(h.importedAt)))}${h.athlete ? ` · Strava: ${esc(h.athlete)}` : ""}</p>`;
    } else body = `<p class="hint">${esc(t.hEmpty)}</p>`;
    let tools = "";
    if (owner()) {
      const imp = S.importing;
      if (g) tools = `<p class="hint">${esc(t.gAuto)}</p>`;
      else if (imp) tools = `<div class="note">${esc(imp.text)}</div><button class="btn link" type="button" id="hStop">${esc(t.hStop)}</button>`;
      else if (!stravaConnected()) tools = `<p class="hint">${esc(t.hConnectHint)}</p><a class="btn sm strava" href="/api/strava/login?back=${encodeURIComponent(`/p/${address}`)}">${esc(t.hConnect)}</a>`;
      else tools = `${savedProgress() && !savedProgress().done ? `<p class="hint">${esc(t.hResume)}</p>` : ""}<div class="row"><button class="btn dark" type="button" id="hImport">${esc(has ? t.hReimport : t.hImport)}</button>${has ? `<button class="btn link" type="button" id="hDelete">${esc(t.hDelete)}</button>` : ""}</div>`;
      if (!g && !imp) tools += `<p class="hint">${esc(t.fHint)}</p><label class="btn sm rp-file">${esc(t.fUp)}<input type="file" accept=".fit,.FIT,.zip" multiple id="fitFiles" hidden></label>`;
      tools += `${S.msg.hist ? `<div class="note ok">${esc(S.msg.hist)}</div>` : ""}${S.err.hist ? `<div class="errbox">${esc(S.err.hist)}</div>` : ""}`;
    }
    return `<section class="pp-log rp-sec rp-hist" id="historial-strava">
      <div class="pp-head"><h2>${esc(g ? t.gTitle : t.hTitle)}</h2><span class="tag warn rp-badge">${esc(g ? t.gBadge : t.hBadge)}</span><p class="hint">${esc(g ? t.gWhat : t.hWhat)}</p></div>
      ${body}${tools}
    </section>`;
  }
  async function runImport() {
    S.err.hist = S.msg.hist = "";
    const ctl = new AbortController();
    S.abort = ctl;
    S.importing = { text: t.hListing(1, 0) }; draw();
    try {
      const out = await importHistory({
        signal: ctl.signal,
        onProgress: (p) => {
          S.importing.text = p.phase === "list" ? t.hListing(p.page, p.count) : p.phase === "details" ? t.hDetails(p.details, p.of) : t.hWait(Math.max(1, Math.ceil((p.until - Date.now()) / 60000)), p.count);
          const box = document.querySelector(".rp-hist .note");
          if (box) box.textContent = S.importing.text; else draw();
        },
      });
      S.importing.text = t.hSaving; draw();
      const r = await asOwner((m) => { S.importing.text = m; draw(); }, (token) => getJson("/api/history", { token, address, activities: out.activities, athlete: out.athlete }));
      forgetProgress();
      S.msg.hist = t.hDone(r.count);
      S.data.history = await getJson(`/api/history?address=${address}`);
    } catch (e) {
      if (e.name !== "AbortError") S.err.hist = e.code === "expired" || e.code === "not-connected" ? t.hExpired : t.err + e.message;
    }
    S.importing = null; S.abort = null;
    draw();
  }

  /** .fit files from any watch → /api/history/fit, in batches that stay under the server's 4 MB body limit. */
  async function uploadFit(files) {
    S.err.hist = S.msg.hist = "";
    let added = 0, dup = 0, batch = [], size = 0, i = 0;
    const send = async () => {
      if (!batch.length) return;
      const r = await asOwner((m) => { S.msg.hist = m; draw(); }, (token) => getJson("/api/history/fit", { token, address, files: batch }));
      added += r.added; dup += r.duplicates; batch = []; size = 0;
    };
    try {
      for (const f of files) {
        S.msg.hist = t.fReading(++i, files.length); draw();
        const b64 = await toBase64(f);
        if (size + b64.length > 3_000_000 || batch.length >= 20) await send();
        batch.push(b64); size += b64.length;
      }
      await send();
      S.msg.hist = t.fDone(added, dup);
      S.data.history = await getJson(`/api/history?address=${address}`);
    } catch (e) { S.msg.hist = ""; S.err.hist = t.err + e.message; }
    draw();
  }

  // ---------- photos ----------
  function photos() {
    const list = S.data?.photos ?? [];
    const proven = (S.passport?.challenges ?? []).filter((c) => c.runs > 0);
    if (!list.length && !(owner() && proven.length)) return "";
    const byCh = new Map();
    for (const p of list) { if (!byCh.has(p.challenge)) byCh.set(p.challenge, []); byCh.get(p.challenge).push(p); }
    const strips = [...byCh.entries()].map(([ch, ps]) => `<div class="rp-strip-wrap"><a class="hint" href="/c/${esc(ch)}">${esc(t.phOf)} #${esc(ch)} ↗</a>
      <div class="rp-strip">${ps.map((p) => `<figure class="rp-photo">
        <a href="${esc(p.url)}" target="_blank" rel="noopener"><img src="${esc(p.url)}" alt="" loading="lazy" width="${esc(p.w)}" height="${esc(p.h)}"></a>
        <figcaption>${p.takenAt == null ? `<span class="tag">${esc(t.phNoTime)}</span>` : `<span class="tag ${p.inWindow ? "ok" : "bad"}">${esc(p.inWindow ? t.phIn : t.phOut)}</span>`}
          ${p.takenAt != null ? `<span class="hint">${esc(dayTime(p.takenAt))}${p.tzKnown ? "" : ` (${esc(t.phTzGuess)})`}</span>` : ""}
          ${p.hadGps ? `<span class="hint">${esc(t.phGps)}</span>` : ""}
          <span class="hint mono" title="${esc(t.phSha)}: ${esc(p.originalSha256)}">${esc(p.originalSha256.slice(0, 12))}…</span>
          ${owner() ? `<button class="btn link" type="button" data-phdel="${esc(p.id)}">${esc(t.phDel)}</button>` : ""}</figcaption>
      </figure>`).join("")}</div></div>`).join("");
    const tools = owner() ? (proven.length ? `<div class="rp-ph-tools row"><label class="rp-f"><span class="field-l">${esc(t.phPick)}</span><select id="phCh">${proven.map((c) => `<option value="${c.id}">#${c.id} · ${esc(km(c.proven_m))} km · ${esc(day(c.t_start))}</option>`).join("")}</select></label>
        <label class="btn dark rp-file">${esc(t.phAdd)}<input type="file" accept="image/jpeg,image/*" multiple id="phFiles" hidden></label></div>` : `<p class="hint">${esc(t.phNone)}</p>`) : "";
    return `<section class="pp-log rp-sec" id="fotos">
      <div class="pp-head"><h2>${esc(t.phTitle)}</h2><p class="hint">${esc(t.phWhat)}</p></div>
      ${strips || `<p class="hint">${esc(t.phEmpty)}</p>`}${tools}
      ${S.msg.ph ? `<div class="note">${esc(S.msg.ph)}</div>` : ""}${S.err.ph ? `<div class="errbox">${esc(S.err.ph)}</div>` : ""}
    </section>`;
  }
  async function addPhotos(files, challenge) {
    S.err.ph = ""; const n = files.length; let done = 0;
    try {
      for (const f of files) {
        S.msg.ph = t.phUp(done + 1, n); draw();
        const buf = await f.arrayBuffer();
        const exif = readExif(buf), when = exifTime(exif);
        const [originalSha256, enc] = await Promise.all([sha256Hex(buf), reencode(f, { max: 1600, maxBytes: 1_400_000 })]);
        const data = await toBase64(enc.blob);
        const p = await asOwner((m) => { S.msg.ph = m; draw(); }, (token) => getJson("/api/photos", { token, owner: address, challenge, data, takenAt: when.at, tzKnown: when.tzKnown, hadGps: exif.hasGps, originalSha256, originalBytes: buf.byteLength }));
        S.data.photos = [...(S.data.photos ?? []), p];
        done++;
      }
      S.msg.ph = t.phDone(done);
    } catch (e) { S.msg.ph = done ? t.phDone(done) : ""; S.err.ph = t.err + e.message; }
    draw();
  }

  // ---------- draw + wire ----------
  function draw() {
    const set = (id, html) => { const el = $(id); if (el) { el.innerHTML = html; fillNames(el); } };
    set("rpHead", head(S.passport));
    set("rpOrg", orgPanel());
    set("rpResults", results());
    set("rpPrs", prs());
    set("rpHist", history());
    set("rpPhotos", photos());
    wire();
  }
  function wire() {
    $("rpPhotoBtn")?.addEventListener("click", changePhoto);
    $("rpPhotoRm")?.addEventListener("click", removePhoto);
    $("resOpen")?.addEventListener("click", () => { S.open.result = true; draw(); $("resForm")?.querySelector("input")?.focus(); });
    $("resCancel")?.addEventListener("click", () => { S.open.result = false; S.err.result = ""; draw(); });
    const form = $("resForm");
    if (form) {
      form.addEventListener("submit", (e) => { e.preventDefault(); sendResult(form); });
      form.dist.addEventListener("change", () => { S.form.dist = form.dist.value; $("resOther").hidden = form.dist.value !== "other"; });
      form.addEventListener("input", (e) => { if (e.target.name && e.target.name in S.form) S.form[e.target.name] = e.target.value; });
    }
    for (const b of document.querySelectorAll("[data-copy]")) b.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(b.dataset.copy); b.textContent = t.proofCopied; } catch { prompt("", b.dataset.copy); }
    });
    for (const b of document.querySelectorAll("[data-recheck]")) b.addEventListener("click", () => resultAction("recheck", b.dataset.recheck));
    for (const b of document.querySelectorAll("[data-del]")) b.addEventListener("click", () => resultAction("del", b.dataset.del));
    for (const b of document.querySelectorAll("[data-att]")) b.addEventListener("click", () => resultAction("att", b.dataset.id, { decision: b.dataset.att, owner: b.dataset.owner }));
    $("hImport")?.addEventListener("click", runImport);
    $("fitFiles")?.addEventListener("change", (e) => { const fs = [...(e.target.files ?? [])]; if (fs.length) uploadFit(fs); });
    $("hStop")?.addEventListener("click", () => S.abort?.abort());
    $("hDelete")?.addEventListener("click", async () => {
      try { await asOwner(null, (token) => getJson("/api/history/delete", { token, address })); S.data.history = { imported: false }; } catch (e) { S.err.hist = t.err + e.message; }
      draw();
    });
    $("phFiles")?.addEventListener("change", (e) => { const files = [...e.target.files]; if (files.length) addPhotos(files, Number($("phCh").value)); });
    for (const b of document.querySelectorAll("[data-phdel]")) b.addEventListener("click", async () => {
      try { await asOwner(null, (token) => getJson("/api/photos/delete", { token, owner: address, id: b.dataset.phdel })); S.data.photos = S.data.photos.filter((p) => p.id !== b.dataset.phdel); } catch (e) { S.err.ph = t.err + e.message; }
      draw();
    });
  }

  return {
    /** The placeholders passport.js puts in its page. */
    slots: { head: '<div id="rpHead"></div>', org: '<div id="rpOrg"></div>', results: '<div id="rpResults"></div>', prs: '<div id="rpPrs"></div>', hist: '<div id="rpHist"></div>', photos: '<div id="rpPhotos"></div>' },
    load, draw,
    setPassport(p) { S.passport = p; },
    async setViewer(me) {
      S.me = me;
      if (asOrganizer() && me === address && !S.orgReview) { try { S.orgReview = (await getJson("/api/results/review")).results; } catch { /* none */ } }
      draw();
    },
  };
}
