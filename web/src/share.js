// The public page of one challenge (/c/<id>): goal, progress, stake, and a finisher certificate once the goal is met.
// The server fills in Open Graph tags and a #boot JSON (the challenge, cached 30 s); this script draws it and keeps
// it fresh from /api/challenge. Only the "¿Cumplirá?" (bets) and "Sponsor this run" panels use a wallet: Varial and the
// Stellar SDK are loaded on demand, when a visitor bets, sponsors or asks for test USDC.
import { pickLang } from "./lang-pick.js";
import "./style.css";
import "./topbar.js"; // back to the app, "Mi agenda", "Mi pasaporte"
import { registerSW } from "./pwa.js";
import * as W from "./wallet.js";
import "./share.css";
import { challengeTag, goalLabel } from "./goals.js";
import { fillNames, nameOf, resolve as resolveName, who } from "./names.js";
import { shareSheet } from "./social.js";
registerSW();

const EXPERT = "https://stellar.expert/explorer/testnet";
const FALLBACK_REGISTRY = "CDEX6HMZ35POWVDAQH6IDALPEFQNIEPCPOI3FWCMS4JM5WV5GTVKY2UI";

// ---------- strings ----------
const T = {
  es: {
    testnet: "Testnet", foot: "Proof of Run · Build Your Bridge · solo testnet", source: "Código ↗", other: "EN", otherLang: "en",
    challenge: "Desafío", by: "antes del", runner: "Corredor", witness: "Testigo",
    phTitle: "Fotos de la carrera", phWhat: "¿Qué es esto? Fotos que el corredor agregó como evidencia extra. La hora de cada foto (EXIF) se compara con la ventana del desafío; la ubicación GPS se borró antes de subirla.",
    phIn: "Dentro de la ventana", phOut: "Fuera de la ventana", phNoTime: "Sin hora en la foto", phTz: "hora local del teléfono", phGps: "GPS borrado", phSha: "sha256 del original",
    st_released: "Meta cumplida · depósito devuelto", st_resolved_cause: "No cumplida · depósito donado", st_resolved_pool: "No cumplida · depósito al fondo",
    st_disputed: "No cumplida · esperando al testigo", st_met: "Meta cumplida · liberando", st_passed: "Plazo vencido", st_running: "En curso",
    proven: "km probados", of: "de", stake: "En juego", runs: "Carreras", time: "Tiempo", ifMissed: "Si no cumple", minHr: "Pulso mínimo", minHrHint: "Promedio de cada carrera, según el reloj", bpm: "ppm",
    ended: "terminado", settled: "cerrado", minLeft: (n) => `quedan ${n} min`, hLeft: (n) => `quedan ${n} h`, dLeft: (n) => `${n === 1 ? "queda 1 día" : `quedan ${n} días`}`,
    pool: "Pozo del club", cause: "Una causa",
    noteRunning: (goal, by, amt, to) => `Si no prueba ${goal} km antes del ${by}, los ${amt} USDC van ${to}.`,
    noteMet: (amt) => `Meta cumplida. Los ${amt} USDC vuelven al corredor.`,
    noteReleased: (amt) => `Meta cumplida. Los ${amt} USDC volvieron al corredor (Trustless Work cobra 0,3%).`,
    noteDisputed: (to) => `El plazo venció antes de la meta. El testigo envía el depósito ${to}.`,
    noteResolved: (to) => `El plazo venció antes de la meta. El depósito se fue ${to}.`,
    toPool: "al pozo del club", toCause: "a la causa",
    escrow: "Escrow ↗", registry: "Registro de carreras ↗", account: "Ver cuenta ↗",
    howTitle: "Cómo funciona",
    how: ["El depósito queda en un escrow de Trustless Work, no en manos de nadie.", "Cada carrera se prueba en el navegador con una prueba de conocimiento cero.", "Un contrato en Stellar la verifica. La ruta nunca sale del teléfono."],
    ctaTitle: "¿Y tú?", ctaText: "Apuesta por tu propia meta. Si corres, recuperas tu plata.", cta: "Crea tu propio desafío",
    copy: "Copiar link", copied: "¡Link copiado!", share: "Compartir", copyFail: "No se pudo copiar: ",
    shareText: (g, amt, n) => `${n ? `${n} apostó` : "Aposté"} ${amt} USDC a que corre ${g} km. Cada km se prueba en Stellar con conocimiento cero. ¿Cumplirá?`,
    storyLine: (g, r, amt) => `de ${g} km · ${r} carrera${r === 1 ? "" : "s"} · ${amt} USDC en juego`,
    certTitle: "Certificado · Proof of Run", certLead: "Se certifica que", certDid: "completó", certIn: (n) => `en ${n} carrera${n === 1 ? "" : "s"} · meta`,
    certVerified: "Verificado en Stellar con una prueba de conocimiento cero",
    certPrivate: "La ruta nunca se reveló: ni un solo punto GPS salió de su teléfono.",
    certDate: "Fecha", certNo: "Desafío", certSeal: "verificado", certMotto: "Tu distancia. Verificada. Para siempre.",
    print: "Imprimir / PDF",
    notFound: "Desafío no encontrado", notFoundText: (id) => `No hay un desafío #${id} en el registro.`, error: "No se pudo cargar el desafío: ",
    sponKicker: "Patrocinio por km", sponTitle: "Patrocina esta carrera",
    sponLead: "Pones una cantidad de USDC por cada km que el corredor pruebe, con un tope. Ese dinero va a quien tú elijas: una causa, el propio corredor u otra cuenta.",
    sponHowTitle: "¿Cómo funciona el patrocinio?",
    sponStep1: (cap) => `Tú (patrocinador) depositas hasta ${cap} USDC en un escrow de Trustless Work.`,
    sponStep2: "El corredor corre y prueba cada carrera con una prueba ZK en Stellar.",
    sponStep3: (rate, to) => `Al cierre, por cada km probado van ${rate} USDC a ${to}. Lo que no se usa vuelve a ti.`,
    sponStepYou: "Tú", sponStepRun: "Corredor", sponStepTo: "Beneficiario",
    sponRules: [
      "Se paga por km probado, cumpla o no la meta: si corre 7 de 10 km, se pagan 7 km.",
      "Cuenta hasta que el desafío cierra: al cumplir la meta o al vencer el plazo. Ahí el juez liquida el escrow solo.",
      "Nadie más toca el dinero: el escrow paga al beneficiario y te devuelve el resto, en la misma transacción.",
    ],
    sponWhyTitle: "¿Para qué patrocinar?",
    sponWhy: [
      ["Corre por una causa", "Como una corrida solidaria: cada km del corredor junta plata para una organización."],
      ["Motiva a un amigo", "Pagas por cada km que corra, directo a él: un premio que crece con el esfuerzo."],
      ["Una marca que apoya", "Tu patrocinio y tu mensaje quedan en la página pública del desafío y en cada link compartido."],
    ],
    sponRate: "USDC por km", sponCap: "Tope total (USDC)", sponCause: "¿Quién recibe el dinero?", sponOther: "Otro monto",
    sponCapIs: (rate, cap, k) => `El tope es lo máximo que puedes llegar a pagar en total. Con ${rate} USDC por km y tope ${cap} USDC: aunque corra ${k} km, pagas como máximo ${cap}.`,
    sponCapFull: (cap, k) => `El tope se alcanza a los ${k} km. Depositas los ${cap} USDC al patrocinar; lo no usado vuelve a ti.`,
    sponIf: (k, n, to) => `Si corre ${k} km, ${to} recibe ${n} USDC.`,
    sponHow: (cap) => `Depositas ${cap} USDC (el tope) en un escrow de Trustless Work. Lo que no se use vuelve a ti.`,
    benRunner: "El corredor", benRunnerAbout: "Un premio por km para motivarlo: el dinero va a su cuenta.",
    benCustom: "Otra cuenta", benCustomAbout: "Un nombre de Proof of Run, nombre*dominio (ej. vicente*agentpey.com) o una cuenta G…",
    benFind: "Buscar", benFound: (a) => `Encontrado: ${a}`, benNotFound: "No encontramos esa cuenta: ",
    benDemo: "demo · ficticia", toRunner: "el corredor", toCustom: "esa cuenta",
    sponBadRate: "El monto por km va de 0,01 a 100 USDC.", sponBadCap: "El tope es un número entero de USDC, de 1 a 1000.", sponNeedBen: "Elige quién recibe el dinero (y busca la cuenta si es otra).",
    sponFor: (to) => `para ${to}`,
    sponNote: "Mensaje (opcional)", sponNotePh: "¡Vamos! Cada km cuenta", sponBtn: "Patrocinar con Varial", sponTwo: "Dos firmas: crear el escrow y depositar.",
    sponFaucet: "Obtener USDC de prueba",
    sponConnect: "Conectando Varial…", sponSign1: "Firma 1 de 2: crear el escrow…", sponSign2: "Firma 2 de 2: depositar…", sponSaving: "Guardando el patrocinio…",
    sponDone: (n) => `¡Listo! Tus ${n} USDC están en el escrow. El beneficiario cobra al cierre del desafío y lo no usado vuelve a ti.`,
    sponLow: (have, cap) => `Tienes ${have} USDC y el tope es ${cap}. Toma USDC de prueba primero.`,
    sponFailed: "No se pudo patrocinar: ",
    sponList: "Patrocinadores", sponNone: "Nadie patrocina todavía. Sé el primero.",
    sponTotal: (n, max) => `${n} ${n === 1 ? "patrocinador" : "patrocinadores"} · hasta ${max} USDC comprometidos`,
    sponTotalPaid: (n, paid) => `${n} ${n === 1 ? "patrocinador" : "patrocinadores"} · ${paid} USDC pagados`,
    sponPledge: (rate, cap) => `${rate} USDC/km · tope ${cap} USDC`,
    sponNow: (n) => `Lleva ${n} USDC`,
    sponPaid: (n) => `Pagó ${n} USDC`, sponBack: (n) => `${n} USDC volvieron al patrocinador`, sponTx: "Tx ↗",
    sponClosed: "Este desafío ya cerró: no recibe nuevos patrocinios.",
    noWallet: "Varial no está instalada en este navegador. Instálala desde varialwallet.com, pásala a Testnet y vuelve.",
    wrongNet: "Varial está en otra red. Abre Varial → Settings → Network → Testnet.", declined: "rechazaste la firma en Varial",
    fauWorking: "Preparando USDC de prueba…", fauDone: (n) => `Tienes ${n} USDC de prueba.`, fauFail: "No se pudo obtener USDC de prueba: ",
    you: "tú",
    betKicker: "Respalda al corredor", betTitle: "¿Cumplirá?",
    betLead: "Pon USDC a SÍ o a NO. Si gana tu lado, recuperas lo tuyo más una parte de lo que puso el otro lado, en proporción a tu apuesta.",
    betToy: "Testnet, plata de prueba. Es un juego entre amigos.",
    betYes: "Sí cumple", betNo: "No cumple", yes: "SÍ", no: "NO", betAmount: "Monto", betSide: "Tu apuesta",
    betPays: (x) => `paga ~${x}`, betEmpty: "sin apuestas",
    betPreview: (side, amt, got) => side === "yes" ? `Si cumple, tus ${amt} USDC vuelven como ~${got} USDC.` : `Si no cumple, tus ${amt} USDC vuelven como ~${got} USDC.`,
    betCloses: (when) => `Las apuestas cierran a mitad del plazo, o 24 h antes del cierre si eso es antes: ${when}.`,
    betBtn: "Apostar con Varial", betTwo: "Dos firmas: crear tu escrow y depositar. Cada apuesta es su propio escrow de Trustless Work; el juez lo liquida solo.",
    betSign1: "Firma 1 de 2: crear el escrow…", betSign2: "Firma 2 de 2: depositar…", betSaving: "Guardando la apuesta…",
    betDone: (side, n) => `¡Listo! Tus ${n} USDC están en ${side}.`, betFailed: "No se pudo apostar: ",
    betLow: (have, n) => `Tienes ${have} USDC y la apuesta es de ${n}. Toma USDC de prueba primero.`,
    betSelf: "El corredor no puede apostar en su contra (sí a su favor).",
    betClosed: "Apuestas cerradas. Se liquidan solas cuando el desafío termina.",
    betList: "Apuestas", betNone: "Nadie ha apostado todavía.",
    betTotal: (n, y, no) => `${n} ${n === 1 ? "apuesta" : "apuestas"} · ${y} USDC en SÍ · ${no} en NO`,
    betWon: (side, x) => `Ganó ${side}: cada 1 USDC pagó ${x}`,
    betRefund: (side) => `Ganó ${side}, pero nadie le apostó: todas las apuestas volvieron.`,
    betSettling: "Liquidando las apuestas en Stellar…",
    k_won: "Ganó", k_lost: "Perdió", k_refund: "Devuelta", betGot: (n) => `+${n} USDC`,
    myBet: "Tu apuesta", myBetLine: (amt, side, got) => `Tu apuesta: ${amt} USDC al ${side} · si termina así ganarías ~${got} USDC`,
    myBetLose: (amt, side) => `Tu apuesta: ${amt} USDC al ${side} · si termina así, la perderías`,
    myBetBack: (amt, side) => `Tu apuesta: ${amt} USDC al ${side} · si termina así recuperarías tus ${amt} USDC (nadie apostó al lado contrario)`,
    myBetIf: (y, n) => `Si cumple: ~${y} USDC · si no cumple: ~${n} USDC (incluye lo que apostaste; antes del 0,3% de Trustless Work).`,
    myBetFinal: (n) => `Liquidada: recibiste ${n} USDC.`, myBetLost: "Liquidada: esta vez perdiste lo apostado.",
    myBetWhere: "¿Dónde está tu plata? En un escrow de Trustless Work a tu nombre (un contrato en Stellar, no en tu saldo). Al liquidarse vuelve sola a tu cuenta.",
    myBetAll: "Ver todas mis apuestas ↗", myBetEscrow: "Tu escrow ↗",
  },
  en: {
    testnet: "Testnet", foot: "Proof of Run · Build Your Bridge · testnet only", source: "Source ↗", other: "ES", otherLang: "es",
    challenge: "Challenge", by: "by", runner: "Runner", witness: "Witness",
    phTitle: "Run photos", phWhat: "What is this? Photos the runner added as extra evidence. Each photo's time (EXIF) is compared with the challenge window; the GPS location was removed before upload.",
    phIn: "Inside the window", phOut: "Outside the window", phNoTime: "No time in the photo", phTz: "phone's local time", phGps: "GPS removed", phSha: "sha256 of the original",
    st_released: "Met · stake returned", st_resolved_cause: "Missed · stake donated", st_resolved_pool: "Missed · stake to the pool",
    st_disputed: "Missed · waiting for witness", st_met: "Goal met · releasing", st_passed: "Deadline passed", st_running: "Running",
    proven: "km proven", of: "of", stake: "At stake", runs: "Runs", time: "Time", ifMissed: "If missed", minHr: "Heart-rate floor", minHrHint: "Average of each run, from the watch", bpm: "bpm",
    ended: "ended", settled: "settled", minLeft: (n) => `${n} min left`, hLeft: (n) => `${n} h left`, dLeft: (n) => `${n} day${n === 1 ? "" : "s"} left`,
    pool: "Club pool", cause: "A cause",
    noteRunning: (goal, by, amt, to) => `If ${goal} km are not proven by ${by}, the ${amt} USDC go ${to}.`,
    noteMet: (amt) => `Goal met. The ${amt} USDC go back to the runner.`,
    noteReleased: (amt) => `Goal met. The ${amt} USDC went back to the runner (Trustless Work keeps 0.3%).`,
    noteDisputed: (to) => `The deadline passed short of the goal. The witness sends the stake ${to}.`,
    noteResolved: (to) => `The deadline passed short of the goal. The stake went ${to}.`,
    toPool: "to the club pool", toCause: "to the cause",
    escrow: "Escrow ↗", registry: "Run registry ↗", account: "See account ↗",
    howTitle: "How it works",
    how: ["The stake sits in a Trustless Work escrow, not in anyone's pocket.", "Each run is proven in the browser with a zero-knowledge proof.", "A Stellar contract verifies it. The route never leaves the phone."],
    ctaTitle: "Your turn", ctaText: "Put money on your own goal. Run it, and you get it back.", cta: "Create your own challenge",
    copy: "Copy link", copied: "Link copied!", share: "Share", copyFail: "Could not copy: ",
    shareText: (g, amt, n) => `${n ? `${n} put` : "I put"} ${amt} USDC on running ${g} km. Every km is proven on Stellar with zero knowledge. Will they make it?`,
    storyLine: (g, r, amt) => `of ${g} km · ${r} run${r === 1 ? "" : "s"} · ${amt} USDC at stake`,
    certTitle: "Certificate · Proof of Run", certLead: "This certifies that", certDid: "completed", certIn: (n) => `in ${n} run${n === 1 ? "" : "s"} · goal`,
    certVerified: "Verified on Stellar with a zero-knowledge proof",
    certPrivate: "The route was never revealed: not a single GPS point left the runner's phone.",
    certDate: "Date", certNo: "Challenge", certSeal: "verified", certMotto: "Your distance. Verified. Forever.",
    print: "Print / PDF",
    notFound: "Challenge not found", notFoundText: (id) => `There is no challenge #${id} in the registry.`, error: "Could not load the challenge: ",
    sponKicker: "Sponsor per km", sponTitle: "Sponsor this run",
    sponLead: "You put an amount of USDC on every km the runner proves, with a cap. The money goes to whoever you choose: a cause, the runner, or another account.",
    sponHowTitle: "How does sponsoring work?",
    sponStep1: (cap) => `You (the sponsor) deposit up to ${cap} USDC into a Trustless Work escrow.`,
    sponStep2: "The runner runs and proves each run with a ZK proof on Stellar.",
    sponStep3: (rate, to) => `At the end, every km proven sends ${rate} USDC to ${to}. What is not used comes back to you.`,
    sponStepYou: "You", sponStepRun: "Runner", sponStepTo: "Beneficiary",
    sponRules: [
      "It pays per km proven, whether or not the goal is met: 7 of 10 km run means 7 km paid.",
      "It counts until the challenge closes: when the goal is met or the deadline passes. Then the judge settles the escrow on its own.",
      "Nobody else touches the money: the escrow pays the beneficiary and returns the rest to you, in the same transaction.",
    ],
    sponWhyTitle: "Why sponsor?",
    sponWhy: [
      ["Run for a cause", "Like a charity run: every km the runner proves raises money for an organization."],
      ["Push a friend", "You pay for every km they run, straight to them: a prize that grows with the effort."],
      ["A brand that backs runners", "Your pledge and your message stay on the challenge's public page and on every shared link."],
    ],
    sponRate: "USDC per km", sponCap: "Total cap (USDC)", sponCause: "Who gets the money?", sponOther: "Other amount",
    sponCapIs: (rate, cap, k) => `The cap is the most you can end up paying in total. With ${rate} USDC per km and a ${cap} USDC cap: even if they run ${k} km, you pay at most ${cap}.`,
    sponCapFull: (cap, k) => `The cap is reached at ${k} km. You deposit the ${cap} USDC when you sponsor; what is not used comes back to you.`,
    sponIf: (k, n, to) => `If they run ${k} km, ${to} gets ${n} USDC.`,
    sponHow: (cap) => `You deposit ${cap} USDC (the cap) into a Trustless Work escrow. Whatever is not used comes back to you.`,
    benRunner: "The runner", benRunnerAbout: "A prize per km to push them: the money goes to their account.",
    benCustom: "Another account", benCustomAbout: "A Proof of Run name, name*domain (e.g. vicente*agentpey.com) or a G… account",
    benFind: "Find", benFound: (a) => `Found: ${a}`, benNotFound: "We could not find that account: ",
    benDemo: "demo · fictional", toRunner: "the runner", toCustom: "that account",
    sponBadRate: "The amount per km goes from 0.01 to 100 USDC.", sponBadCap: "The cap is a whole number of USDC, from 1 to 1000.", sponNeedBen: "Choose who gets the money (and find the account if it is another one).",
    sponFor: (to) => `for ${to}`,
    sponNote: "Message (optional)", sponNotePh: "Go! Every km counts", sponBtn: "Sponsor with Varial", sponTwo: "Two signatures: create the escrow, then deposit.",
    sponFaucet: "Get test USDC",
    sponConnect: "Connecting Varial…", sponSign1: "Signature 1 of 2: create the escrow…", sponSign2: "Signature 2 of 2: deposit…", sponSaving: "Saving the pledge…",
    sponDone: (n) => `Done! Your ${n} USDC are in the escrow. The beneficiary is paid when the challenge closes; the rest comes back to you.`,
    sponLow: (have, cap) => `You have ${have} USDC and the cap is ${cap}. Get test USDC first.`,
    sponFailed: "Could not sponsor: ",
    sponList: "Sponsors", sponNone: "No sponsors yet. Be the first.",
    sponTotal: (n, max) => `${n} sponsor${n === 1 ? "" : "s"} · up to ${max} USDC pledged`,
    sponTotalPaid: (n, paid) => `${n} sponsor${n === 1 ? "" : "s"} · ${paid} USDC paid out`,
    sponPledge: (rate, cap) => `${rate} USDC/km · cap ${cap} USDC`,
    sponNow: (n) => `${n} USDC earned so far`,
    sponPaid: (n) => `Paid ${n} USDC`, sponBack: (n) => `${n} USDC back to the sponsor`, sponTx: "Tx ↗",
    sponClosed: "This challenge has closed: it takes no new sponsors.",
    noWallet: "Varial is not installed in this browser. Install it from varialwallet.com, switch it to Testnet, and come back.",
    wrongNet: "Varial is on another network. Open Varial → Settings → Network → Testnet.", declined: "you declined the signature in Varial",
    fauWorking: "Getting test USDC…", fauDone: (n) => `You have ${n} test USDC.`, fauFail: "Could not get test USDC: ",
    you: "you",
    betKicker: "Back the runner", betTitle: "Will they make it?",
    betLead: "Put USDC on YES or NO. If your side wins, you get yours back plus a share of what the other side put in, in proportion to your bet.",
    betToy: "Testnet, play money. A game between friends.",
    betYes: "Makes it", betNo: "Misses it", yes: "YES", no: "NO", betAmount: "Amount", betSide: "Your bet",
    betPays: (x) => `pays ~${x}`, betEmpty: "no bets",
    betPreview: (side, amt, got) => side === "yes" ? `If they make it, your ${amt} USDC come back as ~${got} USDC.` : `If they miss it, your ${amt} USDC come back as ~${got} USDC.`,
    betCloses: (when) => `Betting closes halfway through the window, or 24 h before the deadline if that comes first: ${when}.`,
    betBtn: "Bet with Varial", betTwo: "Two signatures: create your escrow, then deposit. Each bet is its own Trustless Work escrow; the judge settles it on its own.",
    betSign1: "Signature 1 of 2: create the escrow…", betSign2: "Signature 2 of 2: deposit…", betSaving: "Saving the bet…",
    betDone: (side, n) => `Done! Your ${n} USDC are on ${side}.`, betFailed: "Could not bet: ",
    betLow: (have, n) => `You have ${have} USDC and the bet is ${n}. Get test USDC first.`,
    betSelf: "The runner cannot bet against themselves (backing themselves is fine).",
    betClosed: "Betting is closed. Bets settle on their own when the challenge ends.",
    betList: "Bets", betNone: "No bets yet.",
    betTotal: (n, y, no) => `${n} bet${n === 1 ? "" : "s"} · ${y} USDC on YES · ${no} on NO`,
    betWon: (side, x) => `${side} won: every 1 USDC paid ${x}`,
    betRefund: (side) => `${side} won, but nobody bet on it: every bet went back.`,
    betSettling: "Settling the bets on Stellar…",
    k_won: "Won", k_lost: "Lost", k_refund: "Refunded", betGot: (n) => `+${n} USDC`,
    myBet: "Your bet", myBetLine: (amt, side, got) => `Your bet: ${amt} USDC on ${side} · if it ended now you would get ~${got} USDC`,
    myBetLose: (amt, side) => `Your bet: ${amt} USDC on ${side} · if it ended now, you would lose it`,
    myBetBack: (amt, side) => `Your bet: ${amt} USDC on ${side} · if it ended now you would get your ${amt} USDC back (nobody bet on the other side)`,
    myBetIf: (y, n) => `If they make it: ~${y} USDC · if they miss it: ~${n} USDC (your bet included; before Trustless Work's 0.3%).`,
    myBetFinal: (n) => `Settled: you got ${n} USDC.`, myBetLost: "Settled: this time you lost your bet.",
    myBetWhere: "Where is your money? In a Trustless Work escrow in your name (a contract on Stellar, not in your balance). When it settles, it comes back to your account on its own.",
    myBetAll: "See all my bets ↗", myBetEscrow: "Your escrow ↗",
  },
};
const q = new URLSearchParams(location.search);
const LANG = pickLang();
const t = T[LANG];
const LOCALE = LANG === "es" ? "es-CL" : "en-US";

// ---------- data ----------
let boot = {};
try { boot = JSON.parse(document.getElementById("boot")?.textContent ?? "{}") ?? {}; } catch { boot = {}; }
const ID = Number(boot.id ?? /^\/c\/(\d+)/.exec(location.pathname)?.[1] ?? q.get("id"));
const REGISTRY = boot.registry ?? FALLBACK_REGISTRY;
const CAUSES = boot.causes ?? [];

// ---------- helpers ----------
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const short = (a) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : "");
const km = (m, d = 1) => (m / 1000).toLocaleString(LOCALE, { maximumFractionDigits: d });
const money = (n) => Number(n ?? 0).toLocaleString(LOCALE, { maximumFractionDigits: 2 });
const day = (s) => new Date(s * 1000).toLocaleDateString(LOCALE, { weekday: "short", month: "short", day: "numeric" }).replace(/,/g, "").replace(/\./g, "");
const now = () => Date.now() / 1000;
// no ?lang: whoever opens the link reads it in their own language
const shareUrl = () => `${location.origin}/c/${ID}`;
function range(a, b) {
  const f = new Intl.DateTimeFormat(LOCALE, { day: "numeric", month: "short", year: "numeric" });
  try { return f.formatRange(new Date(a * 1000), new Date(b * 1000)).replace(/\./g, ""); } catch { return `${f.format(new Date(a * 1000))} – ${f.format(new Date(b * 1000))}`; }
}
function left(tEnd) {
  const s = tEnd - now();
  if (s <= 0) return t.ended;
  if (s < 3600) return t.minLeft(Math.ceil(s / 60));
  if (s < 86400 * 2) return t.hLeft(Math.round(s / 3600));
  return t.dLeft(Math.floor(s / 86400));
}
/** Same logic as status() in main.js. */
function status(c) {
  if (c.flags?.released) return [t.st_released, "ok"];
  if (c.flags?.resolved) return [c.destination?.kind === "pool" ? t.st_resolved_pool : t.st_resolved_cause, "bad"];
  if (c.flags?.disputed) return [t.st_disputed, "warn"];
  if (c.met) return [t.st_met, "ok"];
  if (now() > c.t_end) return [t.st_passed, "warn"];
  return [t.st_running, "run"];
}
const isMet = (c) => Boolean(c.met || c.flags?.released);
const settled = (c) => Boolean(c.flags?.released || c.flags?.resolved);
function whereTo(c) {
  const d = c.destination;
  if (!d) return { label: "?", to: t.toCause };
  if (d.kind === "pool") return { label: t.pool, to: `${t.toPool} (${short(d.address)})`, addr: d.address };
  const found = CAUSES.find((x) => x.address === d.address);
  const cause = found && LANG === "es" && found.name === "Test cause (testnet)" ? { ...found, name: "Causa de prueba (testnet)" } : found;
  return { label: cause?.name ?? t.cause, to: cause ? `${t.toCause} «${cause.name}»` : t.toCause, addr: d.address };
}

// ---------- drawing ----------
function certificate(c) {
  return `<section class="cert" aria-label="${esc(t.certTitle)}">
    <div class="cert-in">
      <div class="cert-top"><span class="cert-mark" aria-hidden="true">${logo(22)}</span><span>${esc(t.certTitle)}</span></div>
      <p class="cert-lead">${esc(t.certLead)}</p>
      ${who(c.runner, { link: `/p/${c.runner}`, cls: "cert-who" })}
      <p class="cert-lead">${esc(t.certDid)}</p>
      <div class="cert-km">${km(c.proven_m, 2)}<small>km</small></div>
      <p class="cert-sub">${esc(t.certIn(c.runs))} ${km(c.goal_m)} km</p>
      <p class="cert-ver"><span class="cert-check" aria-hidden="true">✓</span>${esc(t.certVerified)}</p>
      <p class="cert-priv">${esc(t.certPrivate)}</p>
      <div class="cert-foot">
        <div><span>${esc(t.certDate)}</span><b>${esc(range(c.t_start, c.t_end))}</b></div>
        <div class="cert-seal" aria-hidden="true"><b>ZK</b><span>${esc(t.certSeal)}</span></div>
        <div><span>${esc(t.certNo)}</span><b>#${String(c.id).padStart(4, "0")}</b></div>
      </div>
      <p class="cert-motto">${esc(t.certMotto)}</p>
    </div>
  </section>`;
}
const logo = (s) => `<svg viewBox="0 0 32 32" width="${s}" height="${s}"><rect width="32" height="32" rx="7" fill="currentColor"/><circle cx="6.1" cy="18.2" r="2.1" fill="#050810"/><path d="M6.1 18.2C8.3 14.1 10.6 14.1 12.2 16.6L15 21.4 25.9 9" stroke="#050810" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

/** A short window (time trial, early bird): "sáb 12 dic 20:05–20:33". */
const hhmm = (s) => new Date(s * 1000).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const window_ = (c) => `${day(c.t_start)} ${hhmm(c.t_start)}–${hhmm(c.t_end)}`;

function draw(c) {
  const [label, cls] = status(c);
  const pct = Math.min(100, (100 * c.proven_m) / c.goal_m);
  const w = whereTo(c);
  const time = settled(c) ? t.settled : left(c.t_end);
  let note;
  if (c.flags?.released) note = `<div class="note ok">${esc(t.noteReleased(money(c.amount)))}</div>`;
  else if (c.met) note = `<div class="note ok">${esc(t.noteMet(money(c.amount)))}</div>`;
  else if (c.flags?.resolved) note = `<div class="note">${esc(t.noteResolved(w.to))}</div>`;
  else if (c.flags?.disputed) note = `<div class="note">${esc(t.noteDisputed(w.to))}</div>`;
  else note = `<div class="note">${esc(t.noteRunning(km(c.goal_m), day(c.t_end), money(c.amount), w.to))}</div>`;
  const met = isMet(c);
  document.body.classList.toggle("is-met", met);
  $("main").innerHTML = `
    <section class="sh-hero">
      <div class="kicker">${esc(t.challenge)} #${c.id} · Proof of Run</div>
      <h1 class="sh-goal">${km(c.goal_m)}<small>km</small></h1>
      ${challengeTag(c, LANG) ? `<p class="sh-kind">${esc(challengeTag(c, LANG))}</p>` : ""}
      <p class="sh-by">${goalLabel(c, LANG) ? esc(window_(c)) : `${esc(t.by)} ${esc(day(c.t_end))}`} · <b>${money(c.amount)} USDC</b></p>
      <span class="tag ${cls} sh-tag">${esc(label)}</span>
    </section>
    <div class="sh-grid${met ? " has-cert" : ""}">
      <article class="ch is-${cls} sh-card">
        <div class="sh-prog"><span class="sh-proven">${km(c.proven_m)}</span><span class="hint">${esc(t.of)} ${km(c.goal_m)} ${esc(t.proven)}</span></div>
        <div class="lane" role="progressbar" aria-valuenow="${Math.round(pct)}" aria-valuemin="0" aria-valuemax="100"><i style="width:${pct}%"></i></div>
        <div class="lane-legend"><span>0</span><span>${Math.round(pct)}%</span><span>${km(c.goal_m)} km</span></div>
        <dl class="meta sh-meta">
          <div><dt>${esc(t.stake)}</dt><dd>${c.amount != null ? money(c.amount) : "?"} USDC</dd></div>
          <div><dt>${esc(t.runs)}</dt><dd>${c.runs}</dd></div>
          <div><dt>${esc(t.time)}</dt><dd>${esc(time)}</dd></div>
          <div><dt>${esc(t.ifMissed)}</dt><dd>${w.addr ? `<a href="${EXPERT}/account/${esc(w.addr)}" target="_blank" rel="noopener">${esc(w.label)}</a>` : esc(w.label)}</dd></div>        </dl>
        ${c.min_hr > 0 ? `<p class="hint sh-hrline">${esc(t.minHr)}: ${Number(c.min_hr)} ${esc(t.bpm)} · ${esc(t.minHrHint)}</p>` : ""}
        ${note}
        <div class="sh-runner"><span class="label">${esc(t.runner)}</span>${who(c.runner, { link: `/p/${c.runner}` })}</div>
        ${c.witness ? `<div class="sh-runner sh-witness"><span class="label">${esc(t.witness)}</span>${who(c.witness, { link: `${EXPERT}/account/${c.witness}`, external: true })}</div>` : ""}
        <div class="links">${/^C[A-Z2-7]{55}$/.test(c.escrow ?? "") ? `<a href="${EXPERT}/contract/${esc(c.escrow)}" target="_blank" rel="noopener">${esc(t.escrow)}</a>` : ""}<a href="${EXPERT}/contract/${esc(REGISTRY)}" target="_blank" rel="noopener">${esc(t.registry)}</a></div>
      </article>
      ${met ? certificate(c) : `<aside class="panel dark sh-how">
        <div class="kicker">${esc(t.howTitle)}</div>
        <ol class="sh-steps">${t.how.map((x) => `<li>${esc(x)}</li>`).join("")}</ol>
      </aside>`}
    </div>
    <section class="sh-spon sh-photos" id="photos" hidden></section>
    <section class="sh-spon sh-bets" id="bets" aria-live="polite"></section>
    <section class="sh-spon" id="spon" aria-live="polite"></section>
    ${actions()}`;
  wire();
  drawBets();
  drawSpon();
  drawPhotos();
  fillNames($("main"));
}

// ---------- photos the runner attached (GET /api/photos?challenge=…, server/media.js; added from the passport) ----------
let photos = null;
async function loadPhotos() {
  try { const r = await fetch(`/api/photos?challenge=${ID}`); if (r.ok) photos = (await r.json()).photos; } catch { /* no strip */ }
  drawPhotos();
}
function drawPhotos() {
  const box = $("photos");
  if (!box || !photos?.length) return;
  const when = (s) => new Date(s * 1000).toLocaleString(LOCALE, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).replace(/\./g, "");
  box.hidden = false;
  box.innerHTML = `<div class="kicker">${esc(t.phTitle)}</div><p class="hint">${esc(t.phWhat)}</p>
    <div class="sh-strip">${photos.map((p) => `<figure>
      <a href="${esc(p.url)}" target="_blank" rel="noopener"><img src="${esc(p.url)}" alt="" loading="lazy"></a>
      <figcaption>${p.takenAt == null ? `<span class="tag">${esc(t.phNoTime)}</span>` : `<span class="tag ${p.inWindow ? "ok" : "bad"}">${esc(p.inWindow ? t.phIn : t.phOut)}</span><span class="hint">${esc(when(p.takenAt))}${p.tzKnown ? "" : ` (${esc(t.phTz)})`}</span>`}
        ${p.hadGps ? `<span class="hint">${esc(t.phGps)}</span>` : ""}<span class="hint mono" title="${esc(t.phSha)}: ${esc(p.originalSha256)}">${esc(p.originalSha256.slice(0, 12))}…</span></figcaption>
    </figure>`).join("")}</div>`;
}

function actions(withCopy = true) {
  return `<section class="sh-cta">
    <div class="sh-cta-copy"><h2>${esc(t.ctaTitle)}</h2><p class="hint">${esc(t.ctaText)}</p></div>
    <div class="sh-cta-btns">
      <a class="btn primary big" href="/">${esc(t.cta)}</a>
      ${withCopy ? `<button class="btn dark" id="shareBtn" type="button">${esc(t.share)}</button>` : ""}
      ${withCopy ? `<button class="btn ghost" id="copyBtn" type="button">${esc(t.copy)}</button>` : ""}
      ${document.body.classList.contains("is-met") ? `<button class="btn ghost" id="printBtn" type="button">${esc(t.print)}</button>` : ""}
    </div>
  </section>`;
}

function message(title, text) {
  $("main").innerHTML = `<section class="sh-hero"><div class="kicker">${esc(t.challenge)} #${esc(ID || "?")}</div><h2>${esc(title)}</h2><p class="hint">${esc(text)}</p></section>${actions(false)}`;
  wire();
}

async function copyText(s) {
  try { await navigator.clipboard.writeText(s); return; } catch { /* fall back below */ }
  const ta = document.createElement("textarea");
  ta.value = s; ta.setAttribute("readonly", ""); ta.style.cssText = "position:fixed;top:-1000px;opacity:0";
  document.body.append(ta); ta.select();
  const ok = document.execCommand("copy");
  ta.remove();
  if (!ok) throw new Error(s);
}

/** The share sheet (web/src/social.js): networks, copy, and an Instagram story card of this challenge. */
async function openShare() {
  const c = last;
  const name = c ? await nameOf(c.runner) : null;
  const tag = c ? challengeTag(c, LANG) : "";
  shareSheet({
    url: shareUrl(), title: document.title, lang: LANG,
    text: c ? t.shareText(km(c.goal_m), money(c.amount), name) : "",
    story: c ? {
      kicker: `${t.challenge} #${c.id}${tag ? ` · ${tag}` : ""}`,
      whoLabel: t.runner.toUpperCase(), who: name ?? short(c.runner),
      big: km(c.proven_m), unit: "KM", line: t.storyLine(km(c.goal_m), c.runs, money(c.amount)),
      progress: Math.min(1, c.proven_m / c.goal_m), status: status(c)[0], url: shareUrl(), foot: t.certVerified,
    } : null,
  });
}

function wire() {
  const cb = $("copyBtn");
  cb?.addEventListener("click", async () => {
    try { await copyText(shareUrl()); cb.textContent = t.copied; cb.classList.add("done"); }
    catch (e) { cb.textContent = t.copyFail + e.message; }
    setTimeout(() => { cb.textContent = t.copy; cb.classList.remove("done"); }, 2200);
  });
  $("shareBtn")?.addEventListener("click", openShare);
  $("printBtn")?.addEventListener("click", () => window.print());
}

// ---------- sponsors per km ----------
// A sponsor pledges <rate> USDC per km proven, up to <cap>, into a Trustless Work escrow (two wallet signatures:
// deploy, then fund). When the challenge closes (met, or past its deadline), the judge pays km proven × rate (capped)
// to the beneficiary the sponsor chose (a cause, the runner, or any account) and returns the rest (server/sponsors.mjs).
const NETWORK = "Test SDF Network ; September 2015";
const HORIZON = "https://horizon-testnet.stellar.org";
// ben: "cause:<address>" | "runner" | "custom"; custom = { q, address, name, err }
const spon = { info: null, rate: 1, cap: 20, rateTxt: "", capTxt: "", ben: null, custom: { q: "", address: null, name: null, err: "" }, note: "", busy: false, msg: "", err: "", ok: "", me: null, usdc: null };
const open = (c) => c && !c.met && !c.flags?.released && !c.flags?.resolved && !c.flags?.disputed && now() <= c.t_end;
const earned = (proven_m, rate, cap) => Math.min(cap, Math.floor((proven_m / 1000) * rate * 100 + 1e-9) / 100);

async function api(path, body) {
  const r = await fetch(path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
  return j;
}
async function loadSpon() {
  try { spon.info = await api(`/api/sponsors?challenge=${ID}`); } catch { /* the panel waits for the next refresh */ }
  drawSpon();
}

const causeName = (name) => (LANG === "es" && name === "Test cause (testnet)" ? "Causa de prueba (testnet)" : name);
function causeLabel(info) {
  const name = info?.cause?.name;
  return name ? causeName(name) : short(info?.cause?.address);
}
const causesOf = (info) => info?.causes?.length ? info.causes : CAUSES;
/** The chosen beneficiary: { kind, address, label } (address null while a custom one is not found yet). */
function beneficiary(info = spon.info, c = last) {
  const ben = spon.ben ?? (info?.cause?.address ? `cause:${info.cause.address}` : null);
  if (ben === "runner") return { kind: "runner", address: c?.runner ?? null, label: t.toRunner };
  if (ben === "custom") return { kind: "custom", address: spon.custom.address, label: spon.custom.name ?? (spon.custom.address ? short(spon.custom.address) : t.toCustom) };
  const addr = ben?.slice(6) ?? null, found = causesOf(info).find((x) => x.address === addr);
  return { kind: "cause", address: addr, label: found ? `«${causeName(found.name)}»` : short(addr) };
}
/** Who a stored pledge pays: a cause's name, "the runner", or the account (named once fillNames runs). */
function benOf(s, c) {
  if (s.beneficiary?.kind === "runner" || s.cause === c?.runner) return esc(t.toRunner);
  if (s.causeName) return esc(causeName(s.causeName));
  return s.beneficiary?.label ? esc(s.beneficiary.label) : who(s.cause);
}

function sponItem(s, c) {
  const mine = spon.me && s.sponsor === spon.me;
  const st = s.settlement
    ? `<span class="tag ok">${esc(t.sponPaid(money(s.settlement.payout)))}</span><span class="hint">${esc(t.sponBack(money(s.settlement.back)))} · <a href="${EXPERT}/tx/${esc(s.settlement.resolveTx)}" target="_blank" rel="noopener">${esc(t.sponTx)}</a></span>`
    : `<span class="hint">${esc(t.sponNow(money(earned(c?.proven_m ?? 0, s.ratePerKm, s.cap))))}</span>`;
  return `<li class="spon-item">
    <div class="spon-who">${who(s.sponsor, { link: `/p/${s.sponsor}` })}${mine ? ` <span class="hint">(${esc(t.you)})</span>` : ""}<b>${esc(t.sponPledge(money(s.ratePerKm), money(s.cap)))}</b></div>
    <p class="hint spon-for">${esc(t.sponFor(""))}${benOf(s, c)}</p>
    ${s.note ? `<p class="spon-note">“${esc(s.note)}”</p>` : ""}
    <div class="spon-st">${st}<a class="hint" href="${EXPERT}/contract/${esc(s.contractId)}" target="_blank" rel="noopener">${esc(t.escrow)}</a></div>
  </li>`;
}

/** The explainer: a 3-step diagram, the rules, and why sponsor. */
function sponExplainer(c) {
  const b = beneficiary();
  const to = b.label;
  return `<div class="spon-explain">
    <h3>${esc(t.sponHowTitle)}</h3>
    <ol class="spon-flow">
      <li><span class="spon-dot">1</span><b>${esc(t.sponStepYou)}</b><span>${esc(t.sponStep1(money(spon.cap)))}</span></li>
      <li class="spon-arrow" aria-hidden="true">→</li>
      <li><span class="spon-dot">2</span><b>${esc(t.sponStepRun)}</b><span>${esc(t.sponStep2)}</span></li>
      <li class="spon-arrow" aria-hidden="true">→</li>
      <li><span class="spon-dot">3</span><b>${esc(t.sponStepTo)}</b><span>${esc(t.sponStep3(money(spon.rate), to))}</span></li>
    </ol>
    <ul class="spon-rules">${t.sponRules.map((r) => `<li>${esc(r)}</li>`).join("")}</ul>
    <h3>${esc(t.sponWhyTitle)}</h3>
    <div class="spon-why">${t.sponWhy.map(([h, p]) => `<div><b>${esc(h)}</b><p class="hint">${esc(p)}</p></div>`).join("")}</div>
  </div>`;
}

function benPicker(info, c) {
  const cur = spon.ben ?? (info?.cause?.address ? `cause:${info.cause.address}` : null);
  const opt = (val, name, about, extra = "") => `<label class="ben-opt${cur === val ? " on" : ""}"><input type="radio" name="ben" value="${esc(val)}"${cur === val ? " checked" : ""}><span><b>${esc(name)}</b>${extra}<small>${esc(about ?? "")}</small></span></label>`;
  const causes = causesOf(info).map((x) => opt(`cause:${x.address}`, causeName(x.name), x.about?.[LANG] ?? x.about?.en ?? "",
    `${x.demo ? ` <em class="ben-demo">${esc(t.benDemo)}</em>` : ""} <a class="hint mono" href="${EXPERT}/account/${esc(x.address)}" target="_blank" rel="noopener">${esc(short(x.address))} ↗</a>`)).join("");
  const runner = c?.runner ? opt("runner", t.benRunner, t.benRunnerAbout, ` ${who(c.runner)}`) : "";
  const custom = opt("custom", t.benCustom, t.benCustomAbout);
  const cu = spon.custom;
  const box = cur === "custom" ? `<div class="ben-custom">
      <input id="benQ" placeholder="vicente*agentpey.com" value="${esc(cu.q)}" autocomplete="off" spellcheck="false">
      <button class="btn dark sm" id="benFind" type="button">${esc(t.benFind)}</button>
      ${cu.address ? `<p class="hint ok">${esc(t.benFound(cu.name ? `${cu.name} · ${short(cu.address)}` : cu.address))}</p>` : ""}
      ${cu.err ? `<p class="hint bad">${esc(t.benNotFound + cu.err)}</p>` : ""}
    </div>` : "";
  return `<div class="ben-list" id="benList">${causes}${runner}${custom}</div>${box}`;
}

function drawSpon() {
  const box = $("spon");
  if (!box) return;
  const c = last, info = spon.info, list = info?.sponsors ?? [];
  const rates = info?.rates ?? [0.5, 1, 2], caps = info?.caps ?? [10, 20, 50];
  const ben = beneficiary(info, c);
  const goalKm = (c?.goal_m ?? 10_000) / 1000;
  const capKm = spon.rate > 0 ? spon.cap / spon.rate : 0; // where the cap is reached
  const bigKm = Math.max(Math.ceil(capKm * 3), Math.ceil(goalKm * 3)); // an example far past the cap
  const form = open(c) ? `<div class="spon-form">
      <div class="field"><div class="field-l">${esc(t.sponRate)}</div>
        <div class="chips" id="sponRate">${rates.map((r) => `<button type="button" data-rate="${r}" class="${r === spon.rate && !spon.rateTxt ? "on" : ""}">${money(r)}</button>`).join("")}
          <input class="chip-in" id="sponRateIn" inputmode="decimal" placeholder="${esc(t.sponOther)}" value="${esc(spon.rateTxt)}" aria-label="${esc(t.sponRate)}"></div></div>
      <div class="field"><div class="field-l">${esc(t.sponCap)}</div>
        <div class="chips" id="sponCap">${caps.map((x) => `<button type="button" data-cap="${x}" class="${x === spon.cap && !spon.capTxt ? "on" : ""}">${x}</button>`).join("")}
          <input class="chip-in" id="sponCapIn" inputmode="numeric" placeholder="${esc(t.sponOther)}" value="${esc(spon.capTxt)}" aria-label="${esc(t.sponCap)}"></div></div>
      <p class="spon-cap-is">${esc(t.sponCapIs(money(spon.rate), money(spon.cap), km(bigKm * 1000, 0)))}</p>
      <div class="field"><div class="field-l">${esc(t.sponCause)}</div>${benPicker(info, c)}</div>
      <p class="spon-live" id="sponLive">${esc(t.sponIf(km(goalKm * 1000), money(earned(goalKm * 1000, spon.rate, spon.cap)), ben.label))}</p>
      <p class="hint">${esc(t.sponCapFull(money(spon.cap), km(capKm * 1000)))}</p>
      <label class="field"><span class="field-l">${esc(t.sponNote)}</span><input id="sponNote" maxlength="80" placeholder="${esc(t.sponNotePh)}" value="${esc(spon.note)}"></label>
      <div class="spon-btns">
        <button class="btn primary" id="sponBtn" type="button" ${spon.busy ? "disabled" : ""}>${spon.busy ? `<span class="spin"></span> ${esc(spon.msg)}` : esc(t.sponBtn)}</button>
        <button class="btn link" id="faucetBtn" type="button" ${spon.busy ? "disabled" : ""}>${esc(t.sponFaucet)}</button>
      </div>
      <p class="hint">${esc(t.sponTwo)}</p>
      ${spon.err ? `<div class="errbox">${esc(spon.err)}</div>` : ""}
      ${spon.ok ? `<div class="note ok">${esc(spon.ok)}</div>` : ""}
    </div>` : "";
  box.innerHTML = `
    <div class="spon-head">
      <div><div class="kicker">${esc(t.sponKicker)}</div><h2>${esc(t.sponTitle)}</h2></div>
      ${open(c) ? `<p class="hint">${esc(t.sponLead)}</p>` : ""}
    </div>
    ${open(c) ? sponExplainer(c) : ""}
    <div class="spon-grid${open(c) ? "" : " closed"}">
      ${form}
      <div class="spon-list">
        <div class="field-l">${esc(t.sponList)}</div>
        ${list.length ? `<p class="spon-total">${esc(info.paid > 0 ? t.sponTotalPaid(list.length, money(info.paid)) : t.sponTotal(list.length, money(info.max)))}</p><ul>${list.map((s) => sponItem(s, c)).join("")}</ul>` : `<p class="hint">${esc(t.sponNone)}</p>`}
        ${open(c) ? "" : `<p class="hint">${esc(t.sponClosed)}</p>`}
      </div>
    </div>`;
  $("sponRate")?.addEventListener("click", (e) => { const b = e.target.closest("[data-rate]"); if (b) { spon.rate = Number(b.dataset.rate); spon.rateTxt = ""; drawSpon(); } });
  $("sponCap")?.addEventListener("click", (e) => { const b = e.target.closest("[data-cap]"); if (b) { spon.cap = Number(b.dataset.cap); spon.capTxt = ""; drawSpon(); } });
  // custom amounts: redraw on change (not on every key, so typing is not interrupted)
  $("sponRateIn")?.addEventListener("change", (e) => {
    spon.rateTxt = e.target.value.trim();
    const v = Number(spon.rateTxt.replace(",", "."));
    if (spon.rateTxt && v >= 0.01 && v <= 100) { spon.rate = Math.round(v * 100) / 100; spon.err = ""; } else if (spon.rateTxt) spon.err = t.sponBadRate;
    drawSpon();
  });
  $("sponCapIn")?.addEventListener("change", (e) => {
    spon.capTxt = e.target.value.trim();
    const v = Number(spon.capTxt.replace(",", "."));
    if (spon.capTxt && Number.isInteger(v) && v >= 1 && v <= 1000) { spon.cap = v; spon.err = ""; } else if (spon.capTxt) spon.err = t.sponBadCap;
    drawSpon();
  });
  $("benList")?.addEventListener("change", (e) => { if (e.target.name === "ben") { spon.ben = e.target.value; drawSpon(); } });
  $("benQ")?.addEventListener("input", (e) => { spon.custom.q = e.target.value; });
  $("benQ")?.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); findCustom(); } });
  $("benFind")?.addEventListener("click", findCustom);
  $("sponNote")?.addEventListener("input", (e) => { spon.note = e.target.value; });
  $("sponBtn")?.addEventListener("click", sponsor);
  $("faucetBtn")?.addEventListener("click", faucet);
  fillNames(box);
}

/** "vicente", "vicente*agentpey.com" or G… → an address (server/names.mjs resolves names and SEP-2 federation). */
async function findCustom() {
  const q = (spon.custom.q ?? "").trim();
  spon.custom = { q, address: null, name: null, err: "" };
  if (!q) return drawSpon();
  try {
    const r = await resolveName(q);
    spon.custom.address = r.address;
    spon.custom.name = r.name && r.name !== r.address ? r.name : null;
  } catch (e) { spon.custom.err = e.message; }
  drawSpon();
}

const step2 = (msg) => { spon.msg = msg; drawSpon(); };
/** Varial or a passkey (web/src/wallet.js, its SDKs load on demand); a new passkey account comes with test USDC. */
async function wallet(onStep = step2) {
  spon.me = await W.connect(undefined, { usdc: spon.info?.usdc ?? bets.info?.usdc, onStep });
}
const sign = (_v, xdr) => W.sign(xdr);
async function usdcOf(address, issuer) {
  const r = await fetch(`${HORIZON}/accounts/${address}`);
  if (!r.ok) return 0;
  const b = (await r.json()).balances?.find((x) => x.asset_code === "USDC" && x.asset_issuer === issuer);
  return b ? Number(b.balance) : 0;
}

async function sponsor() {
  if (spon.busy) return;
  spon.busy = true; spon.err = ""; spon.ok = "";
  try {
    step2(t.sponConnect);
    const ben = beneficiary();
    if (ben.kind !== "runner" && !ben.address) throw new Error(t.sponNeedBen);
    if (!(spon.rate >= 0.01 && spon.rate <= 100)) throw new Error(t.sponBadRate);
    if (!(Number.isInteger(spon.cap) && spon.cap >= 1 && spon.cap <= 1000)) throw new Error(t.sponBadCap);
    const v = await wallet();
    const have = await usdcOf(spon.me, spon.info?.usdc?.issuer);
    if (have < spon.cap) throw new Error(t.sponLow(money(have), spon.cap));
    step2(t.sponSign1);
    const dep = await api("/api/sponsors", { challengeId: ID, sponsor: spon.me, ratePerKm: spon.rate, cap: spon.cap, note: spon.note, beneficiary: ben.kind === "runner" ? { kind: "runner" } : { kind: ben.kind, address: ben.address } });
    const { contractId } = await api("/api/tw/send", { signedXdr: await sign(v, dep.unsignedTransaction) });
    step2(t.sponSign2);
    const f = await api("/api/sponsors/fund", { contractId, sponsor: spon.me });
    await api("/api/tw/send", { signedXdr: await sign(v, f.unsignedTransaction) });
    step2(t.sponSaving);
    await api("/api/sponsors/confirm", { contractId, note: spon.note, label: ben.kind === "custom" ? spon.custom.name ?? "" : "" });
    spon.ok = t.sponDone(spon.cap); spon.note = "";
    spon.info = await api(`/api/sponsors?challenge=${ID}`).catch(() => spon.info);
  } catch (e) { spon.err = t.sponFailed + e.message; }
  spon.busy = false;
  drawSpon();
}

/** Testnet only: friendbot XLM if needed, a USDC trustline, and 50 XLM swapped to USDC on the testnet DEX (as in the app). */
async function faucet() {
  if (spon.busy) return;
  spon.busy = true; spon.err = ""; spon.ok = "";
  try {
    step2(t.sponConnect);
    const v = await wallet();
    step2(t.fauWorking);
    const { Asset, Horizon, Operation, TransactionBuilder } = await import("@stellar/stellar-sdk");
    const horizon = new Horizon.Server(HORIZON);
    let acc = await horizon.loadAccount(spon.me).catch(() => null);
    if (!acc) { await fetch(`https://friendbot.stellar.org/?addr=${spon.me}`); acc = await horizon.loadAccount(spon.me); }
    const issuer = spon.info?.usdc?.issuer, asset = new Asset("USDC", issuer);
    const b = new TransactionBuilder(acc, { fee: "1000", networkPassphrase: NETWORK });
    if (!acc.balances.some((x) => x.asset_code === "USDC" && x.asset_issuer === issuer)) b.addOperation(Operation.changeTrust({ asset }));
    b.addOperation(Operation.pathPaymentStrictSend({ sendAsset: Asset.native(), sendAmount: "50", destination: spon.me, destAsset: asset, destMin: "0.0000001", path: [] }));
    const signed = await sign(v, b.setTimeout(120).build().toXDR());
    await horizon.submitTransaction(TransactionBuilder.fromXDR(signed, NETWORK));
    spon.ok = t.fauDone(money(await usdcOf(spon.me, issuer)));
  } catch (e) { spon.err = t.fauFail + e.message; }
  spon.busy = false;
  drawSpon();
}

// ---------- back a runner: "¿Cumplirá?" ----------
// Anyone puts USDC on YES (the runner meets the goal) or NO, in their own Trustless Work escrow (two Varial
// signatures). When the challenge ends, winners get their bet back plus a pro-rata share of the losing side; with
// nobody on the winning side, every bet goes back (server/backers.mjs). Testnet money, a game between friends.
const bets = { info: null, mine: [], side: "yes", amount: 5, busy: false, msg: "", err: "", ok: "" };
const BETTOR_KEY = "rop-bettor"; // the last account that bet from this browser, to show "Tu apuesta" on a later visit
const remember = (a) => { try { localStorage.setItem(BETTOR_KEY, a); } catch { /* private mode */ } };
const remembered = () => { try { return localStorage.getItem(BETTOR_KEY); } catch { return null; } };
/** This visitor's bets on this challenge, as the server computes them (GET /api/bets?bettor=…): pools, estimates, payout. */
async function loadMine() {
  const me = spon.me ?? remembered();
  if (!me) return;
  try { bets.mine = (await api(`/api/bets?bettor=${me}`)).bets.filter((b) => b.challengeId === ID); } catch { /* keep the last */ }
  drawBets();
}
function myBetBox() {
  if (!bets.mine.length) return "";
  const me = bets.mine[0].bettor;
  const rows = bets.mine.map((b) => {
    let line;
    if (b.final != null) line = b.final > 0 ? t.myBetFinal(money(b.final)) : t.myBetLost;
    else if (b.now && b.now.payout > 0 && b.now.payout <= b.amount + 0.005) line = t.myBetBack(money(b.amount), sideWord(b.side));
    else if (b.now) line = b.now.payout > 0 ? t.myBetLine(money(b.amount), sideWord(b.side), money(b.now.payout)) : t.myBetLose(money(b.amount), sideWord(b.side));
    else line = t.myBetLine(money(b.amount), sideWord(b.side), money(b.side === "yes" ? b.ifYes : b.ifNo));
    return `<li class="side-${b.side}"><b>${esc(line)}</b>
      ${b.final == null ? `<span class="hint">${esc(t.myBetIf(money(b.ifYes), money(b.ifNo)))}</span>` : ""}
      <a class="hint" href="${EXPERT}/contract/${esc(b.contractId)}" target="_blank" rel="noopener">${esc(t.myBetEscrow)}</a></li>`;
  }).join("");
  return `<div class="my-bet" id="myBet">
    <div class="field-l">${esc(t.myBet)}</div>
    <ul>${rows}</ul>
    <p class="hint">${esc(t.myBetWhere)}</p>
    <a class="btn dark sm" href="/p/${esc(me)}#apuestas">${esc(t.myBetAll)}</a>
  </div>`;
}
const x1 = (n) => Number(n).toLocaleString(LOCALE, { maximumFractionDigits: 1 });
const sideWord = (s) => (s === "yes" ? t.yes : t.no);
/** What `amount` on `side` would come back as if that side wins (stake included, before Trustless Work's 0.3%). */
function betPreview(info, side, amount) {
  const mine = side === "yes" ? info?.yes ?? 0 : info?.no ?? 0, other = side === "yes" ? info?.no ?? 0 : info?.yes ?? 0;
  return amount + (amount * other) / (mine + amount);
}
const whenFull = (s) => `${day(s)} ${hhmm(s)}`;

async function loadBets() {
  try { bets.info = await api(`/api/bets?challenge=${ID}`); } catch { /* the panel waits for the next refresh */ }
  drawBets();
  if (bets.info?.bets?.some((b) => b.bettor === (spon.me ?? remembered()))) loadMine();
}

/** What one bettor got back across the settlement: their won bets plus their shares of the lost ones. */
function gotBy(list, address) {
  let n = 0;
  for (const b of list) for (const d of b.settlement?.to ?? []) if (d.address === address) n += d.amount;
  return n;
}

function betItem(b, list) {
  const mine = spon.me && b.bettor === spon.me;
  const s = b.settlement;
  const st = s
    ? `<span class="tag ${s.kind === "lost" ? "bad" : "ok"}">${esc(t[`k_${s.kind}`])}</span>${s.kind === "won" ? `<span class="hint">${esc(t.betGot(money(gotBy(list, b.bettor))))}</span>` : ""}${/^[0-9a-f]{64}$/.test(s.tx) ? `<a class="hint" href="${EXPERT}/tx/${esc(s.tx)}" target="_blank" rel="noopener">Tx ↗</a>` : ""}`
    : "";
  return `<li class="bet-item side-${b.side}">
    <span class="bet-side">${esc(sideWord(b.side))}</span>
    ${who(b.bettor, { link: `/p/${b.bettor}` })}${mine ? ` <span class="hint">(${esc(t.you)})</span>` : ""}
    <b>${money(b.amount)} USDC</b>
    <span class="bet-st">${st}<a class="hint" href="${EXPERT}/contract/${esc(b.contractId)}" target="_blank" rel="noopener">${esc(t.escrow)}</a></span>
  </li>`;
}

function drawBets() {
  const box = $("bets");
  if (!box) return;
  const info = bets.info;
  if (!info || (!info.tracked && !info.count)) { box.innerHTML = ""; return; }
  const list = info.bets ?? [], m = info.market, total = info.yes + info.no;
  const yPct = total ? (100 * info.yes) / total : 50;
  const isRunner = spon.me && spon.me === info.runner;
  const selfNo = isRunner && bets.side === "no";
  const result = m
    ? `<p class="bet-result ${m.refunded ? "" : `win-${m.winner}`}">${esc(m.refunded ? t.betRefund(sideWord(m.winner)) : m.paid ? t.betWon(sideWord(m.winner), x1(m.paid)) : t.betWon(sideWord(m.winner), "—"))}</p>${m.done ? "" : `<p class="hint">${esc(t.betSettling)}</p>`}`
    : "";
  const pays = (s) => (m ? "" : info.pays?.[s] ? ` · ${t.betPays(x1(info.pays[s]))}` : ` · ${t.betEmpty}`);
  const form = info.open ? `<div class="spon-form bet-form">
      <div class="field"><div class="field-l">${esc(t.betSide)}</div>
        <div class="bet-sides" id="betSide">
          <button type="button" data-side="yes" class="yes${bets.side === "yes" ? " on" : ""}">${esc(t.betYes)}</button>
          <button type="button" data-side="no" class="no${bets.side === "no" ? " on" : ""}">${esc(t.betNo)}</button>
        </div></div>
      <div class="field"><div class="field-l">${esc(t.betAmount)}</div>
        <div class="chips" id="betAmt">${(info.amounts ?? [1, 5, 10]).map((a) => `<button type="button" data-amt="${a}" class="${a === bets.amount ? "on" : ""}">${a} USDC</button>`).join("")}</div></div>
      <p class="spon-live bet-live side-${bets.side}">${esc(t.betPreview(bets.side, money(bets.amount), x1(betPreview(info, bets.side, bets.amount))))}</p>
      ${selfNo ? `<div class="errbox">${esc(t.betSelf)}</div>` : ""}
      <div class="spon-btns">
        <button class="btn primary" id="betBtn" type="button" ${bets.busy || selfNo ? "disabled" : ""}>${bets.busy ? `<span class="spin"></span> ${esc(bets.msg)}` : esc(t.betBtn)}</button>
        <button class="btn link" id="betFaucet" type="button" ${bets.busy ? "disabled" : ""}>${esc(t.sponFaucet)}</button>
      </div>
      <p class="hint">${esc(t.betTwo)}</p>
      ${bets.err && !selfNo ? `<div class="errbox">${esc(bets.err)}</div>` : ""}
      ${bets.ok ? `<div class="note ok">${esc(bets.ok)}</div>` : ""}
    </div>` : "";
  box.innerHTML = `
    <div class="spon-head">
      <div><div class="kicker">${esc(t.betKicker)}</div><h2>${esc(t.betTitle)}</h2></div>
      <p class="hint">${info.open ? esc(t.betLead) + " " : ""}<b class="bet-toy">${esc(t.betToy)}</b></p>
    </div>
    <div class="bet-pool">
      <div class="bet-bar" role="img" aria-label="${esc(`${t.yes} ${money(info.yes)} USDC · ${t.no} ${money(info.no)} USDC`)}">
        <i class="yes" style="width:${yPct}%"></i><i class="no" style="width:${100 - yPct}%"></i>
      </div>
      <div class="bet-legend">
        <span class="yes"><b>${esc(t.yes)} ${money(info.yes)} USDC</b>${esc(pays("yes"))}</span>
        <span class="no"><b>${esc(t.no)} ${money(info.no)} USDC</b>${esc(pays("no"))}</span>
      </div>
      ${result}
      ${myBetBox()}
      ${info.open && info.closesAt ? `<p class="hint">${esc(t.betCloses(whenFull(info.closesAt)))}</p>` : !m ? `<p class="hint">${esc(t.betClosed)}</p>` : ""}
    </div>
    <div class="spon-grid${info.open ? "" : " closed"}">
      ${form}
      <div class="spon-list">
        <div class="field-l">${esc(t.betList)}</div>
        ${list.length ? `<p class="spon-total">${esc(t.betTotal(list.length, money(info.yes), money(info.no)))}</p><ul class="bet-list">${list.map((b) => betItem(b, list)).join("")}</ul>` : `<p class="hint">${esc(t.betNone)}</p>`}
      </div>
    </div>`;
  $("betSide")?.addEventListener("click", (e) => { const b = e.target.closest("[data-side]"); if (b) { bets.side = b.dataset.side; bets.err = ""; drawBets(); } });
  $("betAmt")?.addEventListener("click", (e) => { const b = e.target.closest("[data-amt]"); if (b) { bets.amount = Number(b.dataset.amt); drawBets(); } });
  $("betBtn")?.addEventListener("click", placeBet);
  $("betFaucet")?.addEventListener("click", async () => { await faucet(); bets.ok = spon.ok; bets.err = spon.err; spon.ok = spon.err = ""; drawSpon(); drawBets(); });
  fillNames(box);
}

const betStep = (msg) => { bets.msg = msg; drawBets(); };
async function placeBet() {
  if (bets.busy) return;
  bets.busy = true; bets.err = ""; bets.ok = "";
  const side = bets.side, amount = bets.amount;
  try {
    betStep(t.sponConnect);
    const v = await wallet(betStep);
    if (side === "no" && spon.me === bets.info?.runner) throw new Error(t.betSelf);
    const have = await usdcOf(spon.me, bets.info?.usdc?.issuer);
    if (have < amount) throw new Error(t.betLow(money(have), amount));
    betStep(t.betSign1);
    const dep = await api("/api/bets", { challengeId: ID, bettor: spon.me, side, amount });
    const { contractId } = await api("/api/tw/send", { signedXdr: await sign(v, dep.unsignedTransaction) });
    betStep(t.betSign2);
    const f = await api("/api/bets/fund", { contractId, bettor: spon.me });
    await api("/api/tw/send", { signedXdr: await sign(v, f.unsignedTransaction) });
    betStep(t.betSaving);
    await api("/api/bets/confirm", { contractId });
    bets.ok = t.betDone(sideWord(side), money(amount));
    remember(spon.me);
    bets.info = await api(`/api/bets?challenge=${ID}`).catch(() => bets.info);
    await loadMine();
    setTimeout(() => $("myBet")?.scrollIntoView({ behavior: "smooth", block: "center" }), 50);
  } catch (e) { bets.err = t.betFailed + e.message; }
  bets.busy = false;
  drawBets();
}

// ---------- language ----------
document.documentElement.lang = LANG;
for (const el of document.querySelectorAll("[data-t]")) el.textContent = t[el.dataset.t];
const lb = $("langBtn");
if (lb) { const u = new URLSearchParams(location.search); u.set("lang", t.otherLang); lb.href = `?${u}`; lb.textContent = t.other; lb.setAttribute("aria-label", t.otherLang === "en" ? "English" : "Español"); }

// ---------- load ----------
let last = boot.challenge ?? null;
// a passkey wallet: "Sponsor with Varial" → "… your passkey"
W.preferred().then((k) => { W.relabelAll(t, k); if (last && spon.info && !spon.busy) drawSpon(); if (bets.info && !bets.busy) drawBets(); });
// the wallet this browser is already signed in with (no prompt): "(tú)" in the lists and "Tu apuesta"
W.restore().then((a) => { if (a && !spon.me) { spon.me = a; loadMine(); if (spon.info && !spon.busy) drawSpon(); } }).catch(() => {});
async function load() {
  const r = await fetch(`/api/challenge?id=${ID}`);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error ?? `HTTP ${r.status}`), { notFound: /not found/i.test(j.error ?? "") });
  return j;
}
async function refresh() {
  try { last = await load(); draw(last); loadSpon(); loadBets(); }
  catch (e) { if (!last) e.notFound ? message(t.notFound, t.notFoundText(ID)) : message(t.error.replace(/: $/, ""), e.message); }
}
if (!Number.isInteger(ID) || ID <= 0) message(t.notFound, t.notFoundText("?"));
else {
  if (last) { draw(last); loadSpon(); loadBets(); } else await refresh();
  loadPhotos();
  // keep a live challenge fresh while the page is open
  setInterval(() => { if (document.visibilityState === "visible" && last && !settled(last)) refresh(); }, 60_000);
  // bets settle on their own schedule (the judge loop): keep the panel fresh until the market is done
  setInterval(() => { if (document.visibilityState === "visible" && bets.info?.tracked && !bets.info.market?.done && !bets.busy) loadBets(); }, 30_000);
}
