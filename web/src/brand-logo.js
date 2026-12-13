// A brand's logo on bounty cards and pages: the uploaded image (always a PNG or JPEG the server checked, served from
// /api/bounties/logo) or the 1–4 letters, on the brand's accent colour. Shared by bounty.js and bounty-app.js.
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
/** "#1e90ff" or null: only a 6-digit hex colour ever reaches a style attribute. */
export const accentOf = (b) => (/^#[0-9a-f]{6}$/i.test(b?.accent ?? "") ? b.accent : null);
/** style="--brand:#…" for an element that should take the brand's colour, or "". */
export const brandStyle = (b) => (accentOf(b) ? ` style="--brand:${accentOf(b)}"` : "");
/** The logo block. `size`: "sm" | "" | "lg". */
export function brandLogo(b, size = "") {
  const img = typeof b?.logoUrl === "string" && b.logoUrl.startsWith("/api/bounties/logo?") ? b.logoUrl : null;
  return `<span class="bn-logo ${size}${img ? " has-img" : ""}"${brandStyle(b)} aria-hidden="true">${img ? `<img src="${esc(img)}" alt="" loading="lazy">` : esc(b?.logo || "★")}</span>`;
}
