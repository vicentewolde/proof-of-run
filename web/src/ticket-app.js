// "Agregar a mi wallet": a challenge or an event as a ticket in the runner's own wallet (Varial, LOBSTR…), so it shows
// up next to their balances as a reminder. The server (server/tickets.mjs) issues one classic Stellar asset per
// challenge or event ("RUN11", "EVT3") from a key derived from the judge's; the runner signs ONE transaction that adds
// the trustline (changeTrust) and receives 1 unit from the issuer in the same transaction. Testnet only. The trustline
// holds 0.5 XLM of the runner's balance in reserve until it is removed.
import { t } from "./i18n.js";

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** kind "c" (challenge) or "e" (event), the id, and the app's helpers. */
export async function addTicket({ kind, id, me, api, sign, toast, btn }) {
  if (!me) return;
  const label = btn?.textContent;
  const busy = (s) => { if (btn) { btn.disabled = true; btn.innerHTML = `<span class="spin"></span> ${esc(s)}`; } };
  try {
    busy(t("Preparing…"));
    const prep = await api("/api/tickets/prepare", { kind, id, address: me });
    if (prep.held) { toast(t("{code} is already in your wallet.", { code: prep.asset.code }), "ok", 5000); return; }
    toast(t("One signature: it adds the {code} ticket to your wallet (testnet; the trustline keeps 0.5 XLM in reserve).", { code: prep.asset.code }), "", 6000);
    busy(t("Sign in your wallet…"));
    const signedXdr = await sign(prep.xdr);
    busy(t("Sending…"));
    const r = await api("/api/tickets/claim", { kind, id, address: me, signedXdr });
    toast(t("Done: {code} ({name}) is in your wallet. Open Varial or LOBSTR on testnet to see it.", { code: r.asset.code, name: r.name }), "ok", 9000);
    if (btn) btn.textContent = t("In your wallet ✓");
    return r;
  } catch (e) {
    toast(t("Could not add it to your wallet: ") + e.message, "bad");
    if (btn) btn.textContent = label;
  } finally { if (btn) btn.disabled = false; }
}
