// "Agregar a mi wallet": a challenge or an event as a ticket in the runner's own wallet (Varial, LOBSTR…). Testnet only.
//
// Each challenge or event gets its own classic Stellar asset: "RUN<id>" for a challenge (RUN11), "EVT<id>" for an
// event (EVT3), always ≤ 12 characters. The issuer is one key derived from the judge's secret (like sponsors.mjs
// derives its approver: nothing new to store; friendbot funds it on first use) with home_domain set to this server's
// host, and /.well-known/stellar.toml lists every ticket under [[CURRENCIES]] with a name, a description and the app's
// icon, so a wallet that reads SEP-1 shows "Proof of Run · 70 km · 14–20 dic" instead of a bare code.
//
// Flow, one signature: POST /api/tickets/prepare builds a transaction with the runner as source and two operations:
// changeTrust(asset, limit 1) by the runner, and a payment of 1 unit from the issuer. The runner signs it in their
// wallet (Varial or the passkey); POST /api/tickets/claim checks it is exactly the transaction prepared (same hash),
// adds the issuer's signature and submits it. The trustline keeps 0.5 XLM of the runner's balance in reserve
// (Stellar's base reserve per trustline) until the runner removes it. Who may hold a ticket: the runner of the challenge;
// the organizer or an attendee of the event. Tickets live in DATA_DIR/tickets.json (for the stellar.toml entries).
//
// server.mjs: const tix = ticketRoutes({ ... }); Object.assign(api, tix.api); names.mjs appends tix.toml().
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Asset, Keypair, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { HORIZON } from "../escrow/tw.mjs";
import { judgeKey } from "../escrow/judge.mjs";
import { eventById } from "./events.mjs";

const NETWORK = Networks.TESTNET;
const PREPARED_TTL = 10 * 60_000; // ms a prepared transaction stays claimable (its time bounds are 5 minutes)

let issuerKp;
/** The tickets' issuer: a key derived from the judge's secret. */
export const issuerKey = () =>
  (issuerKp ??= Keypair.fromRawEd25519Seed(createHash("sha256").update("run-or-pay/ticket-issuer/").update(judgeKey().rawSecretKey()).digest()));

/** "RUN11" for challenge 11, "EVT3" for event 3. */
export function ticketCode(kind, id) {
  const code = `${kind === "e" ? "EVT" : "RUN"}${id}`;
  if (!/^[A-Z]{3}\d{1,9}$/.test(code)) throw new Error("bad ticket id");
  return code;
}

const kmText = (m) => (m / 1000).toLocaleString("es-CL", { maximumFractionDigits: 1 });
const dayEs = (s, tz) => new Date(s * 1000).toLocaleDateString("es-CL", { day: "numeric", month: "short", ...(tz ? { timeZone: tz } : { timeZone: "America/Santiago" }) }).replace(/\./g, "");
/** "14–20 dic" or "14 dic" (same day), Spanish (the links travel in Chilean chats). */
export function spanEs(a, z, tz) {
  const A = dayEs(a, tz), Z = dayEs(z, tz);
  if (A === Z) return A;
  const [da, ma] = A.split(" "), [dz, mz] = Z.split(" ");
  return ma === mz ? `${da}–${dz} ${mz}` : `${A}–${Z}`;
}
/** What the wallet shows: name and description. Pure. */
export function ticketText(kind, x) {
  if (kind === "e") {
    return { name: `Proof of Run · ${x.name} · ${dayEs(x.starts, x.tz)}`.slice(0, 80), desc: `Evento ${x.kind === "race" ? "carrera" : "salida social"} de ${kmText(x.distance_m)} km${x.place ? ` en ${x.place}` : ""}. Ticket de recordatorio (testnet): no vale plata.`.slice(0, 200) };
  }
  return { name: `Proof of Run · ${kmText(x.goal_m)} km · ${spanEs(x.t_start, x.t_end)}`, desc: `Desafío #${x.id}: ${kmText(x.goal_m)} km. Ticket de recordatorio (testnet): no vale plata.` };
}
const tomlStr = (s) => `"${String(s).replace(/[\\"]/g, "\\$&").replace(/[\u0000-\u001f]/g, " ")}"`;

export function ticketRoutes({ dataDir, need, isG, db, view, publicUrl, homeDomain }) {
  const FILE = join(dataDir, "tickets.json");
  const store = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : { tickets: {} };
  const save = () => writeFileSync(FILE, JSON.stringify(store, null, 1));
  const prepared = new Map(); // tx hash (hex) -> { code, address, kind, id, exp }
  // home_domain is a bare host (no port, ≤ 32 bytes): wallets fetch https://<home_domain>/.well-known/stellar.toml
  const domain = homeDomain ?? new URL(publicUrl).hostname;

  let ready = null;
  /** The issuer exists (friendbot) and carries the home domain. Once per process. */
  function ensureIssuer() {
    return (ready ??= (async () => {
      const kp = issuerKey();
      let acc = await HORIZON.loadAccount(kp.publicKey()).catch(() => null);
      if (!acc) { await fetch(`https://friendbot.stellar.org/?addr=${kp.publicKey()}`); acc = await HORIZON.loadAccount(kp.publicKey()); }
      if (acc.home_domain !== domain && domain.length <= 32) {
        const tx = new TransactionBuilder(acc, { fee: "1000", networkPassphrase: NETWORK }).addOperation(Operation.setOptions({ homeDomain: domain })).setTimeout(60).build();
        tx.sign(kp);
        await HORIZON.submitTransaction(tx);
      }
      return kp;
    })().catch((e) => { ready = null; throw e; }));
  }

  /** The challenge or event, checked: who may hold its ticket. Returns { code, name, desc }. */
  async function subject(kind, id, address) {
    need(kind === "c" || kind === "e", "kind must be c (challenge) or e (event)");
    need(Number.isInteger(id) && id > 0, "id required");
    need(isG(address), "address must be a Stellar account (G...)");
    if (kind === "e") {
      const ev = eventById(id);
      need(ev, "event not found");
      need(ev.organizer === address || ev.attendees.some((a) => a.runner === address), "only the organizer or someone who joined can add this event to their wallet");
      return { code: ticketCode(kind, id), ...ticketText("e", ev), until: ev.ends };
    }
    need(db.challenges[id], "challenge not found");
    const c = await view(id);
    need(c.runner === address, "only the runner can add this challenge to their wallet");
    return { code: ticketCode(kind, id), ...ticketText("c", { ...c, id }), until: c.t_end };
  }

  const api = {
    /** The transaction to sign: changeTrust (limit 1) by the runner + 1 unit from the issuer. Or { held: true }. */
    "POST /api/tickets/prepare": async ({ kind, id, address }) => {
      const s = await subject(kind, id, address);
      const kp = await ensureIssuer();
      const asset = new Asset(s.code, kp.publicKey());
      const acc = await HORIZON.loadAccount(address).catch(() => null);
      need(acc, "this account does not exist on testnet yet: get test USDC first");
      const line = acc.balances.find((b) => b.asset_code === s.code && b.asset_issuer === kp.publicKey());
      if (line && Number(line.balance) >= 1) return { held: true, asset: { code: s.code, issuer: kp.publicKey() }, name: s.name };
      const xlm = Number(acc.balances.find((b) => b.asset_type === "native")?.balance ?? 0);
      const subentries = acc.subentry_count ?? 0;
      need(line || xlm - (2 + subentries + 1) * 0.5 >= 0.01, "not enough XLM: a trustline keeps 0.5 XLM in reserve");
      const b = new TransactionBuilder(acc, { fee: "1000", networkPassphrase: NETWORK });
      if (!line) b.addOperation(Operation.changeTrust({ asset, limit: "1" }));
      b.addOperation(Operation.payment({ source: kp.publicKey(), destination: address, asset, amount: "1" }));
      const tx = b.setTimeout(300).build();
      for (const [h, p] of prepared) if (p.exp < Date.now()) prepared.delete(h);
      prepared.set(tx.hash().toString("hex"), { code: s.code, address, kind, id, exp: Date.now() + PREPARED_TTL });
      return { xdr: tx.toXDR(), asset: { code: s.code, issuer: kp.publicKey() }, name: s.name, reserveXlm: line ? 0 : 0.5 };
    },

    /** The signed transaction back: if it is the one prepared, the issuer signs it too and it goes to the network. */
    "POST /api/tickets/claim": async ({ kind, id, address, signedXdr }) => {
      need(typeof signedXdr === "string" && signedXdr.length < 20_000, "signedXdr required");
      let tx;
      try { tx = TransactionBuilder.fromXDR(signedXdr, NETWORK); } catch { need(false, "not a transaction"); }
      const hash = tx.hash().toString("hex"), p = prepared.get(hash);
      need(p && p.exp > Date.now() && p.address === address && p.kind === kind && p.id === id, "this is not the transaction prepared for you (or it expired): try again");
      const s = await subject(kind, id, address);
      const kp = await ensureIssuer();
      tx.sign(kp);
      let r;
      try { r = await HORIZON.submitTransaction(tx); } catch (e) {
        const codes = e?.response?.data?.extras?.result_codes;
        throw new Error(codes ? `Stellar refused it (${[codes.transaction, ...(codes.operations ?? [])].join(", ")})` : e.message);
      }
      prepared.delete(hash);
      const rec = (store.tickets[s.code] ??= { kind, id, name: s.name, desc: s.desc, holders: [] });
      Object.assign(rec, { name: s.name, desc: s.desc, until: s.until });
      if (!rec.holders.includes(address)) rec.holders.push(address);
      save();
      return { hash: r.hash, asset: { code: s.code, issuer: kp.publicKey() }, name: s.name };
    },
  };

  /** [[CURRENCIES]] entries for /.well-known/stellar.toml (names.mjs serves the file). */
  function toml() {
    const issuer = issuerKey().publicKey();
    const list = Object.entries(store.tickets);
    if (!list.length) return "";
    return `\n# Proof of Run tickets: a challenge or an event as a reminder in the runner's wallet (testnet, no value).\n` + list.map(([code, t]) => `\n[[CURRENCIES]]\ncode=${tomlStr(code)}\nissuer=${tomlStr(issuer)}\nstatus="test"\ndisplay_decimals=0\nis_asset_anchored=false\nname=${tomlStr(t.name)}\ndesc=${tomlStr(t.desc)}\nimage=${tomlStr(`${publicUrl}/icons/icon-512.png`)}\n`).join("");
  }

  return { api, toml, domain };
}
