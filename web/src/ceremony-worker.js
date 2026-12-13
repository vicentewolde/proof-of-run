// The ceremony's contribution, off the page's main thread (web/src/ceremony.js): snarkjs adds a phase-2 contribution
// to the key it is given, in memory, and hands back the new key and the contribution hash. The entropy lives only in
// this worker's memory and is dropped with it.
/* global snarkjs */
self.onmessage = async (e) => {
  const { prev, name, entropy } = e.data;
  try {
    if (!self.snarkjs) importScripts("/zk/snarkjs.min.js");
    const t = performance.now();
    const out = { type: "mem" };
    const hash = await snarkjs.zKey.contribute({ type: "mem", data: new Uint8Array(prev) }, out, name, entropy);
    const data = out.data instanceof Uint8Array ? out.data : new Uint8Array(out.data);
    const hex = Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
    self.postMessage({ ok: true, data, hash: hex, ms: Math.round(performance.now() - t) }, [data.buffer]);
  } catch (err) {
    self.postMessage({ ok: false, error: String(err?.message ?? err) });
  }
};
