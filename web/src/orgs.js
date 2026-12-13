// "For organizations" (/empresas, /orgs): companies, health insurers, municipalities and clubs, and AI agents.
// A static page: the copy lives here in Spanish and English (like share.js), drawn once. Everything it promises is
// built on pieces that exist (events with pools, sponsors per km, stamps, the passport, the agent API); what does not
// exist yet is said plainly, and prices are left as placeholders.
import "./style.css";
import "./topbar.js"; // back to the app, "Mi agenda", "Mi pasaporte"
import { registerSW } from "./pwa.js";
import "./orgs.css";
registerSW();

const EMAIL = "vicentewolde@gmail.com";

const T = {
  es: {
    title: "Run or Pay · Para organizaciones",
    testnet: "Testnet", foot: "Run or Pay · Build Your Bridge · solo testnet", source: "Código ↗", home: "App", manifest: "Agentes", other: "EN", otherLang: "en",
    kicker: "Para organizaciones",
    h1: ["Kilómetros que", "valen algo."],
    lede: "Run or Pay convierte cada kilómetro corrido en un hecho verificable en Stellar, sin revelar la ruta. Una empresa, una aseguradora, un municipio o un club puede financiar una causa por km, premiar la constancia y ver totales. Nunca recorridos ni datos de salud.",
    nav: [["empresas", "Empresas"], ["seguros", "Seguros de salud"], ["municipios", "Municipios y clubes"], ["agentes", "Agentes de IA"], ["contacto", "Contacto"]],
    seeTitle: "Lo que ve la organización", see: ["Km totales probados", "Cuántas personas participan y cuántas cumplen", "USDC entregados a la causa, con su transacción", "Sellos de finisher y de evento"],
    neverTitle: "Lo que nunca ve", never: ["Rutas o puntos GPS", "Dónde vive o trabaja alguien", "Frecuencia cardiaca, ritmo, peso", "A qué hora corrió cada uno"],
    privacyNote: "Cada carrera se prueba en el teléfono con una prueba de conocimiento cero; el contrato en Stellar solo recibe los km. Los corredores aparecen con una dirección de Stellar, no con su nombre.",
    status: { live: "Funciona hoy en testnet", next: "Por construir", explore: "En exploración" },
    how: "Cómo funciona",
    co: {
      kicker: "01 · Empresas",
      h: "Bienestar que se puede verificar",
      lead: "La empresa pone un fondo por cada km que corren sus colaboradores, para una causa que elijan juntos, o iguala lo que cada persona apuesta a su meta. Cada uno prueba sus carreras en privado: la empresa ve totales, nunca rutas ni datos de salud.",
      steps: [
        ["Un evento de la empresa", "Por ejemplo «Diciembre activo: 40 km por persona». Link de invitación, inscripción con la wallet y, si quieren, un monto por persona para un pozo: los que no cumplen financian a los que sí."],
        ["Patrocinio por km", "La empresa patrocina los desafíos de su gente: X USDC por km probado, con un tope, para la causa. El dinero queda en un escrow de Trustless Work; al cierre la causa recibe lo probado y el resto vuelve a la empresa."],
        ["Corren y lo prueban", "Con Strava (Garmin, Coros, Polar, Apple Watch) o un GPX. Cada carrera se prueba con conocimiento cero y quien cumple recibe un sello de finisher en su pasaporte."],
      ],
      match: "Variante «igualar»: si alguien apuesta 10 USDC a su meta, la empresa suma un patrocinio por km con tope de 10 USDC para la causa. Cada km que corra suma para la causa; si no cumple, su propia apuesta va a la causa o al pozo.",
      have: "Hoy: eventos con pozo, patrocinio por km con escrow, sellos on-chain, pasaporte por corredor.",
      todo: "Falta: un panel agregado para la empresa (totales del equipo) y patrocinar todos los desafíos de un evento con una sola firma.",
      price: "Precio: [precio a definir]",
    },
    ins: {
      kicker: "02 · Seguros de salud",
      h: "Prueba de actividad sin entregar tus datos",
      lead: "Un descuento en la prima por mantenerse activo, sin que la aseguradora reciba tu GPS, tu ritmo cardiaco ni tus horarios. La aseguradora aprende un solo hecho: «≥ 40 km este mes». Nada más.",
      learns: "Qué aprende", learnsText: "Que una dirección probó al menos 40 km entre el 1 y el 30 del mes, verificado por un contrato en Stellar que cualquiera puede consultar.",
      not: "Qué no aprende", notText: "Rutas, ubicación, ritmo, frecuencia cardiaca, a qué hora ni con quién corriste.",
      how: "Cómo", howText: "Es un desafío de Run or Pay con meta de 40 km y plazo de un mes. El registro on-chain ya guarda solo los km probados de cada desafío.",
      gap: "Lo que falta", gapText: "Vincular la dirección con la póliza sin exponer la identidad (una credencial verificable, por ejemplo con AgentPey), antifraude más fuerte (datos firmados por el reloj, frecuencia cardiaca dentro de la prueba) y un piloto con una aseguradora.",
      discount: "Descuento: [a definir con cada aseguradora]",
    },
    mu: {
      kicker: "03 · Municipios y clubes",
      h: "Santiago Corre",
      lead: "El municipio se compromete con un monto por cada km que corran sus vecinos, para una causa local. El contador sube a la vista de todos; cada evento deja un ranking y sellos en el pasaporte de quienes participan.",
      exTitle: "Ejemplo (no es un acuerdo existente)",
      ex: "La municipalidad promete [monto a definir] por km corrido por vecinos durante marzo, con un tope de [a definir], para [causa local a definir: plazas activas, deporte escolar…].",
      steps: [
        ["Evento público", "Corridas sociales o carreras con fecha, lugar y distancia. Cualquiera se inscribe con el link; el municipio organiza y recibe su sello de organizador."],
        ["Compromiso por km", "El municipio patrocina por km con tope, en un escrow de Trustless Work. La causa es una dirección de Stellar de la organización local: el pago queda a la vista en la cadena."],
        ["Ranking y sellos", "Km probados por participante, metas cumplidas y sellos de asistencia en el pasaporte de cada vecino. Las carreras oficiales pueden emitir certificados al estilo de Verning."],
      ],
      clubs: "Clubes: pozo del club (las apuestas de quien no cumple se reparten entre quienes cumplen), duelos 1 a 1 y el coach del club como testigo.",
      todo: "Hoy el patrocinio por km va desafío por desafío. Un compromiso por km sobre todo un evento, con su contador, es el siguiente paso.",
    },
    ag: {
      kicker: "04 · Agentes de IA",
      h: "Leen, sugieren, preparan. Tú firmas.",
      lead: "Run or Pay tiene un manifiesto y un servidor MCP para agentes, por ejemplo un agente de AgentPey con identidad y pagos en Stellar. Los agentes nunca tienen llaves: toda escritura vuelve como una transacción sin firmar que la persona firma en su wallet.",
      items: [
        ["Leer el progreso", "get_challenge y get_passport: km probados, km que faltan, días restantes, sellos. Para recordarle a alguien «te quedan 6 km y 2 días»."],
        ["Sugerir metas", "suggest_goal: tres metas (cómoda, exigente, al límite) a partir de totales semanales. Sin GPS."],
        ["Preparar patrocinios", "prepare_sponsor: la transacción del escrow por km, sin firmar. El agente de una marca la prepara; un humano la firma."],
      ],
      manifest: "Manifiesto", mcp: "Endpoint MCP",
    },
    ct: {
      kicker: "Contacto",
      h: "¿Quieres un piloto?",
      lead: "Cuéntanos qué organización eres, cuántas personas correrían y qué causa te gustaría apoyar.",
      copy: "Copiar", copied: "¡Copiado!", copyFail: "Selecciona el correo y cópialo",
    },
  },
  en: {
    title: "Run or Pay · For organizations",
    testnet: "Testnet", foot: "Run or Pay · Build Your Bridge · testnet only", source: "Source ↗", home: "App", manifest: "Agents", other: "ES", otherLang: "es",
    kicker: "For organizations",
    h1: ["Kilometres that", "count."],
    lede: "Run or Pay turns every kilometre run into a fact anyone can verify on Stellar, without revealing the route. A company, an insurer, a municipality or a club can fund a cause per km, reward consistency and see totals. Never routes or health data.",
    nav: [["empresas", "Companies"], ["seguros", "Health insurance"], ["municipios", "Municipalities & clubs"], ["agentes", "AI agents"], ["contacto", "Contact"]],
    seeTitle: "What the organization sees", see: ["Total km proven", "How many people take part and how many make it", "USDC paid to the cause, with its transaction", "Finisher and event stamps"],
    neverTitle: "What it never sees", never: ["Routes or GPS points", "Where anyone lives or works", "Heart rate, pace, weight", "When each person ran"],
    privacyNote: "Each run is proven on the phone with a zero-knowledge proof; the Stellar contract only receives the km. Runners show up as a Stellar address, not by name.",
    status: { live: "Works today on testnet", next: "To build", explore: "Exploring" },
    how: "How it works",
    co: {
      kicker: "01 · Companies",
      h: "Wellness you can verify",
      lead: "The company funds a pool for every km its people run, for a cause they pick together, or matches what each person stakes on their goal. Everyone proves their runs privately: the company sees totals, never routes or health data.",
      steps: [
        ["A company event", "For example \"Active December: 40 km each\". Invite link, sign-up with a wallet and, if you like, a stake per person for a pool: those who miss fund those who make it."],
        ["Sponsor per km", "The company sponsors its people's challenges: X USDC per km proven, up to a cap, for the cause. The money sits in a Trustless Work escrow; at the end the cause gets what was proven and the rest goes back to the company."],
        ["They run and prove it", "With Strava (Garmin, Coros, Polar, Apple Watch) or a GPX. Every run is proven with zero knowledge, and whoever makes it gets a finisher stamp in their passport."],
      ],
      match: "The \"match\" variant: if someone stakes 10 USDC on their goal, the company adds a per-km sponsorship capped at 10 USDC for the cause. Every km they run adds up for the cause; if they miss, their own stake goes to the cause or the pool.",
      have: "Today: events with a pool, sponsor per km with an escrow, on-chain stamps, a passport per runner.",
      todo: "Missing: an aggregate dashboard for the company (team totals) and sponsoring every challenge of an event with one signature.",
      price: "Price: [price to be defined]",
    },
    ins: {
      kicker: "02 · Health insurance",
      h: "Proof of activity without handing over your data",
      lead: "A premium discount for staying active, without the insurer getting your GPS, your heart rate or your schedule. The insurer learns one fact: \"≥ 40 km this month\". Nothing else.",
      learns: "What it learns", learnsText: "That an address proved at least 40 km between the 1st and the 30th, verified by a Stellar contract anyone can query.",
      not: "What it doesn't", notText: "Routes, location, pace, heart rate, when or with whom you ran.",
      how: "How", howText: "It is a Run or Pay challenge with a 40 km goal and a one-month window. The on-chain registry already keeps only the km proven for each challenge.",
      gap: "What is missing", gapText: "Linking the address to the policy without exposing identity (a verifiable credential, for example with AgentPey), stronger anti-cheat (watch-signed data, heart rate inside the proof) and a pilot with an insurer.",
      discount: "Discount: [to be defined with each insurer]",
    },
    mu: {
      kicker: "03 · Municipalities & clubs",
      h: "Santiago Corre",
      lead: "The municipality pledges an amount for every km its residents run, for a local cause. The counter goes up in plain sight; each event leaves a ranking and stamps in the passport of everyone who took part.",
      exTitle: "Example (not an existing agreement)",
      ex: "The municipality pledges [amount to be defined] per km run by residents during March, up to [to be defined], for [local cause to be defined: active parks, school sport…].",
      steps: [
        ["Public event", "Social runs or races with a date, a place and a distance. Anyone signs up with the link; the municipality organizes and gets its organizer stamp."],
        ["Pledge per km", "The municipality sponsors per km with a cap, in a Trustless Work escrow. The cause is the local organization's Stellar address: the payment is visible on chain."],
        ["Ranking and stamps", "Km proven per participant, goals met, and attendance stamps in every resident's passport. Official races can issue Verning-style certificates."],
      ],
      clubs: "Clubs: a club pool (the stakes of whoever misses are split among those who make it), 1-to-1 duels, and the club coach as witness.",
      todo: "Today the per-km pledge goes challenge by challenge. A per-km pledge over a whole event, with its counter, is the next step.",
    },
    ag: {
      kicker: "04 · AI agents",
      h: "They read, suggest, prepare. You sign.",
      lead: "Run or Pay has a manifest and an MCP server for agents, for example an AgentPey agent with identity and payments on Stellar. Agents never hold keys: every write comes back as an unsigned transaction the person signs in their wallet.",
      items: [
        ["Read progress", "get_challenge and get_passport: km proven, km left, days left, stamps. Enough to remind someone \"6 km and 2 days to go\"."],
        ["Suggest goals", "suggest_goal: three goals (comfortable, push, stretch) from weekly totals. No GPS."],
        ["Prepare sponsorships", "prepare_sponsor: the per-km escrow transaction, unsigned. A brand's agent prepares it; a human signs it."],
      ],
      manifest: "Manifest", mcp: "MCP endpoint",
    },
    ct: {
      kicker: "Contact",
      h: "Want a pilot?",
      lead: "Tell us what organization you are, how many people would run and which cause you would like to back.",
      copy: "Copy", copied: "Copied!", copyFail: "Select the address and copy it",
    },
  },
};

const pick = () => {
  const q = new URLSearchParams(location.search).get("lang");
  if (q === "es" || q === "en") return q;
  try { const s = localStorage.getItem("rop-lang"); if (s === "es" || s === "en") return s; } catch { /* fine */ }
  return /^es\b/i.test(navigator.language ?? "") ? "es" : "en";
};
const LANG = pick();
const t = T[LANG];
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const tag = (kind) => `<span class="tag ${kind === "explore" ? "warn" : kind === "live" ? "run" : ""}">${esc(t.status[kind])}</span>`;
const steps = (list) => `<ol class="og-steps">${list.map(([b, p], i) => `<li><span class="n">0${i + 1}</span><b>${esc(b)}</b><p>${esc(p)}</p></li>`).join("")}</ol>`;
const list = (xs, cls) => `<ul class="${cls}">${xs.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`;

const curl = `curl ${location.origin}/.well-known/run-or-pay.json

curl -X POST ${location.origin}/api/mcp \\
  -H 'content-type: application/json' \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call",
       "params":{"name":"get_challenge","arguments":{"id":1}}}'`;

function draw() {
  const { co, ins, mu, ag, ct } = t;
  $("main").innerHTML = `
  <section class="og-hero">
    <p class="kicker">${esc(t.kicker)}</p>
    <h1>${esc(t.h1[0])} <span class="hl">${esc(t.h1[1])}</span></h1>
    <p class="lede">${esc(t.lede)}</p>
    <nav class="og-nav" aria-label="${esc(t.kicker)}">${t.nav.map(([id, label]) => `<a class="btn sm ghost" href="#${id}">${esc(label)}</a>`).join("")}</nav>
  </section>

  <section class="og-privacy">
    <div class="panel"><p class="kicker og-yes">${esc(t.seeTitle)}</p>${list(t.see, "og-list yes")}</div>
    <div class="panel"><p class="kicker og-no">${esc(t.neverTitle)}</p>${list(t.never, "og-list no")}</div>
    <p class="hint og-span">${esc(t.privacyNote)}</p>
  </section>

  <section class="og-sec" id="empresas">
    <div class="og-head"><p class="kicker">${esc(co.kicker)}</p><h2>${esc(co.h)}</h2>${tag("live")}</div>
    <p class="og-lead">${esc(co.lead)}</p>
    <p class="label">${esc(t.how)}</p>
    ${steps(co.steps)}
    <p class="og-note">${esc(co.match)}</p>
    <div class="og-facts">
      <p><span class="tag run">${esc(t.status.live)}</span> ${esc(co.have)}</p>
      <p><span class="tag">${esc(t.status.next)}</span> ${esc(co.todo)}</p>
      <p class="og-price">${esc(co.price)}</p>
    </div>
  </section>

  <section class="og-sec" id="seguros">
    <div class="og-head"><p class="kicker">${esc(ins.kicker)}</p><h2>${esc(ins.h)}</h2>${tag("explore")}</div>
    <p class="og-lead">${esc(ins.lead)}</p>
    <div class="og-proof" aria-hidden="true"><span>≥ 40 km</span><small>${LANG === "es" ? "1–30 nov · verificado en Stellar" : "Nov 1–30 · verified on Stellar"}</small></div>
    <dl class="og-dl">
      <div><dt>${esc(ins.learns)}</dt><dd>${esc(ins.learnsText)}</dd></div>
      <div><dt>${esc(ins.not)}</dt><dd>${esc(ins.notText)}</dd></div>
      <div><dt>${esc(ins.how)}</dt><dd>${esc(ins.howText)}</dd></div>
      <div><dt>${esc(ins.gap)}</dt><dd>${esc(ins.gapText)}</dd></div>
    </dl>
    <p class="og-price">${esc(ins.discount)}</p>
  </section>

  <section class="og-sec" id="municipios">
    <div class="og-head"><p class="kicker">${esc(mu.kicker)}</p><h2>${esc(mu.h)}</h2>${tag("live")}</div>
    <p class="og-lead">${esc(mu.lead)}</p>
    <div class="og-example"><p class="label">${esc(mu.exTitle)}</p><p>${esc(mu.ex)}</p></div>
    <p class="label">${esc(t.how)}</p>
    ${steps(mu.steps)}
    <p class="og-note">${esc(mu.clubs)}</p>
    <div class="og-facts"><p><span class="tag">${esc(t.status.next)}</span> ${esc(mu.todo)}</p></div>
  </section>

  <section class="og-sec" id="agentes">
    <div class="og-head"><p class="kicker">${esc(ag.kicker)}</p><h2>${esc(ag.h)}</h2>${tag("live")}</div>
    <p class="og-lead">${esc(ag.lead)}</p>
    <div class="og-agents">${ag.items.map(([b, p]) => `<div class="panel"><b class="og-b">${esc(b)}</b><p class="hint">${esc(p)}</p></div>`).join("")}</div>
    <pre class="og-code"><code>${esc(curl)}</code></pre>
    <p class="row og-links"><a class="btn sm dark" href="/.well-known/run-or-pay.json">${esc(ag.manifest)} ↗</a><span class="hint">${esc(ag.mcp)}: <code>POST /api/mcp</code></span></p>
  </section>

  <section class="og-cta" id="contacto">
    <div class="og-cta-copy"><p class="kicker">${esc(ct.kicker)}</p><h2>${esc(ct.h)}</h2><p class="hint">${esc(ct.lead)}</p></div>
    <div class="og-mail">
      <code id="mail" class="og-addr" tabindex="0">${esc(EMAIL)}</code>
      <button class="btn primary" id="copyMail" type="button">${esc(ct.copy)}</button>
    </div>
  </section>`;

  $("copyMail").addEventListener("click", async () => {
    const b = $("copyMail");
    try { await navigator.clipboard.writeText(EMAIL); b.textContent = ct.copied; b.classList.add("done"); }
    catch {
      const r = document.createRange(); r.selectNodeContents($("mail"));
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
      let ok = false;
      try { ok = document.execCommand("copy"); } catch { /* the address stays selected */ }
      b.textContent = ok ? ct.copied : ct.copyFail;
    }
    setTimeout(() => { b.textContent = ct.copy; b.classList.remove("done"); }, 2200);
  });
}

// ---------- language ----------
document.documentElement.lang = LANG;
document.title = t.title;
for (const el of document.querySelectorAll("[data-t]")) el.textContent = t[el.dataset.t];
const lb = $("langBtn");
if (lb) {
  const u = new URLSearchParams(location.search); u.set("lang", t.otherLang);
  lb.href = `?${u}${location.hash}`; lb.textContent = t.other; lb.setAttribute("aria-label", t.otherLang === "en" ? "English" : "Español");
  lb.addEventListener("click", () => { try { localStorage.setItem("rop-lang", t.otherLang); } catch { /* fine */ } });
}
draw();
