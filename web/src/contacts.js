// "Mis contactos": a local address book (friends and clubs, name → G address) kept in this browser's localStorage, a
// picker for every address field of the New challenge form, and name lookups so the app shows people by name.
//
// A field accepts any of:
//   - a G address (as before);
//   - a contact's name from this browser's address book;
//   - a Stellar federation address, "vicente*agentpey.com" (SEP-2: https://<domain>/.well-known/stellar.toml →
//     FEDERATION_SERVER → GET ?q=<name>&type=name → account_id), read from the browser;
//   - a name in the Proof of Run names directory: GET /api/names/resolve?q=<name> → { address } (404: unknown).
// Showing a person: the address book first, then GET /api/names/<G> → { name } (404: none), else the short address.
// Both directory calls degrade quietly when the server has no names directory (404 / not JSON).
import { t } from "./i18n.js";

const KEY = "rop-contacts", NAMES = "rop-names";
const DAY = 86_400_000;
const isG = (s) => /^G[A-Z2-7]{55}$/.test(String(s ?? "").trim());
const short = (a) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : "");
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const norm = (s) => String(s ?? "").trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

// ---------- the address book ----------
/** [{ id, name, address, kind: "friend" | "club" }] */
export function contacts() {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? "[]"); return Array.isArray(v) ? v.filter((c) => c && isG(c.address) && c.name) : []; } catch { return []; }
}
function saveContacts(list) {
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* private window: the book lives for this page only */ }
  changed();
}
export function upsertContact({ id, name, address, kind }) {
  const list = contacts();
  const c = { id: id ?? `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name: String(name).trim().slice(0, 40), address: address.trim(), kind: kind === "club" ? "club" : "friend" };
  const i = list.findIndex((x) => x.id === c.id);
  if (i >= 0) list[i] = c; else list.push(c);
  saveContacts(list.sort((a, b) => a.name.localeCompare(b.name)));
  return c;
}
export function deleteContact(id) { saveContacts(contacts().filter((c) => c.id !== id)); }
const listeners = new Set();
export const onContactsChange = (fn) => listeners.add(fn);
function changed() { listeners.forEach((fn) => { try { fn(); } catch { /* fine */ } }); }

// ---------- names: the address book, then the Proof of Run names directory ----------
const memo = new Map(); // address -> { name, at } (name null: none)
function cacheGet(addr) {
  if (memo.has(addr)) return memo.get(addr);
  try {
    const all = JSON.parse(localStorage.getItem(NAMES) ?? "{}"), hit = all[addr];
    if (hit && Date.now() - hit.at < (hit.name ? DAY : DAY / 24)) { memo.set(addr, hit); return hit; }
  } catch { /* fine */ }
  return null;
}
function cacheSet(addr, name) {
  const v = { name: name ?? null, at: Date.now() };
  memo.set(addr, v);
  try {
    const all = JSON.parse(localStorage.getItem(NAMES) ?? "{}");
    all[addr] = v;
    const keys = Object.keys(all);
    if (keys.length > 300) keys.sort((a, b) => all[a].at - all[b].at).slice(0, keys.length - 300).forEach((k) => delete all[k]);
    localStorage.setItem(NAMES, JSON.stringify(all));
  } catch { /* fine */ }
}
/** The name to show for an address right now (address book, else a cached directory name), or null. */
export function nameOf(addr) {
  if (!addr) return null;
  const c = contacts().find((x) => x.address === addr);
  return c?.name ?? cacheGet(addr)?.name ?? null;
}
/** "Vicente" or "GD2M…XYZ4". */
export const label = (addr) => nameOf(addr) ?? short(addr);
const inflight = new Map();
// no names directory on this server (it answers with the app's HTML): stop asking for this page
let noDirectory = false;
const isJson = (r) => /json/.test(r.headers.get("content-type") ?? "");
/** The directory name of an address (cached), or null. Never throws. */
export function lookupName(addr) {
  if (!isG(addr)) return Promise.resolve(null);
  const c = contacts().find((x) => x.address === addr);
  if (c) return Promise.resolve(c.name);
  const hit = cacheGet(addr);
  if (hit) return Promise.resolve(hit.name);
  if (inflight.has(addr)) return inflight.get(addr);
  if (noDirectory) return Promise.resolve(null);
  const p = fetch(`/api/names/${addr}`).then(async (r) => {
    if (r.status === 404) { cacheSet(addr, null); return null; }
    if (r.ok && !isJson(r)) { noDirectory = true; return null; }
    const j = r.ok ? await r.json().catch(() => null) : null;
    if (!r.ok || !j) return null; // a server error is not cached
    const name = typeof j.name === "string" && j.name.trim() ? j.name.trim().slice(0, 60) : null;
    cacheSet(addr, name);
    return name;
  }).catch(() => null).finally(() => inflight.delete(addr));
  inflight.set(addr, p);
  return p;
}
/** Fill every [data-name="G…"] under root with the person's name (title keeps the address). */
export function hydrateNames(root = document) {
  root.querySelectorAll("[data-name]").forEach((el) => {
    const a = el.dataset.name;
    if (!isG(a)) return;
    el.title = a;
    const now = nameOf(a);
    if (now) { el.textContent = now; return; }
    lookupName(a).then((n) => { if (n && el.isConnected) el.textContent = n; });
  });
}
/** A span that shows a person: the name when known, else the short address. */
export const who = (addr) => `<span class="who-name" data-name="${esc(addr)}">${esc(label(addr))}</span>`;

// ---------- resolving what someone typed ----------
async function federation(text) {
  const [user, domain] = text.split("*");
  if (!user || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain ?? "")) throw new Error(t("That is not a valid name*domain address."));
  let toml;
  try {
    const r = await fetch(`https://${domain}/.well-known/stellar.toml`, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(String(r.status));
    toml = await r.text();
  } catch { throw new Error(t("Could not read {domain}'s stellar.toml.", { domain })); }
  const fed = /^\s*FEDERATION_SERVER\s*=\s*"([^"]+)"/m.exec(toml)?.[1];
  if (!fed || !/^https:\/\//.test(fed)) throw new Error(t("{domain} has no federation server.", { domain }));
  let j;
  try {
    const r = await fetch(`${fed}?q=${encodeURIComponent(text)}&type=name`, { signal: AbortSignal.timeout(8000) });
    j = r.ok ? await r.json() : null;
  } catch { j = null; }
  if (!j || !isG(j.account_id)) throw new Error(t("{name} was not found.", { name: text }));
  return j.account_id;
}
/**
 * What someone typed → { address, name, via } or throws with a message to show.
 * via: "address" | "contact" | "federation" | "directory".
 */
export async function resolveName(raw) {
  const text = String(raw ?? "").trim();
  if (!text) return null;
  if (isG(text)) return { address: text, name: nameOf(text), via: "address" };
  if (/^G[A-Za-z0-9]{40,60}$/.test(text)) throw new Error(t("That G address is not valid: check it is complete (56 characters)."));
  const c = contacts().find((x) => norm(x.name) === norm(text));
  if (c) return { address: c.address, name: c.name, via: "contact" };
  if (text.includes("*")) { const address = await federation(text); cacheSet(address, text); return { address, name: text, via: "federation" }; }
  try {
    const r = noDirectory ? null : await fetch(`/api/names/resolve?q=${encodeURIComponent(text)}`);
    if (r?.ok && !isJson(r)) noDirectory = true;
    const j = r?.ok && isJson(r) ? await r.json().catch(() => null) : null;
    if (j && isG(j.address)) { cacheSet(j.address, text); return { address: j.address, name: text, via: "directory" }; }
  } catch { /* no directory */ }
  throw new Error(t("No contact, name or address \"{name}\". Paste a G address, a name*domain or add the person to your contacts.", { name: text }));
}

// ---------- the picker on an address field ----------
/**
 * Adds a "Contacts" button and name suggestions to an address input. The input keeps what the person typed; the
 * resolved G address goes to input.dataset.address (read it with addressOf()).
 * kinds: which contacts to offer first ("friend", "club").
 */
export function attachPicker(input, { kinds = ["friend", "club"], onChange = () => {} } = {}) {
  if (input.dataset.picker) return;
  input.dataset.picker = "1";
  input.autocomplete = "off";
  const wrap = document.createElement("div");
  wrap.className = "cpick";
  input.replaceWith(wrap);
  const row = document.createElement("div");
  row.className = "cpick-row";
  const btn = Object.assign(document.createElement("button"), { type: "button", className: "btn sm ghost cpick-btn", textContent: t("Contacts") });
  btn.setAttribute("aria-haspopup", "listbox");
  row.append(input, btn);
  const status = Object.assign(document.createElement("p"), { className: "cpick-status" });
  status.setAttribute("aria-live", "polite");
  const menu = Object.assign(document.createElement("div"), { className: "cpick-list", hidden: true });
  wrap.append(row, menu, status);
  // the field's own hidden flag (the club pool shows only for "My club's pool") hides the whole picker
  const mirror = () => { wrap.hidden = input.hidden; };
  new MutationObserver(mirror).observe(input, { attributes: true, attributeFilter: ["hidden"] });
  mirror();
  if (!input.placeholder || input.placeholder === "G…") input.placeholder = t("Name, name*domain or G address");

  const show = (filter = "") => {
    const f = norm(filter);
    const list = contacts().filter((c) => !f || norm(c.name).includes(f) || c.address.toLowerCase().startsWith(f))
      .sort((a, b) => (kinds.indexOf(a.kind) - kinds.indexOf(b.kind)) || a.name.localeCompare(b.name));
    if (f && !list.length) { menu.hidden = true; return; } // typing a name*domain or a G address: no empty menu in the way
    menu.innerHTML = (list.length ? list.map((c) => `<button type="button" data-pick="${esc(c.address)}"><b>${esc(c.name)}</b><span>${c.kind === "club" ? t("Club") : t("Friend")} · ${esc(short(c.address))}</span></button>`).join("")
      : `<p class="hint">${contacts().length ? t("No contact matches.") : t("No contacts yet. Add friends and clubs once, then pick them by name.")}</p>`)
      + `<button type="button" class="cpick-manage" data-manage="1">${t("Manage my contacts…")}</button>`;
    menu.hidden = false;
  };
  const hide = () => { menu.hidden = true; };
  let seq = 0;
  async function check() {
    const v = input.value.trim(), my = ++seq;
    delete input.dataset.address;
    status.className = "cpick-status";
    if (!v) { status.textContent = ""; onChange(); return; }
    if (isG(v)) {
      const n = nameOf(v);
      input.dataset.address = v;
      status.textContent = n ? `✓ ${n}` : "";
      if (!n) lookupName(v).then((x) => { if (x && my === seq) status.textContent = `✓ ${x}`; });
      onChange(); return;
    }
    status.textContent = t("Looking up {name}…", { name: v });
    try {
      const r = await resolveName(v);
      if (my !== seq) return;
      input.dataset.address = r.address;
      status.className = "cpick-status ok";
      status.textContent = `✓ ${r.name ?? v} → ${short(r.address)}`;
    } catch (e) {
      if (my !== seq) return;
      status.className = "cpick-status bad";
      status.textContent = e.message;
    }
    onChange();
  }
  input._check = check;
  btn.addEventListener("click", () => (menu.hidden ? show() : hide()));
  input.addEventListener("input", () => { if (input.value.trim() && !isG(input.value.trim()) && contacts().length) show(input.value); else hide(); delete input.dataset.address; status.textContent = ""; });
  input.addEventListener("change", check); // the menu closes on an outside click, so a pick from it still lands
  input.addEventListener("keydown", (e) => { if (e.key === "Escape") hide(); });
  menu.addEventListener("click", (e) => {
    if (e.target.closest("[data-manage]")) { hide(); return openContacts(); }
    const b = e.target.closest("[data-pick]");
    if (!b) return;
    const c = contacts().find((x) => x.address === b.dataset.pick);
    input.value = c?.name ?? b.dataset.pick;
    hide(); check();
  });
  document.addEventListener("click", (e) => { if (!wrap.contains(e.target)) hide(); });
  onContactsChange(() => { if (!menu.hidden) show(input.value); if (input.value) check(); });
}
/** The G address of a picker field: "" when empty; throws with a message when it cannot be resolved. */
export async function addressOf(input) {
  const v = input.value.trim();
  if (!v) return "";
  if (input.dataset.address) return input.dataset.address;
  const r = await resolveName(v);
  input.dataset.address = r.address;
  return r.address;
}
/** Put an address into a picker field, showing the contact's name when there is one. */
export function setAddress(input, addr) {
  input.value = addr ? nameOf(addr) ?? addr : "";
  if (addr) input.dataset.address = addr; else delete input.dataset.address;
  input._check?.();
}

// ---------- "Mis contactos": add, edit, delete ----------
let dlg = null, editing = null;
export function openContacts() {
  if (!dlg) {
    dlg = document.createElement("dialog");
    dlg.className = "sheet";
    dlg.id = "contactsDlg";
    dlg.innerHTML = `<div class="dlg contacts-dlg">
      <div class="row between"><h3>${t("My contacts")}</h3><button class="x" data-x="1" aria-label="${t("Close")}">✕</button></div>
      <p class="hint">${t("Friends and clubs, by name. Kept only in this browser. Pick them as witness or club pool, and see them by name across the app.")}</p>
      <div class="ct-list" id="ctList"></div>
      <form class="ct-form" id="ctForm" novalidate>
        <div class="field-l" id="ctFormTitle">${t("Add a contact")}</div>
        <label>${t("Name")}<input id="ctName" maxlength="40" autocomplete="off" placeholder="${esc(t("e.g. Coach Ana, Running club"))}"></label>
        <label>${t("Stellar address")}<input id="ctAddr" autocomplete="off" spellcheck="false" placeholder="${esc(t("G… or name*domain.com"))}"></label>
        <div class="seg" role="radiogroup" aria-label="${t("Kind")}">
          <label><input type="radio" name="ctKind" value="friend" checked><span>${t("Friend")}</span></label>
          <label><input type="radio" name="ctKind" value="club"><span>${t("Club")}</span></label>
        </div>
        <p class="cpick-status" id="ctMsg" aria-live="polite"></p>
        <div class="row end"><button type="button" class="btn link" id="ctCancel" hidden>${t("Cancel")}</button><button class="btn dark" id="ctSave">${t("Save contact")}</button></div>
      </form>
    </div>`;
    document.body.append(dlg);
    dlg.addEventListener("click", (e) => {
      if (e.target.closest("[data-x]")) return dlg.close();
      const ed = e.target.closest("[data-edit]"), del = e.target.closest("[data-del]");
      if (ed) {
        const c = contacts().find((x) => x.id === ed.dataset.edit);
        if (!c) return;
        editing = c.id;
        dlg.querySelector("#ctName").value = c.name; dlg.querySelector("#ctAddr").value = c.address;
        dlg.querySelector(`input[name=ctKind][value=${c.kind}]`).checked = true;
        dlg.querySelector("#ctFormTitle").textContent = t("Edit contact");
        dlg.querySelector("#ctCancel").hidden = false;
        dlg.querySelector("#ctName").focus();
      }
      if (del) {
        const c = contacts().find((x) => x.id === del.dataset.del);
        if (c && confirm(t("Delete {name} from your contacts?", { name: c.name }))) { deleteContact(c.id); if (editing === c.id) resetForm(); renderList(); }
      }
    });
    dlg.querySelector("#ctCancel").addEventListener("click", resetForm);
    dlg.querySelector("#ctForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = dlg.querySelector("#ctName").value.trim(), raw = dlg.querySelector("#ctAddr").value.trim(), msg = dlg.querySelector("#ctMsg");
      msg.className = "cpick-status bad";
      if (name.length < 2) { msg.textContent = t("Give the contact a name (2 characters or more)."); return; }
      if (contacts().some((c) => c.id !== editing && norm(c.name) === norm(name))) { msg.textContent = t("You already have a contact called {name}.", { name }); return; }
      let address = raw;
      if (!isG(raw)) {
        if (!raw.includes("*")) { msg.textContent = t("Paste a G address or a name*domain address."); return; }
        msg.className = "cpick-status"; msg.textContent = t("Looking up {name}…", { name: raw });
        try { address = (await resolveName(raw)).address; } catch (err) { msg.className = "cpick-status bad"; msg.textContent = err.message; return; }
      }
      upsertContact({ id: editing ?? undefined, name, address, kind: dlg.querySelector("input[name=ctKind]:checked").value });
      resetForm();
      msg.className = "cpick-status ok"; msg.textContent = t("Saved: {name}.", { name });
      renderList();
    });
  }
  resetForm();
  renderList();
  dlg.showModal();
}
function resetForm() {
  editing = null;
  dlg.querySelector("#ctForm").reset();
  dlg.querySelector("#ctFormTitle").textContent = t("Add a contact");
  dlg.querySelector("#ctCancel").hidden = true;
  dlg.querySelector("#ctMsg").textContent = "";
}
function renderList() {
  const list = contacts();
  dlg.querySelector("#ctList").innerHTML = list.length
    ? list.map((c) => `<div class="ct-item"><span class="ct-kind ${c.kind}">${c.kind === "club" ? t("Club") : t("Friend")}</span><span class="ct-main"><b>${esc(c.name)}</b><code title="${esc(c.address)}">${esc(short(c.address))}</code></span>
        <button type="button" class="btn link" data-edit="${esc(c.id)}">${t("Edit")}</button><button type="button" class="btn link ct-del" data-del="${esc(c.id)}">${t("Delete")}</button></div>`).join("")
    : `<p class="hint ct-empty">${t("No contacts yet.")}</p>`;
}
