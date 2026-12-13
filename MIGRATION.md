# Switching the app from registry v1 to v2 (done)

**Status (Dec 13): switched.** New challenges open in registry v2 and are proven with `circuits/run_v2.circom`;
challenges opened before the switch stay in v1 and keep proving with `run.circom` until they are settled. Both
registries are read everywhere (app, judge, bounties, events, duels, pools, sponsors, bets, stamps, tickets,
Telegram, the public pages and the ranking).

| | Registry | Circuit | App ids |
| --- | --- | --- | --- |
| v1 | `CDEX6HMZ35POWVDAQH6IDALPEFQNIEPCPOI3FWCMS4JM5WV5GTVKY2UI` | `run.circom`, 256 points, whole metres | as on chain: 1, 2, … 33 |
| v2 | `CB4FTAS7YDNDCQADSDWQCF2MXYPDFHJF47BDUT2C7LIKHMQS4BBA6MNM` | `run_v2.circom`, 256 points, decimetres, run span, optional heart-rate floor; key = the ceremony's contribution #0 | 1000000 + id on chain: 1000001, 1000002, … |
| v2 final (after the ceremony closes) | deployed by `server/ceremony-close.mjs deploy` | same circuit, the ceremony's final key | 2000000 + id on chain |

Earlier v2 instances (`CDUBP77Q…ITQ36`, whole-metre circuit; `CCSYOBW7…XSTOM`, 128-point decimetre circuit) only hold
e2e challenges and are not read by the app.

## The id scheme

Every registry numbers its challenges 1, 2, 3… on chain, so ids collide across registries. The app gives each
registry a range (`web/src/contracts.js`): **app id = base + id on chain**, base 0 for v1 (so v1 ids, e.g. #11, do
not change), 1000000 for v2, 2000000 for the v2 instance with the final key. `/c/<id>`, `server/data`, stamps
(`refId`), tickets (`RUN1000005`), Telegram and every API use the app id; `registryOf(id)` and `chainId(id)` give the
contract and the id on chain. Only the contract calls and the proof (the circuit's `challenge` input) use the id on
chain. `web/src/registry.js` does the routing: `readChallenge`, `readSpans` and `submitTx` take an app id, `openTx`
opens in the CURRENT registry, and `send` returns the app id for an `open`.

## What was done (the steps this file listed)

1. **Proving key.** v2 went back to 256 points (128 under-counted tight zig-zags), recompiled (56,415 constraints),
   phase 1 is now PSE's Perpetual Powers of Tau (`ppot_0080_17.ptau`), phase 2 the single-party contribution that is
   the ceremony's #0 (`run_v2.zkey`, 44.6 MB, sha256 `1eadd700…`). Registry v2 was deployed with its verifying key
   (`contracts/vk_v2.json`, tx `768b577e…`). The ceremony restarted on the new circuit with that key as #0. The
   final key (beacon) is a separate, single command: see "Closing the ceremony" below.
2. **Registry constants**: `web/src/contracts.js` (`REGISTRIES`, `CURRENT`); `REGISTRY` is the current one,
   `REGISTRY_V1` stays for v1. Error #6 ("this run overlaps in time with a run already counted") is in `REGISTRY_ERRORS`.
3. **Server**: serves `/zk/run.*` (v1) and `/zk/<key>/run.wasm`, `/zk/<key>/run.zkey?v=<sha>` (each v2 registry's own
   key); `GET /api/config` lists the registries and their prover files; `POST /api/runs` checks `startMin`/`endMin`
   for v2 and that the proof's challenge is the id on chain; `GET /api/spans?id=` lists a v2 challenge's counted spans.
4. **Browser prover** (`web/src/main.js`): picks the circuit and key from the challenge's registry, warns before
   proving when the file has no / too low heart rate or overlaps a counted run; Cache Storage `run-or-pay-zk-v2`
   for v2 keys (one per registry key, a stale one is dropped), served by the service worker.
5. **Opening a challenge**: "Pulso mínimo (opcional)" under Advanced in the form, off by default; `openTx` sends `min_hr`.
6. **Escrow terms and the judge**: the engagementId carries `-h<min_hr>` when the floor is on
   (`rop-<goal>-<start>-<end>-<vmax10>-h140-<nonce>`); the server and `escrow/judge.mjs` refuse a challenge whose
   floor differs from the stake's.
7. **Re-prove**: nothing migrated on chain. A run proven for v1 is proven again to count in a v2 challenge.
8. Tested: `witness-test-v2.mjs`, `cargo test -p run-registry-v2` (7), `escrow` `node --test` (6), `server/e2e-v2.mjs`
   on the new contract, `server/flow.mjs met` (v2: a 15 km goal, the same run refused #3, another file of the same
   hours refused #6, a second run meets it, the judge releases) and `server/flow.mjs v1`, all with a fresh friendbot
   account; headless Chrome proving v2 and v1 challenges and the heart-rate and overlap warnings.

## Closing the ceremony and switching to the final key (one command)

```bash
node server/ceremony-close.mjs status              # the chain so far
node server/ceremony-close.mjs all --ahead 60      # announces a FUTURE testnet ledger (~5 min ahead), waits for it,
                                                   # applies its hash as the beacon, checks the final key, deploys
                                                   # registry v2 with it, adds "v2f" to web/src/contracts.js as
                                                   # CURRENT and rebuilds the web app
systemctl --user restart run-or-pay
git add web/src/contracts.js circuits/build_v2/vkey_final.json contracts/vk_v2_final.json && git commit
```

`beacon` and `deploy` also run on their own. The final key is copied to `circuits/build_v2/run_v2_final.zkey` (not in
git; publish it as a release asset with its sha256). Challenges opened in the #0 instance before the switch keep
proving with `run_v2.zkey` against it, the same way v1 challenges keep v1.

## What happens to v1 challenges

They keep working against v1: the v1 contract is not changed or paused, its challenges, counted runs, `met` flags and
stamps stay where they are, the judge settles their escrows by reading v1, and they prove with `run.circom` and the
80 MB `run.zkey`. Once the last v1 challenge is settled, the v1 routes and the 80 MB key can go.

## Why not upgrade v1 in place

v1 has no upgrade entry point, and the verifying key, the public signals and the storage layout all change: a new
contract keeps the live demo safe until the switch.
