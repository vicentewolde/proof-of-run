# Run or Pay

**Put money on your running goal. Prove every run with zero knowledge. Your route never leaves your phone.**

**Live demo (testnet):** https://dell-t3600.taila131c0.ts.net:10000/ · sign in with a passkey (Face ID / fingerprint, works on phones) or [Varial](https://varialwallet.com) (formerly Freighter) on Testnet; the app gives you test USDC.

Built for the [Build Your Bridge hackathon](https://demo.stellarpassport.xyz/hackathons/build-your-bridge-hackathon)
(Stellar Chile, Stellar Türkiye, Rise In). Everything runs on Stellar **testnet**.

## The idea

Commitment contracts work: when people put their own money on a habit, they stick to it far more often
(StepBet reports 73% of players meeting their goal). But today they need a company to hold your money and to see
your GPS tracks to judge you.

Run or Pay removes both:

1. **Commit.** Set a goal ("10 km between Dec 8 and Dec 20"), stake USDC in a
   [Trustless Work](https://www.trustlesswork.com) escrow, and choose where it goes if you fail: a cause, or your
   running club's pool.
2. **Run and prove.** Upload the GPX your watch or Strava exports. Your browser turns it into a Groth16 proof that
   says "this run covered *N* meters inside the challenge window and never went faster than the pace limit"
   without revealing a single GPS point.
3. **Verify on Stellar.** A Soroban contract verifies the proof with the native BN254 host functions, refuses the
   same run twice, adds up the meters and marks the challenge **met**.
4. **Release.** Met: the escrow pays the stake back to the runner. Deadline passed and not met: the stake goes to
   the cause or the pool.

## What works today

| Piece | Status |
| --- | --- |
| ZK circuit (`circuits/run.circom`) | Done: 77,017 constraints, 256 GPS points, Groth16 over BN254 |
| GPX to circuit input (`circuits/gpx.mjs`) | Done, no dependencies, same code in Node and the browser |
| Soroban run registry (`contracts/contracts/run-registry`) | Done, 4 tests, deployed to testnet |
| On-chain verification of a real 10.07 km run | Done ([contract on testnet](https://lab.stellar.org/r/testnet/contract/CDEX6HMZ35POWVDAQH6IDALPEFQNIEPCPOI3FWCMS4JM5WV5GTVKY2UI)) |
| Trustless Work escrow + judge (`escrow/`) | Done: both endings run end to end on testnet (`node e2e.mjs`), 5 judge tests |
| Web app (`web/`) + server (`server/`) | Done: create a challenge in three wallet signatures, test USDC, prove a GPX in the browser (~10 s on a laptop), judge every 30 s; both endings run through the API (`server/flow.mjs`) |
| Strava | Pick a run from Strava; the browser reads it straight from Strava, the server only swaps the OAuth code. New runs show up on each challenge. (Needs `STRAVA_CLIENT_ID` / `STRAVA_CLIENT_SECRET` in `.env`.) |
| Sponsors per km (`server/sponsors.mjs`) | Done: pledge USDC per km to a cause from the challenge page; the judge pays the cause and returns the rest (see below) |
| Back a runner (`server/backers.mjs`) | Done: "¿Cumplirá?", a YES/NO market between friends on the challenge page, one escrow per bet, winners split the losing side pro rata (see below) |
| Countdown and reminders | Done: km left and km per day on each running card; "Add reminders to my calendar" downloads an .ics (deadline, evening before, halfway) made in the browser |
| Witness inbox | Done: a banner when your wallet must settle a missed challenge as witness, and witness-only cards are tagged |
| Weekly goals and streaks | Done: "Repeat for next week" prefills the form from the latest settled challenge; streak of met goals (`web/src/streak.js`) in the app and in `totals.streak` of the passport |
| Duels (`server/duels.mjs`) | Done: "10 km this week, 10 USDC each; whoever misses pays the other", invite link, both stakes settled by the judge (see below) |
| Brand bounties (`server/bounties.mjs`) | Done: "Lucky Run Store pays 5 USDC to each of the first 10 runners who prove 21.1 km", one escrow per bounty, paid in order of completion by the judge (see below) |
| Ranking (`server/ranking.mjs`) | Done: public ranking by km proven at `/r` and in the landing's "Ranking" tab (see below) |
| Telegram bot (`server/telegram.mjs`) | Done: [@RunOrPayChileBot](https://t.me/RunOrPayChileBot) links to your wallet from the app; `/estado`, `/pasaporte`, `/eventos`, and notifications for runs, goals, deadlines, sponsors, duels, events and stamps (see below) |
| Installable app (PWA) | Done: "Instalar app" on Android / desktop Chrome (the browser's install prompt) and a "Compartir → Agregar a pantalla de inicio" hint on iPhone; manifest and icons in `web/public/`. The service worker (`web/public/sw.js`) keeps hashed `/assets/*` cache-first and pages stale-while-revalidate, serves a "Sin conexión" page when offline, never caches `/api/*` or wallet / Stellar traffic, and reuses the proving key the app already keeps in Cache Storage (`run-or-pay-zk-v1`, never stored twice). Share buttons use the phone's share sheet (Web Share API) and copy elsewhere. Proving and signing still need the network and a wallet: on a phone that means passkeys (#21) |
| Passkey wallet (`web/src/wallet.js`) | Done for testnet: "Entrar con passkey (Face ID / huella)", no extension, so the app works on phones; a normal G account whose key is derived from the passkey with WebAuthn PRF (see below). Varial stays the default where it is installed. Smart wallets (Passkey Kit) for real money: later |

Testnet run registry: `CDEX6HMZ35POWVDAQH6IDALPEFQNIEPCPOI3FWCMS4JM5WV5GTVKY2UI` (v2, deployed but not switched on:
`CCSYOBW75U6TJZWBXNEZRVXCPBHJNW3KS2LPV4ONSQBHBFQTLU3XSTOM`, see [v2](#v2-ready-not-switched))

## How the proof works

Private input: up to 256 points of the run, projected to meters around the start, with their timestamps, plus the
meters claimed for each segment. The circuit only accepts a segment's meters if they are:

- **no longer than the straight line** between its two points (`d² ≤ dx² + dy²`), and
- **no faster than the challenge's pace limit** (`10·d ≤ vmax10·dt`), so a car or a bike gains you nothing over
  running at the limit. `circuits/sample-car-cheat.gpx` jogs 3 km and drives 12 km: the file says 15 km, the proof
  can claim only 7.3 km (the time in the car counted at 3:20 min/km).

It also checks that the run starts and ends inside the challenge window and that time only moves forward.

Public signals: a Poseidon commitment to the points (seeded with the challenge id, so a run counts once and for one
challenge), the meters proven, the minimum per run, the window, the pace limit and the challenge id.

The contract rebuilds the public signals from the challenge it stores (window, pace limit, id), so a proof cannot be
replayed in another challenge or window, and a commitment already counted is rejected.

## The escrow and the judge

Each challenge's stake is a Trustless Work **single-release escrow** in USDC:

| Role | Who | Why |
| --- | --- | --- |
| receiver, service provider | the runner | the stake can only ever go back to the runner through a release |
| approver, release signer, platform | the judge service | approves and releases only when the registry says met |
| dispute resolver | the witness (a friend or the club) | after the deadline, sends the stake to the cause or the pool |

The challenge's terms (goal, window, pace limit) are written into the escrow's `engagementId`, and the judge refuses
a registry challenge whose terms differ, so a runner cannot point an easier challenge at the same stake.

`escrow/e2e.mjs` runs both endings on testnet:

- **met**: stake 10 USDC, open the challenge, prove the sample 10 km run, the registry marks it met, the judge
  approves and releases, the runner gets 9.97 USDC back (Trustless Work keeps a 0.3% fee). An easier 1 km challenge
  pointed at the same escrow is refused.
- **fail**: stake 10 USDC on a challenge whose deadline passed, the judge opens a dispute, the witness resolves it
  to the cause, which receives 9.97 USDC.

### Honest limits

- The proof shows what the file says, not that the file is genuine. The pace limit and a human witness (a friend or
  the club, who resolves disputes) are the mitigations.
- The trusted setup (`run.zkey`) is a single-party hackathon setup on top of a local powers-of-tau. The v2 key has an
  open multi-party ceremony running ([Ceremony](#ceremony-open-trusted-setup-for-the-v2-key)), not switched on yet;
  its phase 1 (the powers of tau) is still the local one, not a public ceremony like the Perpetual Powers of Tau.
- The witness is trusted to resolve a failed challenge to the agreed cause or pool. In a club pool the server holds
  that role (the pool resolver key) and splits missed stakes only among runners the registry marks met.
- The live registry (v1) refuses the same file twice, but not two different files that cover the same hours. Registry
  v2 (below, deployed but not switched on yet) refuses overlapping runs per challenge.
- Testnet only.

## v2 (ready, not switched)

A second circuit and registry, deployed to testnet **next to** v1. The app still uses v1; switching is a few
constants plus the new proving key (see [MIGRATION.md](MIGRATION.md)). v1 challenges keep working against v1.

| | v1 (live) | v2 (ready) |
| --- | --- | --- |
| Circuit | `circuits/run.circom` | `circuits/run_v2.circom` |
| GPS points | 256 | 128 |
| Distance per segment | whole metres | whole decimetres (the public total and goal stay in metres) |
| Constraints (circom `--O2`) | 77,017 (75,741 wires) | 28,299 (27,658 wires) |
| Proving key | `run.zkey` 79.6 MB | `run_v2.zkey` 22.3 MB (`circuits/build_v2/`, local, not in git) |
| Proving the sample 10 km run, Node (16 threads) | 9.3 to 10.0 s | 2.2 to 2.3 s |
| Same, headless Chrome (16 threads) | 9.5 to 9.7 s + 0.4 s to load the key | 2.4 s + 0.13 s to load the key (measured with the earlier whole-metre v2, same Node time) |
| Public signals | commit, meters, goal, window, pace limit, challenge | the same plus the run's span in minutes and the heart-rate floor |
| Registry on testnet | `CDEX6HMZ…KY2UI` | [`CCSYOBW75U6TJZWBXNEZRVXCPBHJNW3KS2LPV4ONSQBHBFQTLU3XSTOM`](https://lab.stellar.org/r/testnet/contract/CCSYOBW75U6TJZWBXNEZRVXCPBHJNW3KS2LPV4ONSQBHBFQTLU3XSTOM) |

What v2 adds:

- **No overlapping runs (#3).** The proof makes the run's span public, rounded outwards to whole minutes
  (`startMin` = floor(first point / 60), `endMin` = ceil(last point / 60)), and the circuit ties both to the first
  and last points it actually used (`t = 60·min + r`, `0 ≤ r < 60`, minutes range checked). The registry keeps the
  accepted spans per challenge (`spans(id)`) and refuses a run whose span overlaps one of them (`Error::Overlaps`,
  #6): two different files of the same hours no longer count twice. Only minutes leak, not seconds. Runs closer
  than a minute apart share a minute and the second is refused.
- **Heart-rate floor (#17).** A challenge may set `min_hr` (bpm, 0 = off). The circuit sums the heart rate of the
  used points (0 when the GPX has none) and requires `hrSum ≥ minHr · n`, which is exactly "average rounded down
  ≥ minHr" without a division. A car ride exported without heart rate cannot be proven against a floor. Like the
  rest of the file, the heart rate is what the GPX says: it raises the bar for a casual cheat, not for someone who
  edits the file.
- **Lighter key (#22).** 128 points instead of 256 (the bound "meters ≤ pace limit × time" and "≤ straight line"
  do not depend on N; fewer points only under-count curves). Instead of a 24-bit check on every coordinate, only each
  used segment's `dx`, `dy` is checked to be within ±104 km, which bounds the squares the same way with smaller
  comparators. The commitment packs a point into one field element (`x + 2²⁸·y + 2⁵⁶·t`), 15 points per Poseidon
  instead of 5. Result: about a third of the constraints and a quarter of the key.
- **Decimetres.** v1 counts each segment in whole metres (`d² ≤ dx² + dy²` on coordinates rounded to metres), so
  every segment loses ~0.5 m to rounding down: a real 10.06 km Strava run proved only 9.88 km in v1. v2 projects the
  points to decimetres and claims whole decimetres per segment (`d² ≤ dx² + dy²`, `d ≤ vmax10 · dt`, exact because
  `vmax10` is already decimetres per second), so the loss per segment is ~5 cm. The public total stays in metres,
  `total = ⌊total dm / 10⌋` through a range-checked quotient and remainder (never rounded up), so the contract, the
  server and the goal are unchanged. Provable distance (`circuitInput` / `circuitInputV2`, same files):

  | Run (GPS distance) | v1, 256 pts, metres | earlier v2, 128 pts, metres | v2, 128 pts, decimetres |
  | --- | --- | --- | --- |
  | `circuits/sample-10k.gpx`, six laps of a park (10,200 m) | 10,074 m (−1.24%) | 10,106 m (−0.92%) | **10,156 m (−0.43%)** |
  | synthetic 10 km, gentle curves (amplitude 15 m every 400 m, 10,016 m) | 9,927 m (−0.89%) | 9,944 m (−0.72%) | **9,994 m (−0.22%)** |
  | synthetic 10 km, tight zig-zag (amplitude 40 m every 200 m, 10,020 m) | 9,692 m (−3.27%) | 9,289 m (−7.30%) | 9,332 m (−6.87%) |
  | synthetic 10 km, straight (10,032 m) | 10,032 m | 10,032 m | 10,032 m |

  What is left is the chord of each segment against a curved path: with 128 points a segment of a 10 km run is
  ~80 m, so very tight bends (the zig-zag) still lose more than with v1's 256 points.

Trusted setup, the same single-party way as v1 (now the starting point of the open [ceremony](#ceremony-open-trusted-setup-for-the-v2-key), #20): phase 2 on top of v1's local
powers of tau (`pot17_final.ptau`, 2^17), one contribution with 64 random bytes that were never stored
(`circuits/setup-v2.mjs`), checked with `snarkjs zkey verify` ("ZKey Ok!"). `run_v2.zkey` sha256
`7ba02fbdb13d45d12c2262a544e9ff9047da051c4bf7d484557b8b305c7b66ad` (`run_v2.r1cs` sha256
`34fda79e1df155925a76ce6c318576d58da710ab44d4e380d220b282336c3ee2`).

```bash
cd circuits
circom run_v2.circom --r1cs --wasm --sym --O2 -o build_v2
ln -s ../build/pot17_final.ptau build_v2/pot17_final.ptau
npx snarkjs groth16 setup build_v2/run_v2.r1cs build_v2/pot17_final.ptau build_v2/run_v2_0.zkey
node setup-v2.mjs                      # contribution + build_v2/vkey.json
node witness-test-v2.mjs               # honest run, hr floor, car file, tampered inputs (no key needed)
node fixture-rs-v2.mjs                 # real proofs -> contracts/contracts/run-registry-v2/src/fixture.rs
cd ../contracts && cargo test -p run-registry-v2     # 7 tests, real proofs
cd .. && node server/e2e-v2.mjs        # testnet: two runs accepted, an overlap and a no-HR file refused
```

End to end on testnet (`server/e2e-v2.mjs`, runner `run-corredor`, registry deployed by `corre-juez`):

| Step | Result | Transaction |
| --- | --- | --- |
| Deploy registry v2 (decimetre circuit's verifying key) | ok | [`e927c8c6…`](https://stellar.expert/explorer/testnet/tx/e927c8c672565fd6994fd23f125d877d7b3eabb8488734135d63ec5a9aba51a9) |
| Open challenge 1 (40 km, no floor) | ok | [`5e1e152f…`](https://stellar.expert/explorer/testnet/tx/5e1e152ff9f03b76334711ca543e722518c47716e2b8295dde89c885f0865cea) |
| Run A, 2,993 m, 08:00 | accepted | [`8a64ff16…`](https://stellar.expert/explorer/testnet/tx/8a64ff16aca8b181720ddcd1d42623488e2bc2b4e01680ba0615c6b2dedc96d8) |
| Run B, 2,493 m, 18:00 | accepted | [`b9f4acb7…`](https://stellar.expert/explorer/testnet/tx/b9f4acb7ab0bf0c3bfcc840cd52536fcc10a92b49a241cbe734c621d7480ead2) |
| Run C, another file, 08:10 (overlaps A) | refused, `Error(Contract, #6)` | [`d87fac8f…`](https://stellar.expert/explorer/testnet/tx/d87fac8f978f400e1884df4fd1cc73778b868a123aa67c449043e59c77ea8dbb) |
| Open challenge 2 (floor 140 bpm) | ok | [`421a379a…`](https://stellar.expert/explorer/testnet/tx/421a379a1a4f687bd2ba1fa401bb73535c9468afd1437d4cf2dfd3cccfb98774) |
| A file without heart rate | cannot be proven with the floor; its proof without the floor is refused, `Error(Contract, #4)` | [`f1e6ef7b…`](https://stellar.expert/explorer/testnet/tx/f1e6ef7b5776423fcbd6c50bf18471e1203043793898904f873beaffdd9ca551) |
| A run with heart rate (average 143 bpm) | accepted | [`b9211985…`](https://stellar.expert/explorer/testnet/tx/b9211985c04f3839cd0a997e025f3b7fe394877321171f9bd7d9d06b02f86085) |

(The same files proved 2,945 m and 2,449 m with the earlier whole-metre v2.)

The refused submissions are sent on purpose with a hand-built footprint (simulation would stop them first), so the
refusal is a failed transaction anyone can look up.

## Ceremony: open trusted setup for the v2 key

A Groth16 key is born from secret random numbers; whoever knew them could forge proofs. The public page
**`/ceremonia`** (`/ceremony`) lets anyone add a phase-2 contribution to the v2 key from the browser: **if at least one
person was honest and deleted their randomness, nobody can forge proofs** (roadmap #20).

A contribution (`web/ceremony.html`, `web/src/ceremony.js`, `web/src/ceremony-worker.js`):

1. "Aportar mi aleatoriedad" takes a **turn** (`POST /api/ceremony/lock`): one person at a time, 10 minutes; everyone
   else waits in a queue and sees their position.
2. The browser downloads the latest key (`GET /api/ceremony/latest.zkey`, ~22 MB, progress bar).
3. Entropy: 64 bytes of `crypto.getRandomValues`, the timing and position of mouse/touch/keyboard events and an
   optional phrase, hashed together (SHA-512); snarkjs mixes in its own random bytes too. Nothing is stored.
4. `snarkjs.zKey.contribute(prev, next, name, entropy)` runs in a **Web Worker**, in memory (~5 s in Chrome).
5. The new key is uploaded (`POST /api/ceremony/contribute`, raw body ≤ 30 MB, header `X-Ceremony-Token`), and the page
   shows the contribution hash: "guarda este hash: con él puedes comprobar que tu aporte está en la clave final".

The server's check (`server/ceremony.mjs`, run in a child process, `server/ceremony-check.mjs`, so the server stays
responsive): `snarkjs zkey verify` of the **whole chain** from the zero-contribution key (rebuilt once from
`run_v2.r1cs` and `pot17_final.ptau`, ~70 s on first start) against the circuit and the powers of tau, and that the
upload is **the latest key plus exactly one new contribution** (same transcripts for every earlier one). Random bytes,
an older key or a beacon are refused (HTTP 422) and the turn ends. About 2 s per check.

`DATA_DIR/ceremony/` keeps `0000.zkey` (the single-party v2 key, the starting point), `0001.zkey`, … and
`ceremony.json` (index, name ≤ 40 chars, contribution hash, time, verification result, sha256). Every key is public at
`/api/ceremony/zkey/<n>`, so anyone can repeat the check. `ceremony.json` also records the sha256 of the
`run_v2.r1cs` the chain is for: when the circuit changes (as it did for decimetres), the server moves the old
directory to `DATA_DIR/ceremony-stale-<time>/` on start and begins a new chain from the new `run_v2.zkey`, so no
contribution to an old circuit's key can end up in the final key.

**Closing it.** The admin (`Authorization: Bearer $CEREMONY_ADMIN`, from `.env`) calls `POST /api/ceremony/beacon`
with `{"ledger": <sequence>}`: the server reads that Stellar **testnet ledger's hash** from Horizon, requires the ledger
to have closed **after** the last contribution (nobody could know it while contributing), applies it as a snarkjs
beacon (2^10 iterations), verifies the result and exports the final verification key (`/api/ceremony/final.zkey`,
`/api/ceremony/vkey.json`). After that the ceremony takes no more contributions.

Check a final key yourself (full verification from the r1cs printing every contribution hash and the beacon, then a
real proof checked with the final vkey):

```bash
cd circuits
circom run_v2.circom --r1cs --O2 -o build_v2       # if build_v2/run_v2.r1cs is missing
curl -o final.zkey https://<host>/api/ceremony/final.zkey
curl -o final_vkey.json https://<host>/api/ceremony/vkey.json
node ceremony-check-final.mjs final.zkey final_vkey.json
```

Tested end to end on a test server with headless Chrome: two contributions through the page (1280 px and a 390 px
phone viewport, ~8 s each from the click to "in the chain": download 0.2 s, contribution ~5 s, upload and server check
~2.5 s), random bytes refused, an older key refused, the queue, then the beacon from testnet ledger 6219785 (8 s) and a
10 km proof made with the final key that verifies with the final vkey (and not with the single-party one).

Switching the app to a ceremony key means deploying registry v2 again with the new verifying key: see
[MIGRATION.md](MIGRATION.md).

## Goal types and sports

Same circuit, same contracts: every goal is a choice of time window, distance and pace limit (`web/src/goals.js`).

| Goal type | Window (`t_start` .. `t_end`) | What the proof shows |
|---|---|---|
| Distance | now − 60 s .. the deadline | N km in any number of runs before the deadline |
| Time trial ("5 km in 25:00") | opens when the runner signs (now − 60 s), lasts the target time + 2 min | N km inside that window, so the pace: open it right before you start |
| Early bird | 05:00–07:30 local on the chosen day (tomorrow, the day after, or a date) | N km inside that morning slot |

| Sport | Pace limit (`vmax10`) | Strava types that count |
|---|---|---|
| Run | 5.0 m/s (3:20 min/km) | Run, TrailRun |
| Walk / hike | 2.5 m/s (6:40 min/km) | Walk, Hike |
| Bike | 15 m/s (54 km/h) | Ride, GravelRide, MountainBikeRide |

A time trial faster than 80% of the limit raises `vmax10` (up to a per-sport ceiling: 8.5 m/s running, 4 m/s walking,
25.5 m/s on a bike) or is refused. The server needs windows of at least 10 minutes, stores the sport and the goal type
next to the challenge (checked against the on-chain window, so a label never claims more than the proof), and the app,
the share page, the passport and the Telegram bot label it: "Contrarreloj · 5 km en 25:00", "Madrugador · mañana
05:00–07:30", "Bici". Only GPS points inside the window are proven, so a run that starts a bit early still counts from
the moment the window opens. `node server/flow.mjs tt` runs a "3 km in 20:00" time trial end to end on testnet.
Elevation and "inside a district" goals need a new circuit.

## Sponsors per km

A friend or a brand backs a runner's challenge: "I give 1 USDC per km you run, up to 20 USDC". On the public page of a
challenge (`/c/<id>`) a 3-step diagram ("¿Cómo funciona el patrocinio?") and three reasons ("¿Para qué patrocinar?":
run for a cause, push a friend, a brand that backs runners) explain it. The sponsor picks a rate (0.5, 1, 2 or any
amount from 0.01 to 100 USDC per km), a cap (10, 20, 50 or any whole number from 1 to 1000) and **who gets the money**:
one of the causes (`CAUSES` in `server/server.mjs`: three fictional demo causes with testnet accounts, plus the test
cause), **the runner** (a prize per km), or **another account** (a Run or Pay name, `name*domain` or a G… address,
resolved through `/api/names/resolve`). Then two wallet signatures: create the escrow, deposit the cap. A "Get test
USDC" link does the testnet faucet (friendbot, trustline, XLM→USDC on the DEX).

**The cap is the most the sponsor can end up paying**: 0.50 USDC per km with a 20 USDC cap means that even if the
runner runs 60 km, the sponsor pays at most 20. The whole cap is deposited up front; what is not used comes back. The
beneficiary is paid per km proven **whether or not the goal is met** (7 of 10 km proven: 7 km paid), counted until the
challenge closes (met, or past its deadline).

Each pledge is its own Trustless Work single-release escrow (`sponsorEscrow` in `escrow/tw.mjs`):

| Role | Who |
| --- | --- |
| receiver | the beneficiary: a cause (default: the challenge's cause, else the first one), the runner, or any account with a USDC trustline |
| service provider | the sponsor (where the rest goes back) |
| release signer, platform, dispute resolver | the judge |
| approver | a second judge key, derived from the judge's secret: Trustless Work does not let the dispute resolver open a dispute |

The pledge's terms are in the `engagementId` (`spon-<challengeId>-<micro-USDC per km>-<cap>-<nonce>`), and the
server checks every role and term before it stores a pledge. When the challenge is met or its deadline passes, the
judge loop (`server/sponsors.mjs`) opens a dispute and resolves it with two `distributions`: `min(cap, km proven ×
rate)` (floored to the cent) to the beneficiary, the rest back to the sponsor. Trustless Work keeps 0.3% of each.

API: `POST /api/sponsors {challengeId, sponsor, ratePerKm, cap, note?, beneficiary?: {kind: "cause"|"runner"|"custom", address?}}` (unsigned deploy; `causeAddress` still works), `POST /api/sponsors/fund` (unsigned deposit), `POST /api/sponsors/confirm`
(store it), `GET /api/sponsors?challenge=<id>` (the pledges) and `?challenges=1,2,3` (counts for the app's cards).
On testnet: challenge #17, 15 km in 5 minutes, one 10.07 km run proven, a sponsor at 1 USDC/km up to 20. After the deadline the judge settled it: 10.07 USDC to the cause and 9.93 back to
the sponsor (they received 10.04 and 9.90 after the 0.3% fee; resolve tx `ad464b1e…`). Tests: `node --test server/sponsors.test.mjs`.

## Back a runner ("¿Cumplirá?")

A small yes/no market on one challenge, between friends. **Testnet, play money: a game between friends.** On the
public page `/c/<id>`, anyone puts 1, 5 or 10 USDC on **YES** (the runner meets the goal) or **NO**. The panel shows
both pools as a bar, what 1 USDC on each side pays if it wins ("SÍ 12 USDC · paga ~1,4"), and a preview for your bet
("Si cumple, tus 5 USDC vuelven como ~6,3 USDC"). Two Varial signatures: create your escrow, deposit. The runner may
back themselves (YES) but never bet NO on themselves (refused by the server and greyed out on the page).

**Betting closes** halfway through the challenge's window, or 24 h before the deadline if that comes first (a week:
after 3.5 days; 36 h: 12 h in). For windows of 24 h or less only the half-window rule applies, or betting would close
before it opens. The page says when.

Each bet is its own Trustless Work single-release escrow (`betEscrow` in `escrow/tw.mjs`), engagementId
`bet-<challengeId>-<yes|no>-<amount in cents>-<nonce>` (the nonce is when the server prepared it, so a bet prepared
after the close is refused):

| Role | Who |
| --- | --- |
| receiver, service provider | the bettor |
| release signer, platform, dispute resolver | the judge |
| approver | the second judge key also used by sponsors, duels and bounties (Trustless Work refuses a dispute opened by the dispute resolver) |

**Settlement**, by the judge loop (`server/backers.mjs`), once the challenge is met (YES wins) or its deadline has
passed by a minute (NO wins):

- every winning bet is approved and released back to its bettor;
- every losing bet is disputed and resolved with one distribution per winner, pro rata to what each winner bet
  (floored to the cent; the leftover goes to the largest winner);
- if nobody bet on the winning side, every losing bet is released back (a refund);
- the set of bets is frozen at the first settlement: a bet confirmed later just goes back.

So with 3 USDC on YES and 2 on NO, if the runner makes it, every 1 USDC on YES pays 1.67 (5 / 3). No fee beyond
Trustless Work's 0.3%. After settlement the panel says "Ganó SÍ: cada 1 USDC pagó 1,7" and each bet shows
Won / Lost / Refunded with its transaction. The app's challenge card shows "Apuestas: 12 USDC en SÍ · 5 en NO", and the
Telegram bot tells the runner when someone bets YES on them ("🙌 GDVX…NJZ6 apostó 3 USDC a que cumples #27").

API: `POST /api/bets {challengeId, bettor, side, amount}` (unsigned deploy), `POST /api/bets/fund {contractId, bettor}`
(unsigned deposit), `POST /api/bets/confirm {contractId}` (store it), `GET /api/bets?challenge=<id>` (pools, `pays`
per side, `closesAt`, `open`, the bets and, once settled, the result) and `?challenges=1,2,3` (pools per challenge,
for the cards), and `?bettor=<G…>`: every bet of one account with both pools, `ifYes` / `ifNo` / `now` (what it would
pay back if the challenge ended now: the bet plus its pro-rata share of the losing side, from the real pools), its
status and, once settled, `final` (what it paid). Bets live in `DATA_DIR/backers.json`. Tests: `node --test server/backers.test.mjs`.

**Bettors see their bets**, Run or Pay users or not: after betting, `/c/<id>` shows "Tu apuesta: 5 USDC al SÍ · si
termina así ganarías ~6,3 USDC" (also on later visits from the same browser or wallet), where the money is (their own
escrow, linked on Stellar Expert) and a link to "Mis apuestas" on their passport `/p/<address>#apuestas`.

On testnet: challenge #27, 1 km in a 12-minute window (betting closed after 6 minutes). run-testigo bet YES 3 USDC,
run-club bet NO 2 USDC, and the runner's NO bet on themselves was refused. A 1.02 km run was proven, so YES won. After
the deadline one settlement pass released the YES bet (approve `686c19b3…`, release `08e7382e…`: 2.991 USDC to
run-testigo) and disputed and resolved the NO bet to the winner (dispute `e29c8894…`, resolve `99149664…`: 1.994 USDC
to run-testigo). run-testigo ended +4.985 USDC (5 minus 0.3%) and run-club got nothing back.

## Names

"vicente" instead of `GDVX…NJZ6`, on the challenge page, the passport, duels and events (`web/src/names.js` fills them
in; the full address stays on hover). The owner of an account picks a name on their passport (`/p/<address>`, "Elige
tu nombre"), proving the account is theirs SEP-10 style: the server hands out a challenge transaction (testnet, source
the judge account with sequence number 0 so it can never be submitted, one `manageData` op whose source is the
address, 5-minute time bounds, signed by the server), the wallet signs it (Varial or passkey), and the server checks
both signatures, the time bounds and that the nonce was not used before. Names: a–z 0–9 . _ -, 3 to 20, unique.

| Route | What |
| --- | --- |
| `GET /api/names/<G…>` | `{ address, name, source, federation }` or 404 (`source`: `runorpay`, or `agentpey` via its `/federation?type=id`, cached 10 min) |
| `GET /api/names?addresses=G1,G2` | the names of up to 60 accounts at once |
| `GET /api/names/resolve?q=` | a Run or Pay name, `name*domain` (SEP-2: `stellar.toml` → `FEDERATION_SERVER` → `?q=…&type=name`) or a G… → `{ address, name, source }` or 404 |
| `GET /api/names/challenge?address=G…` | `{ xdr, expires }` to sign |
| `POST /api/names {address, name, xdr}` | claim or change the name |
| `GET /.well-known/stellar.toml`, `GET /federation` | SEP-1 / SEP-2 for `name*<host>` |

Stored in `DATA_DIR/names.json`. Tests: `node --test server/names.test.mjs`.

## Runner profile: photo, Strava history, official results, run photos

The passport `/p/<address>` is also the runner's profile (`web/src/passport-runner.js`, `server/runner.mjs`). Only the
account's own wallet can write: the first write signs a challenge (the names one, never submitted) and gets a 30-minute
session (`server/owner.mjs`).

- **Profile photo**: picked, cropped square and resized to 512 px in the browser, stored by the server.
- **Strava history** ("Importar mi historial de Strava"): the browser pages through every past activity (200 per
  request, counting requests against Strava's 100 per 15 minutes; it waits and resumes, even after closing the tab) and
  sends a summary only: date, sport, distance, moving time, elevation, race flag, and best efforts for up to 40 races.
  No GPS, no polylines. Shown as km per year, totals, races and PRs, labelled "Importado de Strava (no probado con ZK)".
- **Official results** ("registros oficiales"): race, date, distance, chip time, bib and the organizer's results URL. The
  server fetches the page behind an SSRF guard (`server/safe-fetch.mjs`: http/https on 80/443, every DNS answer public,
  connects to the checked IP, 3 redirects, 8 s, 3 MB), keeps its sha256 and fetch time, and looks for the runner's name
  and time on the same row (`server/match.mjs`). Status: verified automatically, link saved and pending (many results
  sites are JavaScript apps), or verified by an organizer. Known organizers are listed in `DATA_DIR/organizers.json`
  (seeded with a demo organizer, testnet key `rop-organizador-demo`); one confirms or rejects by signing a challenge
  whose nonce names the result and its commitment. Once verified, the judge anchors the commitment (sha256 of a
  canonical JSON of race, date, distance, time, bib, URL, page hash, fetch time, owner) in a memo-hash transaction and
  mints a soulbound stamp of kind 5 whose `ref_id` is the commitment's first 48 bits. Each result has a proof link
  `/p/<address>#r-<id>` with what was checked, when, how, and the on-chain anchor.
- **Run photos**: on a challenge with a proven run (≤ 12, ≤ 1.5 MB each). EXIF is read in the browser (time taken,
  whether GPS was there) and compared with the challenge window; the image is re-encoded through a canvas and the server
  strips any metadata segment again, so no coordinates are published; the sha256 of the original is kept.
  `GET /api/photos?challenge=<id>` feeds the strip on `/c/<id>`.

## Finding your way: top bar, Mi agenda, tickets in the wallet

- **Navigation.** The app's nav has *Mi agenda*, *Mi pasaporte*, *Bounties de marcas* and *Ranking*; the profile's name
  and avatar open the passport. Every other page (`/c`, `/p`, `/d`, `/e`, `/b`, `/r`, `/ceremonia`, `/empresas`) has a
  slim bar under the header (`web/src/topbar.js`): "← Run or Pay", Ranking, and, when the browser already has a wallet
  (`W.restore()`, no prompt), *Mi agenda* and *Mi pasaporte*.
- **Mi agenda** (`web/src/agenda.js`): everything the address is in, from the APIs that already exist: its challenges
  (as runner or witness), events (organized or joined), duels, bets (`GET /api/bets?bettor=`), sponsorships given
  (`GET /api/sponsors?sponsor=`) and bounties (joined, or posted as a brand). Sorted by what is due first, with the
  status, what comes next ("faltan 2 días y 6 km"), a link to each page and *Agregar al calendario* (an .ics made in the
  browser, for one item or all). The next three show as a *Próximo* strip at the top of the home.
- **Agregar a mi wallet** (`server/tickets.mjs`, `web/src/ticket-app.js`), testnet only: a challenge or an event as a
  ticket in the runner's own wallet. Each one is a classic Stellar asset, `RUN<id>` for a challenge (`RUN11`) and
  `EVT<id>` for an event (`EVT3`), issued by a key derived from the judge's secret (like the sponsors' approver), whose
  `home_domain` is this server's host. The runner signs ONE transaction: `changeTrust` (limit 1) plus a payment of 1
  unit from the issuer; the server checks it is exactly the transaction it prepared (same hash), adds the issuer's
  signature and submits it. Only the runner of a challenge, or the organizer / an attendee of an event, can get one.
  `/.well-known/stellar.toml` lists every ticket under `[[CURRENCIES]]` with a name ("Run or Pay · 70 km · 14–20 dic"),
  a description and the app's icon. **Reserve:** each trustline keeps **0.5 XLM** of the runner's balance locked (Stellar's
  base reserve) until the trustline is removed; the server checks there is room first. **Limit:** wallets read the
  stellar.toml at `https://<home_domain>/.well-known/stellar.toml`, on port 443 and with no port in the domain; this
  demo is served on `:10000` (Tailscale Funnel), so until the app answers on 443 (or `TICKET_HOME_DOMAIN` names a host
  that serves the same file) a wallet shows the asset by its code (`RUN11`) and issuer, without the name and the icon.
  LOBSTR has no testnet; on testnet the ticket shows in Varial and on stellar.expert.
- **The event's place on a map** (`web/src/place-map.js`): in *New event*, search an address (Nominatim: 600 ms
  debounce, `accept-language`, at most one request per second, answers cached, the browser's Referer identifies the
  site) or tap the map to drop a pin (Leaflet, bundled, loaded only when a map is shown, OpenStreetMap tiles). Stored as
  `geo: { lat, lon, address }` (`checkGeo` in `server/events.mjs`); the event page shows a small map with the pin, the
  address, *Abrir en Google Maps* and *Cómo llegar*. The service worker only handles same-origin requests, so tiles and
  Nominatim go straight to the network.
- **A busy server.** GETs to the API are retried once after 1.5 s on 502/503/504 or a dropped connection, and the error
  says the server did not answer in time instead of "HTTP 502" (`web/src/net.js`); POSTs are never retried (a proof or a
  signed transaction may have gone through). The service worker never caches `/api` and keeps only 200 HTML pages.

## Sharing

`web/src/social.js` `shareSheet({ url, title, text, story })`: WhatsApp, Telegram, X, Facebook, LinkedIn, copy link,
the phone's share menu, and "Historia de Instagram": a 1080×1920 PNG drawn on a canvas in the certificate's style
(goal, km, progress, runner name, the link and its QR code from `web/src/qr.js`, no dependency), shared as a file on
phones and downloaded on desktop. Used on `/c/<id>`, the passport, duels and events.

## Club pools

An event (a race or a social run shared by invite link) can carry a stake: the organizer picks 5, 10 or 20 USDC per
runner when creating it (`stake` on `POST /api/events`, 0 to 100 USDC). Each runner who joins signs three times in
Varial:

1. **their own escrow**: a Trustless Work single-release escrow with the runner as receiver, the judge as
   approver and release signer, and the server's pool resolver key (Stellar CLI `corre-pozo`, or `POOL_KEY`) as
   dispute resolver, since Trustless Work does not let the dispute resolver open a dispute
   (`POST /api/events/pool/escrow`);
2. **the deposit** of the stake into it (`POST /api/events/pool/fund`);
3. **the event challenge** in the run registry, pointing at that escrow's contract id (`POST /api/events/join`).
   The server keeps the link between the event and each escrow, so check-in and the app recognize the challenge.

Once the event window closes (plus an hour, so everyone can upload the run), the judge settles the pool on its own:
finishers get their stake back (approve + release), and each missed stake is split equally among the finishers
(the judge disputes, the pool resolver resolves with `distributions`). If nobody finished, every stake goes back to its runner. Attendance stamps
work as in any event. `GET /api/event` shows the pool: stake, runners in, finishers, and each runner's payout
("You got 7.50 USDC: your 5 back + 2.50 from the pool"). The code is in `server/pool.mjs`.

Tested on testnet with two runners at 5 USDC: one proved the run, one did not. After the window the finisher
received 4.985 USDC from their own escrow and 4.985 USDC split from the other one (2 × 5 USDC minus Trustless
Work's 0.3%); the other runner got nothing back.

## Duels

"I challenge you: 10 km this week, 10 USDC each. Whoever misses pays the other." In the app, **New challenge → Duel a
friend** creates runner A's side with the usual three signatures (escrow, stake, registry challenge) and gives an invite
link `/d/<id>?code=…` to send by WhatsApp. Runner B opens it, connects Varial and accepts with three signatures: B's own
challenge and escrow with the same distance, deadline, pace limit and stake (B's window starts when B accepts). The
duel page shows both runners in lanes side by side and, once settled, the result.

Each side is its own Trustless Work single-release escrow (`duelEscrow` in `escrow/tw.mjs`): receiver and service
provider are the runner; release signer, platform and dispute resolver are the judge; the approver is the second judge
key also used by sponsors (Trustless Work refuses a dispute opened by the dispute resolver). No human witness. The
terms are in the `engagementId` (`duel-<duelId>-<goal_m>-<t_start>-<t_end>-<vmax10>-<nonce>`), and the server checks
roles, terms, stake and the registry challenge before storing a side or settling it. The judge loop settles:

| What happened | A's stake | B's stake |
| --- | --- | --- |
| both met | back to A | back to B |
| A met, B missed | back to A | to A |
| both missed | to the cause chosen at creation (default: the test cause) | to the cause |
| nobody accepted | back to A if met, else to the cause | — |

A met side is approved and released at once; a missed side is disputed and resolved one minute after the deadline.
Trustless Work keeps 0.3% of each payout. Duels live in `DATA_DIR/duels.json`.

API: `POST /api/duels` (A's unsigned escrow), `POST /api/duels/accept` (B's, needs the code), `POST /api/duels/fund`,
`POST /api/duels/confirm` (after the registry `open`), `GET /api/duel?id=&code=`, `GET /api/duels?address=`. Tests:
`node --test server/duels.test.mjs`.

## Brand bounties

"Lucky Run Store pays 5 USDC to each of the first 10 runners who prove 21.1 km between Dec 14 and Dec 21." Any wallet
can post one at **`/b/new`** (in the app: *For brands: create a bounty*): brand name, a logo of 1 to 4 characters,
distance, reward, number of paid runners, window and rules, or an event to attach it to (it then takes the event's
distance and window, and the event's attendees count too). Three Varial signatures: the escrow, the deposit of
reward × runners, publish. The public page **`/b/<id>`** shows the brand, the offer, the rules, slots left, the
finishers in order and **Join with Varial**; its link preview reads "Recompensa · 21,1 km · 5 USDC × 10 corredores ·
Lucky Run Store".

Joining costs no stake: one signature opens a registry challenge with the bounty's goal and window and the escrow
string `bounty:<id>` (as events do with `event:<id>`). The runner proves runs in the app as usual; the challenge card
shows the brand, the slots and the runner's place. The order of completion is the moment the server first sees the
challenge met (right after the run lands through `POST /api/runs`, from the judge loop, or when someone opens the page).

One Trustless Work single-release escrow per bounty (`bountyEscrow` in `escrow/tw.mjs`): receiver and service provider
are the brand; release signer, platform and dispute resolver are the judge; the approver is the derived approver key
also used by sponsors and duels (Trustless Work refuses a dispute opened by the dispute resolver). The terms are in the
`engagementId` (`bnty-<id>-<goal_m>-<t_start>-<t_end>-<reward in cents>-<max>-<nonce>`), checked with the roles and the
amount before the bounty opens and before it settles. Settlement, once the window has closed (plus `BOUNTY_GRACE_S`,
1 hour by default):

- the judge reads every participant's challenge one last time, then freezes the plan in `DATA_DIR/bounties.json`;
- the reward goes to each finisher in order of completion, up to the number of paid runners (a finisher with no USDC
  trustline gives the slot to the next one), never more than the escrow's balance;
- the rest goes back to the brand, in the same dispute + resolve (one distribution per finisher plus the brand);
- every finisher gets a bounty stamp (soulbound, kind 4) in their passport.

**Goal modes** (`mode` on `POST /api/bounties`; an event bounty is always `total`):

| Mode | The runner must… | How the judge enforces it |
| --- | --- | --- |
| `total` (Total en el periodo) | add up the distance in the window, any number of runs | the registry challenge is met |
| `single` (En una sola carrera) | run the whole distance in ONE run | the registry adds runs up, so the judge looks at the proofs: `POST /api/runs` refuses a proof shorter than the goal on such a challenge (the proof dialog says so before), every relayed proof's metres (the public signal the contract verified) are kept per participant (`best_m`), and a challenge met over several proofs that did not go through the server is checked against the registry's `RunProven` events (metres per proof, read with the RPC cursor; testnet keeps about a week). Met without a single proof ≥ the goal: not a finisher, never paid |
| `tt` (Contrarreloj) | run X km under a time | each runner opens their own window inside the bounty's when they start ("Empezar mi intento": the clock starts at the signature, `ttTerms`, as the app's time trial), with the pace limit raised for the target (`paceLimit`); proving the distance inside it proves the time. Another attempt once the last clock stopped. `completes()` checks the window's length and that it sits inside the bounty |

**Branding**: the brand's name, a logo (PNG, SVG or JPG up to 300 KB) and an accent colour. The page draws the logo on a
canvas (at most 256 px) and sends only its pixels as PNG (JPEG if too heavy), so an SVG's markup, and any script in
it, never reaches the server; the server accepts only PNG or JPEG bytes (magic numbers, ≤ 130 KB), stores them in
`DATA_DIR/bounty-logos/` and serves them at `GET /api/bounties/logo?id=` with `nosniff` and a sandbox CSP. The logo and
the colour show on the bounty page, its card in the app and the app's list of open bounties.

Trustless Work keeps 0.3% of each payout. API: `POST /api/bounties` (reserve + unsigned escrow), `POST
/api/bounties/fund`, `POST /api/bounties/confirm`, `GET /api/bounties`, `GET /api/bounty?id=`, `POST
/api/bounties/join` (after the registry `open`). Tests: `node --test server/bounties.test.mjs`.

Tested end to end on testnet (Dec 12): a 1 km bounty, 2 USDC × 3, 12-minute window; two runners joined, one proved
a run; the settlement paid her 1.994 USDC (2 minus 0.3%) and sent 3.988 back to the brand in one resolve
([`425a9951…`](https://stellar.expert/explorer/testnet/tx/425a995125b14cb15f05aa683b403060aebe6b99b122116dbe8eb0114749b619)),
and minted her bounty stamp.

## Ranking

`GET /api/ranking?period=week|month|all` ranks runners by km proven on the run registry (from the server's challenges,
the same state the app shows), with goals met and the goal streak (`web/src/streak.js`); `&event=<id>` ranks one
event's attendees and `&bounty=<id>` one bounty's runners. A challenge counts in a period when its window overlaps it.
Only short addresses go out. The landing's live board has a **Ranking** tab (top 10) and the full page is **`/r`**.
Everything is public on Stellar; the route is not. A private rank (prove you are in the top 10% with zero knowledge)
is still on the roadmap.

## AI coach

Coach v0 reads the runner's last 8 weeks on Strava in the browser and suggests three goals (comfortable, push,
stretch). On top of it, **Ask the AI coach for a plan** in the New challenge form sends Claude (Sonnet 5.5, through
the Anthropic Messages API) only aggregated numbers: weekly km for the 8 weeks, runs per week, typical pace, longest
run and days since the last run, plus the three suggested goals and an optional one-line note in the runner's words
("coming back from an injury", "I want to run the Santiago Marathon"). Never GPS, routes, names or addresses: the
server copies just those fields out of the request. Claude answers with a short read of the training, picks one of
the three goals (tap it to fill the form) and a day-by-day plan (run, easy, long, rest, with km and paces from the
runner's typical pace) plus safety tips (10% rule, rest, warning signs). Without Strava it plans from the note and the
goal alone, and says so.

`POST /api/coach/plan` (`server/coach-ai.mjs`) asks for JSON with a strict schema (structured outputs), checks it again
on the server, caches identical requests for 10 minutes and allows 5 plans per IP every 10 minutes. It needs
`ANTHROPIC_API_KEY` in the environment or in `.env`; without it the endpoint returns 503 and the rest of the app works
as before.
## Telegram bot

[@RunOrPayChileBot](https://t.me/RunOrPayChileBot) sends your reminders and results to Telegram. In the app, the
account box has **Connect Telegram**: it asks the server for a one-time code (15 minutes) and opens
`https://t.me/RunOrPayChileBot?start=<code>`; tapping **Start** in Telegram links that chat to the wallet, and the box
turns into "Telegram connected · Disconnect". Linking needs no wallet signature on purpose: the bot only reports
public data (the registry, the escrows, the stamps and this server's public lists) and never signs or moves anything.
It answers in Spanish, or in English when the Telegram app is not in Spanish.

| Command | What it does |
| --- | --- |
| `/estado` (`/status`) | Running challenges: km proven, km left, time left, km per day and the `/c/<id>` link |
| `/pasaporte` (`/passport`) | Totals and the `/p/<address>` link |
| `/eventos` (`/events`) | Your events (organized or joined) with their invite links |
| `/ayuda` (`/help`), `/desvincular` (`/unlink`) | Help; stop the notifications |

Notifications, checked every 60 s: a run proven on your challenge (+X km, Y of Z), goal met, stake back in your
wallet, deadline passed short of the goal, a missed challenge you must settle as witness, reminders 48 h and 12 h
before a deadline with km left ("Te quedan 2 días y 6 km · ~3 km por día"), a new sponsor, someone betting YES on
you, your duel accepted or
settled, a new attendee at your event, and a new stamp. Each is a "fact" with a stable key (`met:12`, `r48:12`…)
kept in a sent-log in `DATA_DIR/telegram.json`, so a restart never sends it twice and linking does not replay old
news (only reminders and witness duty are sent on the first look).

The bot uses long polling (no webhook), so only one process runs it: it is off without `TELEGRAM_BOT_TOKEN` in
`.env`, with `NO_TELEGRAM=1`, and on a `NO_JUDGE=1` test server unless `TELEGRAM_TEST=1`. API:
`POST /api/telegram/link {address}`, `GET /api/telegram/status?address=`, `POST /api/telegram/unlink {address}`. Tests
(Bot API mocked): `node --test server/telegram.test.mjs`.

## AI agents (AgentPey, MCP)

An AI agent, for example an [AgentPey](https://agentpey.com) agent with its own identity and payments on Stellar, can
read a runner's progress, suggest goals and prepare sponsorships. It never holds keys: **every write comes back as an
unsigned transaction that the human signs in their own wallet**. `server/agent.mjs`:

- `GET /.well-known/run-or-pay.json` (also `GET /api/agent`): the manifest: network (testnet), contracts (registry,
  stamps, USDC), the signing rule, every endpoint with a short description and an example request, and the MCP tools.
- `POST /api/mcp`: a small MCP server (JSON-RPC 2.0 over HTTP, JSON responses, no SSE) with `initialize`, `ping`,
  `tools/list` and `tools/call`. Tools:

| Tool | What it returns |
| --- | --- |
| `get_challenge {id}` | The challenge plus a digest: status, km proven / left, days left, km per day needed, `/c/<id>` link |
| `get_passport {address}` | The runner's passport: challenges, streak, stamps on chain |
| `list_events {address}` | Events the address organizes or joined (invite codes left out) |
| `suggest_goal {summary, lang}` | Coach v0 (`web/src/coach.js`, run on the server): three goals from weekly km totals, or from Strava summary activities |
| `prepare_sponsor {challengeId, sponsor, ratePerKm, cap}` | The unsigned Trustless Work deploy of a per-km pledge (the existing `POST /api/sponsors`, called in-process) and the next steps; nothing is signed, sent or stored |

```bash
curl -s -X POST https://<host>/api/mcp -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_challenge","arguments":{"id":11}}}'
```

No auth (read-only, testnet); CORS open; 60 requests a minute per IP, and 10 `prepare_sponsor` calls every 10
minutes. A typical agent loop: `get_challenge` every evening → "6 km and 2 days to go" in the runner's chat;
`suggest_goal` from weekly totals when a challenge ends; a brand's agent calls `prepare_sponsor` and hands the
transaction (or simply the `/c/<id>` link) to a person who signs.

## For organizations

`/empresas` (also `/orgs`, `web/orgs.html`, ES/EN) explains Run or Pay for companies (wellness: a per-km fund for a
cause or matched stakes; the company sees totals, never routes), health insurers (exploring: the insurer learns only
"≥ 40 km this month"), municipalities and clubs ("Santiago Corre": a per-km pledge to a local cause, ranking and
stamps per event) and AI agents, all on pieces that exist today, with what is missing said plainly. No pilots yet;
prices are placeholders. Linked from the landing's "How it works" and footer.

## Passkey wallet

Every page signs through one small module, `web/src/wallet.js`: `available()`, `connect()` → G address, `network()`,
`sign(xdr)` → signed XDR, and `kind` (`"varial"` or `"passkey"`). The app, the challenge page (sponsors, bets), the
event, duel and bounty pages and the ranking all go through it, so every flow works with either wallet.

**Entrar con passkey (Face ID / huella)** sits next to **Conectar Varial** in the landing and in "Try it"; on a phone
or any browser without Varial it is the main button. No extension and no smart contract: the passkey only derives the
key of a normal Stellar account, so the escrows, the registry and Trustless Work see an ordinary G address.

- **Create**: `navigator.credentials.create` with rp "Run or Pay" (id = the site's hostname), a random user handle,
  a discoverable credential (`residentKey: "required"`), `userVerification: "required"` and the PRF extension with a
  fixed 32-byte app salt, `SHA-256("run-or-pay/stellar/v1")`. If the authenticator does not return the PRF output at
  creation, the app asks the same passkey once more with `credentials.get`.
- **Derive**: HKDF-SHA256 of the 32-byte PRF output (salt = the app salt, info `"stellar-ed25519"`) → a 32-byte seed →
  `Keypair.fromRawEd25519Seed`. Same passkey, same salt → same address, on every visit.
- **Fund**: a new account gets friendbot XLM, a USDC trustline and test USDC (50 XLM swapped on the testnet DEX), all
  signed with the derived key right after the one passkey prompt.
- **Sign in**: `credentials.get` with an empty `allowCredentials` (any passkey of this site) and the same salt.
- **Where the key lives**: the seed only in memory (a module variable), never in localStorage. localStorage keeps
  `{ credentialId, address }` to show "Signed in as GD2M…" after a reload; the first signature after that asks for
  the passkey again (Face ID) and re-derives the key. "Salir" forgets the account in this browser; the passkey stays.
- **Honest limits** (also said in the app): testnet only. The key is derived from your passkey on this device and is
  never stored; delete the passkey and the account is gone. Signatures after the unlock do not prompt again until a
  reload. A passkey synced through iCloud Keychain or Google Password Manager should give the same account on your other
  devices (the PRF secret travels with the passkey; not tested across devices yet). For real money the plan is smart wallets (Passkey Kit), where
  the passkey signs each transaction itself and can be rotated.
- **Browser support**: needs WebAuthn PRF: Chrome / Edge 116+ on Android, Windows, macOS and ChromeOS (Google
  Password Manager passkeys), Safari 18+ on iOS / macOS 15 (iCloud Keychain). Firefox and older devices may not
  return PRF: the app detects it (`PublicKeyCredential.getClientCapabilities()` → `extension:prf`, or a missing PRF
  result) and says to use Varial instead. Needs a secure context (https, or localhost).

## Stellar tools used

- **ZK on Soroban**: Groth16 verification with `env.crypto().bn254()` (`g1_msm`, `g1_add`, `pairing_check`).
- **Trustless Work**: single-release escrow; the judge service approves and releases only when the registry says
  met, and the dispute resolver sends the stake to the cause or pool after the deadline.
- Wallet: Varial (formerly Freighter), or a passkey-derived testnet account (WebAuthn PRF, below); Passkey Kit smart wallets are the step for mainnet.

## Run it yourself

Requirements: Node 20+, Rust with the `wasm32v1-none` target, [Stellar CLI](https://developers.stellar.org/docs/tools/cli),
circom 2.2 (only to recompile the circuit).

```bash
# 1. circuit dependencies
cd circuits && npm install

# 2. the proving key (80 MB) is a release asset, not in git
curl -L -o build/run.zkey https://github.com/vicentewolde/run-or-pay/releases/download/v0.1-testnet/run.zkey
sha256sum build/run.zkey   # 640de9a9166677320dfcc8b47a00a372a7b5b345d21f20db8d4aff6ecab3a0f2

# 3. prove the sample 10 km run (about 10 s)
node prove-node.mjs sample-10k.gpx 1

# 4. contract tests (they verify a real proof)
cd ../contracts && cargo test

# 5. the app: build the web, start the server (it reads TW_API_KEY from .env), open http://localhost:8787
cd ../web && npm install && npx vite build && cd ../server && npm install && node server.mjs
#    in another shell, both endings through the HTTP API exactly as the app does them:
node server/flow.mjs

# 6. escrow: judge tests, then both endings on testnet
#    (needs TW_API_KEY in .env and Stellar CLI testnet keys: corre-juez, run-corredor, run-testigo, run-causa)
cd ../escrow && npm install && node --test && node e2e.mjs
```

## Layout

```
circuits/   run.circom (v1) and run_v2.circom, GPX parsing, proving and encoding for Soroban, sample run
contracts/  Soroban workspace: run-registry (v1, live), run-registry-v2 (ready), stamps
escrow/     Trustless Work escrow client, the judge, end-to-end script
web/        the app (Vite, Varial or passkey wallet, snarkjs in the browser)
server/     API that keeps the Trustless Work key, pays proof fees and runs the judge (and settles sponsors), AI coach, agent API + MCP
server/     API that keeps the Trustless Work key, pays proof fees and runs the judge (and settles sponsors, bets, duels, pools and bounties), ranking, AI coach
SPEC.md     plan and decisions (Spanish)
```

## License

Apache 2.0
