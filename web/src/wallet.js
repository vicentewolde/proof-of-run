// The wallet every page signs with: Varial (the browser extension) or a passkey (Face ID / fingerprint, no extension,
// so it works on phones). Same surface either way: available(), connect() → G address, network(), sign(xdr) → signed
// xdr, kind ("varial" | "passkey" | "device"). Testnet only.
//
// "device": a phone linked from the runner's computer ("Abrir en mi teléfono", server/devices.mjs). It holds a device
// token for one address, not a key: it can read and prove runs, and sign() refuses with a message that says where to
// sign (the computer's Varial, or a passkey wallet).
//
// The passkey wallet is a normal Stellar G account whose ed25519 key is derived from the passkey with the WebAuthn PRF
// extension: PRF(credential, SHA-256("run-or-pay/stellar/v1")) → HKDF-SHA256(info "stellar-ed25519") → 32-byte seed →
// Keypair.fromRawEd25519Seed. The same passkey always gives the same address. The seed lives only in this module's
// memory; localStorage keeps just { credentialId, address } (to show "Signed in as GD2M…" and to ask for the passkey
// again when a signature is needed after a reload). Delete the passkey and the account is gone: fine for testnet; for
// real money the plan is smart wallets (Passkey Kit). Both SDKs load on demand, so the small pages stay small.

const NETWORK = "Test SDF Network ; September 2015";
const HORIZON = "https://horizon-testnet.stellar.org";
const PK_KEY = "rop-passkey", LOCAL_KEY = "rop-passkey-local", KIND_KEY = "rop-wallet", DEV_KEY = "rop-device";
const enc = new TextEncoder();

export let kind = null;     // "varial" | "passkey" | "device" once connected (or restored)
export let address = null;

let seed = null;            // passkey only: the raw ed25519 seed, in memory, never stored
const es = () => (document.documentElement.lang || navigator.language || "").toLowerCase().startsWith("es");
const say = (en, sp) => (es() ? sp : en);
const varial = () => import("@stellar/varial-sdk");
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
};
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

export const network = () => NETWORK;
/** The passkey this browser remembers ({ credentialId, address }), if any. */
export const remembered = () => store.get(PK_KEY);

// ---------- what this browser has ----------
let varialCheck = null;  // isConnected() waits up to 2 s when there is no extension: ask once per page
export function hasVarial() {
  varialCheck ??= varial().then((v) => v.isConnected()).then((c) => !!c.isConnected, () => false);
  return varialCheck;
}
/** true / false when the browser says whether it supports PRF, "maybe" when it can't tell (we find out on use).
 * Asked once per page: getClientCapabilities() can take seconds where there is no platform authenticator. */
let prfCheck = null;
export function passkeySupport() { return (prfCheck ??= prfSupport()); }
async function prfSupport() {
  if (!window.isSecureContext || !window.PublicKeyCredential || !navigator.credentials?.create) return false;
  try {
    const caps = await PublicKeyCredential.getClientCapabilities?.();
    if (caps && "extension:prf" in caps) return !!caps["extension:prf"];
  } catch { /* older browser */ }
  return "maybe";
}
export async function available() {
  const [v, p] = await Promise.all([hasVarial(), passkeySupport()]);
  return { varial: v, passkey: p };
}
/** The wallet to use without asking: the last one used here, else Varial if installed, else a passkey. */
export async function preferred() {
  const k = store.get(KIND_KEY);
  if (k === "passkey" || k === "varial") return k; // "off" (signed out) falls through to what this browser has
  return (await hasVarial()) ? "varial" : "passkey";
}

// ---------- passkey: WebAuthn PRF → seed ----------
const SALT = async () => new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode("run-or-pay/stellar/v1")));
const noPrf = () => new Error(say(
  "This browser or phone can't derive a key from a passkey (no WebAuthn PRF). Use Varial, or try Chrome / Safari 18+ on a recent phone.",
  "Este navegador o teléfono no puede derivar una llave de la passkey (no tiene WebAuthn PRF). Usa Varial, o prueba Chrome / Safari 18+ en un teléfono reciente."));
function niceError(e) {
  if (e?.name === "NotAllowedError" || e?.name === "AbortError") return new Error(say("passkey cancelled", "cancelaste la passkey"));
  if (e?.name === "InvalidStateError") return new Error(say("this passkey already exists here", "esa passkey ya existe aquí"));
  return e instanceof Error ? e : new Error(String(e));
}
async function seedFrom(prfFirst) {
  const ikm = await crypto.subtle.importKey("raw", prfFirst, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: await SALT(), info: enc.encode("stellar-ed25519") }, ikm, 256);
  return new Uint8Array(bits);
}
async function unlock(s) {
  const { Keypair } = await import("@stellar/stellar-sdk");
  seed = s;
  return Keypair.fromRawEd25519Seed(s).publicKey();
}
/** Ask for the passkey (discoverable, or the one remembered here) and derive the seed. */
async function passkeyGet(credentialId) {
  let cred;
  try {
    cred = await navigator.credentials.get({ publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)), rpId: location.hostname, userVerification: "required", timeout: 120_000,
      allowCredentials: credentialId ? [{ type: "public-key", id: unb64u(credentialId) }] : [],
      extensions: { prf: { eval: { first: await SALT() } } },
    } });
  } catch (e) { throw niceError(e); }
  const id = b64u(cred.rawId);
  const first = cred?.getClientExtensionResults?.().prf?.results?.first;
  if (first) return { credentialId: id, address: await unlock(await seedFrom(first)) };
  // no PRF (Bitwarden and other password managers): the key kept on this device for this passkey, if it is the one
  const kept = store.get(LOCAL_KEY)?.[id];
  if (kept) return { credentialId: id, address: await unlock(unb64u(kept)) };
  throw new Error(say(
    "That passkey can't open a Run or Pay account on this device (it was saved in a password manager without key support, or on another device). Tap “Create my wallet” to make a new one here.",
    "Esa passkey no puede abrir una cuenta de Run or Pay en este dispositivo (se guardó en un gestor de contraseñas sin soporte de llaves, o en otro dispositivo). Toca “Crear mi wallet” para hacer una nueva aquí."));
}
/**
 * The fallback when the passkey's provider has no PRF (Bitwarden, 1Password and other password managers on iOS): a
 * random key kept in this browser's storage next to the passkey's id, and the passkey still has to be used to open it.
 * Testnet only; with PRF (Apple Passwords, Google Password Manager) nothing secret is ever stored.
 */
async function localWallet(credentialId) {
  const s = crypto.getRandomValues(new Uint8Array(32));
  const address = await unlock(s);
  store.set(LOCAL_KEY, { ...(store.get(LOCAL_KEY) ?? {}), [credentialId]: b64u(s) }); // kept across sign-outs
  return { credentialId, address, created: true, local: true };
}
async function passkeyCreate() {
  if (!window.isSecureContext || !window.PublicKeyCredential || !navigator.credentials?.create) throw noPrf();
  let cred;
  try {
    cred = await navigator.credentials.create({ publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      rp: { name: "Run or Pay", id: location.hostname },
      user: { id: crypto.getRandomValues(new Uint8Array(16)), name: `Run or Pay · ${new Date().toISOString().slice(0, 10)}`, displayName: "Run or Pay (testnet)" },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
      authenticatorSelection: { residentKey: "required", requireResidentKey: true, userVerification: "required" },
      timeout: 120_000,
      extensions: { prf: { eval: { first: await SALT() } } },
    } });
  } catch (e) { throw niceError(e); }
  const prf = cred.getClientExtensionResults?.().prf;
  const id = b64u(cred.rawId);
  if (prf?.results?.first) return { credentialId: id, address: await unlock(await seedFrom(prf.results.first)), created: true };
  if (prf?.enabled !== true) return localWallet(id); // no PRF here: a key kept on this device, opened with the passkey
  // PRF on, but some authenticators only evaluate it on get(): ask once more, for this very credential
  return { ...(await passkeyGet(id)), created: true };
}

/** Testnet: friendbot XLM, a USDC trustline and 50 XLM swapped to USDC on the DEX, signed with the in-memory seed. */
export async function fund(usdc, onStep = () => {}) {
  const { Asset, Horizon, Operation, TransactionBuilder } = await import("@stellar/stellar-sdk");
  const horizon = new Horizon.Server(HORIZON);
  let acc = await horizon.loadAccount(address).catch(() => null);
  if (!acc) {
    onStep(say("Creating your testnet account…", "Creando tu cuenta de testnet…"));
    await fetch(`https://friendbot.stellar.org/?addr=${address}`);
    acc = await horizon.loadAccount(address);
  }
  if (!usdc?.issuer) return;
  const asset = new Asset(usdc.code ?? "USDC", usdc.issuer);
  const has = acc.balances.find((x) => x.asset_code === asset.getCode() && x.asset_issuer === usdc.issuer);
  if (has && Number(has.balance) >= 20) return;
  onStep(say("Getting test USDC…", "Consiguiendo USDC de prueba…"));
  const b = new TransactionBuilder(acc, { fee: "1000", networkPassphrase: NETWORK });
  if (!has) b.addOperation(Operation.changeTrust({ asset }));
  b.addOperation(Operation.pathPaymentStrictSend({ sendAsset: Asset.native(), sendAmount: "50", destination: address, destAsset: asset, destMin: "0.0000001", path: [] }));
  await horizon.submitTransaction(TransactionBuilder.fromXDR(await sign(b.setTimeout(120).build().toXDR()), NETWORK));
}

// ---------- a linked phone: a device token, no key ----------
/** The linked-phone record kept here ({ token, address, id, expires }), if any. */
export const device = () => store.get(DEV_KEY);
/** The device token while this browser acts as a linked phone, else null. */
export const deviceToken = () => (kind === "device" ? device()?.token ?? null : null);
/** Use a device token from POST /api/devices/claim as this browser's account. */
export function useDevice(d) {
  store.set(DEV_KEY, { token: d.token, address: d.address, id: d.id, expires: d.expires });
  store.set(KIND_KEY, "device");
  kind = "device"; address = d.address; seed = null;
  return address;
}
/** What a linked phone says when something needs a signature. */
export const phoneSignText = () => say(
  "This is signed on your computer (Varial) or with a passkey. This phone is linked to view and prove runs only.",
  "Esto se firma desde tu computador (Varial) o con passkey. Este teléfono está vinculado solo para ver y probar carreras.");

// ---------- the common surface ----------
/**
 * Connect and return the G address. `k` defaults to preferred(). For a passkey, `mode` is "create" (a new passkey
 * wallet), "signin" (any passkey of this site, discoverable) or "auto" (the one remembered here, else a new one).
 * A brand-new passkey account is funded on testnet (friendbot + USDC trustline + test USDC) when `usdc` is given.
 */
export async function connect(k, { mode = "auto", usdc = null, onStep } = {}) {
  // a linked phone has no key: a page that asks "any wallet" to sign gets told where to sign instead of a new passkey
  if (k == null && store.get(KIND_KEY) === "device" && device()?.token) throw Object.assign(new Error(phoneSignText()), { phone: true });
  k ??= await preferred();
  if (k === "varial") {
    const v = await varial();
    let c;
    try { c = await v.isConnected(); } catch { c = { isConnected: false }; }
    if (!c.isConnected) throw new Error(say(
      "Varial is not installed in this browser. Install it from varialwallet.com, switch it to Testnet, then connect, or sign in with a passkey.",
      "Varial no está instalada en este navegador. Instálala desde varialwallet.com, pásala a Testnet y conecta, o entra con una passkey."));
    const a = await v.requestAccess();
    if (a.error) throw new Error(a.error.message ?? say("Wallet access declined", "Rechazaste el acceso a la wallet"));
    const n = await v.getNetwork();
    if (n.networkPassphrase !== NETWORK) throw new Error(say(
      "Varial is on another network. Open Varial → Settings → Network → Testnet, then try again.",
      "Varial está en otra red. Abre Varial → Settings → Network → Testnet y vuelve a intentar."));
    kind = "varial"; address = a.address; seed = null;
    store.set(KIND_KEY, "varial");
    return address;
  }
  const mem = remembered();
  if (mode === "auto" && seed && mem?.address) { kind = "passkey"; address = mem.address; return address; }
  const r = mode === "create" || (mode === "auto" && !mem) ? await passkeyCreate() : await passkeyGet(mode === "auto" ? mem.credentialId : null);
  kind = "passkey"; address = r.address;
  store.set(PK_KEY, { credentialId: r.credentialId, address: r.address });
  store.set(KIND_KEY, "passkey");
  if (r.created) await fund(usdc, onStep);
  return address;
}

/** Without any prompt: the address this browser is already signed in with (Varial allowed, or a remembered passkey). */
export async function restore() {
  const k = store.get(KIND_KEY), mem = remembered();
  if (k === "off") return null; // signed out here: nothing comes back until the runner connects again
  if (k === "device") {
    const d = device();
    if (d?.token && d.address && d.expires * 1000 > Date.now()) { kind = "device"; address = d.address; return address; }
    store.set(DEV_KEY, null); store.set(KIND_KEY, null);
    return null;
  }
  if (k === "passkey" && mem?.address) { kind = "passkey"; address = mem.address; return address; }
  try {
    const v = await varial();
    if ((await v.isConnected()).isConnected && (await v.isAllowed()).isAllowed) {
      const a = await v.getAddress();
      if (!a.error && a.address) { kind = "varial"; address = a.address; return address; }
    }
  } catch { /* no extension */ }
  return null;
}

export async function sign(xdr) {
  if (kind === "device") throw Object.assign(new Error(phoneSignText()), { phone: true });
  if (kind === "passkey") {
    if (!seed) {  // after a reload: the passkey again, and it must still be the same account
      const r = await passkeyGet(remembered()?.credentialId);
      if (r.address !== address) { seed = null; throw new Error(say("that passkey belongs to another account", "esa passkey es de otra cuenta")); }
    }
    const { Keypair, TransactionBuilder } = await import("@stellar/stellar-sdk");
    const tx = TransactionBuilder.fromXDR(xdr, NETWORK);
    tx.sign(Keypair.fromRawEd25519Seed(seed));
    return tx.toXDR();
  }
  const v = await varial();
  const r = await v.signTransaction(xdr, { networkPassphrase: NETWORK, address });
  if (r.error) throw new Error(/reject|declin|denied/i.test(r.error.message ?? "") ? say("you declined the signature in Varial", "rechazaste la firma en Varial") : r.error.message ?? "signature declined");
  return r.signedTxXdr;
}

/** Sign out in this browser: forget the passkey account (the passkey itself stays on the device) and stop restoring
 * Varial on load (the extension keeps its own permission; connecting again here turns it back on). */
export function signOut() {
  seed = null; kind = null; address = null;
  store.set(PK_KEY, null); store.set(DEV_KEY, null); store.set(KIND_KEY, "off");
}

/** "Join with Varial" → "Join with your passkey" (and the Spanish ones) when the wallet is a passkey. */
export function relabel(s, k = kind) {
  if (k !== "passkey" || typeof s !== "string") return s;
  return s.replace(/\b(en|in|with|con) Varial\b/g, (_, p) => ({ en: "con tu passkey", con: "con tu passkey", in: "with your passkey", with: "with your passkey" })[p])
    .replace(/\bVarial\b/g, "passkey");
}
/** relabel() every string (and string-returning function) of a page's strings object, in place. */
export function relabelAll(obj, k) {
  if (k !== "passkey") return obj;
  for (const [key, v] of Object.entries(obj)) {
    if (typeof v === "string") obj[key] = relabel(v, k);
    else if (typeof v === "function") obj[key] = (...a) => { const r = v(...a); return Array.isArray(r) ? r.map((x) => relabel(x, k)) : relabel(r, k); };
  }
  return obj;
}
