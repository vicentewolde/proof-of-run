// Images in the browser, no dependencies: a tiny EXIF reader, sha256, re-encoding through a canvas (which drops every
// EXIF field, GPS included, before anything is uploaded) and a square crop for the profile photo.
//
//   readExif(arrayBuffer)            → { taken: "2025:04:27 08:12:03" | null, offset: "-03:00" | null, hasGps: bool }
//   exifTime(exif)                   → { at: unix seconds | null, tzKnown: bool }   (no offset: the browser's zone)
//   sha256Hex(arrayBuffer)           → "ab12…"
//   reencode(source, { max, maxBytes, crop }) → { blob, w, h }   a JPEG, longest side ≤ max, ≤ maxBytes
//   toBase64(blob)                   → "…" (no data: prefix)
//   cropSquare(file, labels)         → Promise<Blob | null>  a small modal: drag to move, slider to zoom; 512 px JPEG

/** EXIF from a JPEG's APP1 segment. Anything unexpected returns what was found so far. */
export function readExif(buf) {
  const out = { taken: null, offset: null, hasGps: false };
  const v = new DataView(buf);
  if (v.byteLength < 4 || v.getUint16(0) !== 0xffd8) return out;
  let i = 2;
  while (i + 4 <= v.byteLength) {
    if (v.getUint8(i) !== 0xff) return out;
    const marker = v.getUint8(i + 1), len = v.getUint16(i + 2);
    if (marker === 0xda || marker === 0xd9) return out;
    if (marker === 0xe1 && len > 8 && v.getUint32(i + 4) === 0x45786966) { tiff(i + 10, len - 8); return out; } // "Exif\0\0"
    i += 2 + len;
  }
  return out;

  function tiff(start, size) {
    const end = Math.min(v.byteLength, start + size);
    const le = v.getUint16(start) === 0x4949;
    const u16 = (o) => v.getUint16(o, le), u32 = (o) => v.getUint32(o, le);
    if (u16(start + 2) !== 42) return;
    const ascii = (count, valueOff) => {
      const at = count > 4 ? start + u32(valueOff) : valueOff;
      let s = "";
      for (let k = 0; k < count - 1 && at + k < end; k++) s += String.fromCharCode(v.getUint8(at + k));
      return s.trim() || null;
    };
    const ifd = (off, fn) => {
      const p = start + off;
      if (p + 2 > end) return;
      const n = u16(p);
      for (let k = 0; k < n && p + 2 + k * 12 + 12 <= end; k++) {
        const e = p + 2 + k * 12;
        fn(u16(e), u16(e + 2), u32(e + 4), e + 8);
      }
    };
    let exifOff = 0, gpsOff = 0, dt = null;
    ifd(u32(start + 4), (tag, _type, count, valueOff) => {
      if (tag === 0x8769) exifOff = u32(valueOff);
      if (tag === 0x8825) gpsOff = u32(valueOff);
      if (tag === 0x0132) dt = ascii(count, valueOff);
    });
    if (exifOff) ifd(exifOff, (tag, _type, count, valueOff) => {
      if (tag === 0x9003) out.taken = ascii(count, valueOff);
      if (tag === 0x9011) out.offset = ascii(count, valueOff);
    });
    out.taken ??= dt;
    if (gpsOff) ifd(gpsOff, (tag) => { if (tag === 0x0002 || tag === 0x0004) out.hasGps = true; });
  }
}

export function exifTime(exif) {
  const m = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(exif?.taken ?? "");
  if (!m) return { at: null, tzKnown: false };
  const [, Y, Mo, D, h, mi, s] = m.map(Number);
  const off = /^([+-])(\d{2}):?(\d{2})$/.exec(exif.offset ?? "");
  if (off) {
    const mins = (off[1] === "-" ? -1 : 1) * (Number(off[2]) * 60 + Number(off[3]));
    return { at: Math.floor(Date.UTC(Y, Mo - 1, D, h, mi, s) / 1000) - mins * 60, tzKnown: true };
  }
  return { at: Math.floor(new Date(Y, Mo - 1, D, h, mi, s).getTime() / 1000), tzKnown: false };
}

export async function sha256Hex(buf) {
  const h = await crypto.subtle.digest("SHA-256", buf);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function bitmapOf(source) {
  if (typeof createImageBitmap === "function") {
    try { return await createImageBitmap(source, { imageOrientation: "from-image" }); } catch { /* fall back */ }
  }
  const url = URL.createObjectURL(source);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    return img;
  } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}

/** A JPEG of `source` (a File/Blob or something drawable), longest side ≤ max; `crop` = { x, y, size } in source px. */
export async function reencode(source, { max = 1600, maxBytes = 1_400_000, crop = null } = {}) {
  const bmp = source instanceof Blob ? await bitmapOf(source) : source;
  const sw = bmp.width ?? bmp.naturalWidth, sh = bmp.height ?? bmp.naturalHeight;
  const sx = crop ? crop.x : 0, sy = crop ? crop.y : 0, sW = crop ? crop.size : sw, sH = crop ? crop.size : sh;
  let scale = Math.min(1, max / Math.max(sW, sH));
  for (let round = 0; round < 6; round++) {
    const w = Math.max(1, Math.round(sW * scale)), h = Math.max(1, Math.round(sH * scale));
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const g = c.getContext("2d");
    g.fillStyle = "#000"; g.fillRect(0, 0, w, h);
    g.imageSmoothingQuality = "high";
    g.drawImage(bmp, sx, sy, sW, sH, 0, 0, w, h);
    for (const q of [0.86, 0.78, 0.68]) {
      const blob = await new Promise((ok) => c.toBlob(ok, "image/jpeg", q));
      if (blob && blob.size <= maxBytes) return { blob, w, h };
    }
    scale *= 0.75;
  }
  throw new Error("image too big");
}

export function toBase64(blob) {
  return new Promise((ok, bad) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).replace(/^data:[^,]*,/, ""));
    r.onerror = () => bad(r.error);
    r.readAsDataURL(blob);
  });
}

/** The profile photo crop: a square viewport over the picture; drag to move it, slider (or wheel) to zoom. */
export async function cropSquare(file, L = { title: "Crop", zoom: "Zoom", save: "Save", cancel: "Cancel" }) {
  const bmp = await bitmapOf(file);
  const W = bmp.width ?? bmp.naturalWidth, H = bmp.height ?? bmp.naturalHeight;
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const box = document.createElement("div");
  box.className = "crop-modal";
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-modal", "true");
  box.innerHTML = `<div class="crop-card">
    <h3>${esc(L.title)}</h3>
    <canvas class="crop-view" width="560" height="560"></canvas>
    <label class="crop-zoom"><span>${esc(L.zoom)}</span><input type="range" min="1" max="4" step="0.01" value="1"></label>
    <div class="row crop-btns"><button class="btn dark" type="button" data-x="cancel">${esc(L.cancel)}</button><button class="btn primary" type="button" data-x="save">${esc(L.save)}</button></div>
  </div>`;
  document.body.append(box);
  const cv = box.querySelector("canvas"), g = cv.getContext("2d"), zoomIn = box.querySelector("input");
  const base = Math.min(W, H);
  let zoom = 1, cx = W / 2, cy = H / 2; // the centre of the square, in source pixels
  const side = () => base / zoom;
  const clamp = () => { const s = side() / 2; cx = Math.min(W - s, Math.max(s, cx)); cy = Math.min(H - s, Math.max(s, cy)); };
  const paint = () => { clamp(); const s = side(); g.clearRect(0, 0, 560, 560); g.drawImage(bmp, cx - s / 2, cy - s / 2, s, s, 0, 0, 560, 560); };
  paint();
  zoomIn.addEventListener("input", () => { zoom = Number(zoomIn.value); paint(); });
  cv.addEventListener("wheel", (e) => { e.preventDefault(); zoom = Math.min(4, Math.max(1, zoom * (e.deltaY < 0 ? 1.08 : 0.92))); zoomIn.value = zoom; paint(); }, { passive: false });
  let drag = null;
  cv.addEventListener("pointerdown", (e) => { drag = { x: e.clientX, y: e.clientY, cx, cy }; cv.setPointerCapture(e.pointerId); });
  cv.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const k = side() / cv.getBoundingClientRect().width;
    cx = drag.cx - (e.clientX - drag.x) * k; cy = drag.cy - (e.clientY - drag.y) * k; paint();
  });
  cv.addEventListener("pointerup", () => { drag = null; });
  return new Promise((done) => {
    const close = (v) => { box.remove(); removeEventListener("keydown", key); done(v); };
    const key = (e) => { if (e.key === "Escape") close(null); };
    addEventListener("keydown", key);
    box.addEventListener("click", async (e) => {
      const x = e.target.closest("[data-x]")?.dataset.x;
      if (x === "cancel" || e.target === box) close(null);
      if (x === "save") {
        const s = side();
        const { blob } = await reencode(bmp, { max: 512, maxBytes: 380_000, crop: { x: Math.round(cx - s / 2), y: Math.round(cy - s / 2), size: Math.round(s) } });
        close(blob);
      }
    });
  });
}
