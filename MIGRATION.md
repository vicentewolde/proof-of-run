# Switching the app from registry v1 to v2

Registry v2 (`contracts/contracts/run-registry-v2`, circuit `circuits/run_v2.circom`) is deployed on testnet at
`CCSYOBW75U6TJZWBXNEZRVXCPBHJNW3KS2LPV4ONSQBHBFQTLU3XSTOM`, next to v1 (`CDEX6HMZ35POWVDAQH6IDALPEFQNIEPCPOI3FWCMS4JM5WV5GTVKY2UI`).
The app, the server and the judge still use v1. What v2 adds and the measurements are in the README ("v2 (ready,
not switched)").

The first v2 instance (`CDUBP77QSDU5YH2UEZSPF5PBESAUUKWITICW3KSSWVOYUTLCQG4ITQ36`) was for the earlier v2 circuit that
counted whole metres per segment; it only holds e2e challenges and is superseded. The circuit now counts whole
decimetres per segment (the public `meters` and `goal_m` are still metres, so the contract code is unchanged); its key
and verifying key are new, hence the new instance, deployed by `corre-juez` with

```bash
cd contracts && stellar contract build --package run-registry-v2
node -e 'import("../circuits/encode.mjs").then(({encodeVk})=>console.log(JSON.stringify(encodeVk(require("../circuits/build_v2/vkey.json")))))' > /tmp/vk.json
stellar contract deploy --wasm target/wasm32v1-none/release/run_registry_v2.wasm --source-account corre-juez \
  --network testnet -- --vk-file-path /tmp/vk.json
```

## What changes in the interface

| | v1 | v2 |
| --- | --- | --- |
| `open` | `(runner, goal_m, t_start, t_end, vmax10, escrow)` | `(runner, goal_m, t_start, t_end, vmax10, min_hr, escrow)`; `min_hr` 0..255, 0 = no floor |
| `submit` | `(id, commit, meters, proof)` | `(id, commit, meters, start_min, end_min, proof)` |
| `Challenge` | ... | adds `min_hr` |
| new | | `spans(id)`: the `[start_min, end_min)` of every counted run; `Error::Overlaps` = 6 |
| Circuit input | `circuitInput` (`circuits/gpx.mjs`), 256 points, whole metres per segment | `circuitInputV2` (`circuits/gpx_v2.mjs`), 128 points, whole decimetres per segment (public meters stay metres), `minHr`, heart rate per point |
| Public signals | `encodePublic` (7) | `encodePublicV2` (10): commit, meters, startMin, endMin, goal, tStart, tEnd, vmax10, minHr, challenge |
| Prover files | `build/run_js/run.wasm`, `build/run.zkey` (79.6 MB) | `build_v2/run_v2_js/run_v2.wasm`, `build_v2/run_v2.zkey` (22.3 MB) |
| Client | `web/src/registry.js` | `web/src/registry-v2.js` (`openTxV2`, `submitTxV2`, `readChallengeV2`, `readSpansV2`, `explainV2`) |

A proof for one registry never verifies in the other (different keys, different public signals).

## Steps

1. **Proving key: the ceremony's final key.** The single-party `circuits/build_v2/run_v2.zkey` (sha256
   `7ba02fbdb13d45d12c2262a544e9ff9047da051c4bf7d484557b8b305c7b66ad`) is only the ceremony's starting point (#0).
   Close the ceremony (`POST /api/ceremony/beacon` with a testnet ledger closed after the last contribution, README
   "Ceremony"), check it with `node circuits/ceremony-check-final.mjs final.zkey final_vkey.json`, then:
   - copy `DATA_DIR/ceremony/final.zkey` to `circuits/build_v2/run_v2.zkey` and `final.vkey.json` to
     `circuits/build_v2/vkey.json`. Commit the vkey; publish the zkey as a release asset next to `run.zkey` with the
     sha256 that `/api/ceremony` reports, and add its download to "Run it yourself" (it is not in git, like v1's).
   - **Deploy registry v2 again.** Its verifying key is passed to the constructor (`__constructor(env, vk)`) and
     stored with no way to change it, so the deployed `CCSYOBW7…XSTOM` only accepts proofs from the single-party key.
     Regenerate the test fixtures from the new key (`node circuits/fixture-rs-v2.mjs`), run
     `cargo test -p run-registry-v2`, deploy a new instance with the new vk (`encodeVk(vkey.json)`) and use **its**
     id as the v2 id in the steps below; update the README's v2 table. The old v2 instance only holds the e2e
     challenges and can stay as it is.
   - Rerun `node server/e2e-v2.mjs` against the new contract.
2. **Registry constant.** In `web/src/registry.js` set `REGISTRY` to the v2 id and give `openTx` / `submitTx` the v2
   arguments (or re-export them from `registry-v2.js`), add `6: "this run overlaps in time with a run already
   counted"` to `REGISTRY_ERRORS`. Every module that imports `REGISTRY` (`server/server.mjs`, `duels.mjs`,
   `bounties.mjs`, `events.mjs`, `pool.mjs`, `sponsors.mjs`, `stamps.mjs`, `passport.mjs`, the web pages) then reads v2.
   Keep the v1 id as `REGISTRY_V1` for challenges opened before the switch (below).
3. **Server.** `server/server.mjs` serves the prover files: point `/zk/run.wasm` and `/zk/run.zkey` at the v2 files
   (or add `/zk/run_v2.*` and keep the v1 routes for old challenges). In `POST /api/runs` accept and check
   `pub.startMin` / `pub.endMin` (integers, `endMin > startMin`) and pass them to `submitTx`.
4. **Browser prover.** `web/src/main.js` calls `circuitInput(pts, { goal, tStart, tEnd, vmax10, challenge })`: switch
   to `circuitInputV2(pts, { ..., minHr: c.min_hr })` and `encodePublicV2`. Rename the Cache Storage entry
   (`run-or-pay-zk-v1` -> `-v2`) so phones do not keep the old 80 MB key. Before proving, the app can already tell
   the runner "this file has no heart rate" (`averageHr(pts) < c.min_hr`) or "overlaps a run you already counted"
   (`spanMinutes(pts)` against `readSpansV2(id)`), instead of letting the proof or the contract fail.
5. **Opening a challenge.** The form gets an optional "minimum average heart rate" (0 = off); `openTx` sends `min_hr`.
6. **Escrow terms and the judge.** The terms written into the escrow's `engagementId` and compared by
   `escrow/judge.mjs` (`goal_m`, `t_start`, `t_end`, `vmax10`) must also include `min_hr`, or a runner could point a
   challenge without the floor at a stake that promised one. The judge's met check (`c.met`) is unchanged.
7. **Re-prove.** Nothing to migrate on chain: v2 starts with no challenges. Runs already counted in v1 stay in v1.
   A run proven for v1 must be proven again (new wasm and key) to count in a v2 challenge.
8. Run `node circuits/witness-test-v2.mjs`, `cargo test -p run-registry-v2`, `node server/e2e-v2.mjs` and the app's
   own flow (`server/flow.mjs`, `escrow/e2e.mjs`) against v2 before deploying the switch.

## What happens to v1 challenges

They keep working against v1: the v1 contract is not changed or paused, its challenges, counted runs, `met` flags and
stamps stay where they are, and the judge settles their escrows by reading v1. During the transition the server
needs to know which registry a challenge lives in (store `registry` next to each challenge in `server/data`, default
v1 for the existing ones) and route reads, proofs (`run.wasm` / `run.zkey`) and submissions accordingly. Once the
last v1 challenge is settled, the v1 routes and the 80 MB key can go.

## Why not upgrade v1 in place

v1 has no upgrade entry point, and the verifying key, the public signals and the storage layout all change: a new
contract keeps the live demo safe until the switch.
