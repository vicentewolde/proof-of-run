# Proof of Run · roadmap

Status of every idea on the list (Dec 13, 2026). ✅ live · 🛠 being built · ⏳ next · 💡 later.

## Before the hackathon video (Dec 16)

| # | Idea | Status |
|---|---|---|
| 1 | Spanish and English (ES/EN switch) | ✅ |
| 2 | Public challenge page to share (`/c/<id>`) with link previews | ✅ |
| 3 | Contract refuses runs that overlap in time | ✅ live (registry v2): the run's span in minutes is a public signal of `run_v2.circom`; registry v2 `CB4FTAS7…6MNM` keeps the spans per challenge and refuses an overlap (error #6). The app warns before proving. Challenges opened before the switch stay on v1 |
| 4 | Notify the witness when a challenge is missed | ✅ in-app inbox: banner "1 challenge to settle as a witness" jumps to the card; witness-only cards tagged |
| 5 | Countdown and reminders ("2 days and 6 km left") | ✅ km left and km per day on each card (amber in the last 24 h); .ics with deadline, evening before and halfway |
| 6 | Finisher badge on chain | ✅ soulbound stamps contract `CDN35M6Y…NCDM`, minted by the judge |
| — | Strava: pick a run, new runs on each challenge | ✅ |
| — | Coach v0: three goals from the last 8 weeks on Strava | ✅ |
| — | Finisher certificate in the style of Verning | ✅ |
| — | Events: races and social runs, invite link, sign-up, attendance stamp | ✅ |
| — | Runner passport (`/p/<address>`) with all stamps | ✅ |
| — | Runner profile on the passport: photo, Strava history import (summary, no GPS), official race results checked against the organizer's page, organizer attestation, anchored on Stellar (stamp kind 5), run photos with EXIF time check | ✅ |

## Betting mechanics

| # | Idea | Status |
|---|---|---|
| 7 | Club pool: missed stakes split among finishers | ✅ (events with a stake per runner) |
| 8 | 1-to-1 duels | ✅ (invite link `/d/<id>`, one escrow per runner, settled by the judge) |
| 9 | Weekly goals that renew, with streaks | ✅ "Repeat for next week" on the latest settled challenge; streak badge (met in a row, ≤ 3 days apart) in the app and passport |
| 10 | Sponsor per kilometre (friends or brands pledge to a cause) | ✅ (panel on `/c/<id>`, escrow per pledge, settled by the judge) |
| 11 | Brand bounties for finishers | ✅ `/b/<id>`: a brand deposits reward × runners into one Trustless Work escrow; the first N finishers are paid in order and the rest goes back to the brand, settled by the judge; bounty stamp (kind 4). Brands post one at `/b/new`, with their logo and colour, and pick the goal: total in the period, in a single run (enforced from the proofs) or a time trial |
| 12 | More goal types: pace, elevation, streak days, early runs, inside a district | ✅ partial: distance, time trial ("5 km in 25:00", the window is the clock) and early bird (05:00–07:30 slot), same circuit. Streak days are #9; elevation and geofence need a new circuit 💡 |
| 13 | Coach as witness | ✅ (any address can be the witness) |

## Connecting the other projects

| # | Idea | Status |
|---|---|---|
| 14 | Verning: race certificates proven without the route | ✅ certificate page, passport, event stamps |
| 15 | AgentPey: an agent that plans, reminds and finds sponsors | ✅ agent API + MCP endpoint: manifest at `/.well-known/run-or-pay.json`, `POST /api/mcp` with read-only tools and `prepare_sponsor` (unsigned tx; the human signs) |
| 16 | AI coach (Claude) on top of coach v0 | ✅ day-by-day plan from weekly totals only (never the route), works without Strava too |

## Anti-cheat and trust

| # | Idea | Status |
|---|---|---|
| 17 | Heart rate inside the proof | ✅ live (registry v2): optional "Pulso mínimo" per challenge (off by default); the circuit checks the average heart rate of the used points, so a file without heart rate cannot meet it; the floor is part of the escrow's terms |
| 18 | Signed watch data (Garmin, Apple) | 💡 |
| 19 | No judge or witness: the contract settles by itself | 💡 |
| 20 | Multi-party trusted setup ceremony | ✅ running on testnet for the v2 key, restarted on the 256-point circuit (Dec 13): phase 1 is PSE's Perpetual Powers of Tau, phase 2 at `/ceremonia`, anyone contributes from the browser (Web Worker, ~15 s with the 45 MB key), the server verifies the whole chain. The app proves with contribution #0 until the close: `node server/ceremony-close.mjs all` applies a future testnet ledger's hash as the beacon, deploys registry v2 with the final key and switches new challenges to it (one command, MIGRATION.md). Close pending |

## Product

| # | Idea | Status |
|---|---|---|
| 21 | Passkeys (Face ID, no extension) | ✅ partial: passkey-derived testnet account via WebAuthn PRF (`web/src/wallet.js`): "Entrar con passkey (Face ID / huella)" creates or signs in, HKDF of the PRF output → ed25519 seed kept only in memory, a normal G account funded with test USDC; every page (app, challenge, event, duel, bounty, ranking) signs through it. Smart wallets with Passkey Kit for mainnet 💡 |
| 22 | Lighter proving key for phones | ✅ live (registry v2): 56,415 constraints vs 77,017, key 44.6 MB vs 79.6 MB, a 10 km proof in ~4.1 s vs ~9.6 s in Node (6.0 s vs 10.2 s in headless Chrome), same 256 points; v2 counts whole decimetres per segment (the sample 10 km run: 10,179 m vs 10,074 m in v1). An earlier 128-point v2 (22 MB) under-counted tight zig-zags and was dropped |
| 23 | Mobile app with Apple Health / Google Fit | ✅ partial: installable PWA ("Instalar app", manifest and icons, iOS home-screen meta) with an offline shell (service worker: cached pages and hashed assets, a "Sin conexión" fallback, `/api` never cached), Web Share for challenge, event and duel links, phone polish at 360–390 px. A wallet on the phone itself: the passkey wallet (#21); Apple Health / Google Fit 💡 |
| 24 | WhatsApp / Telegram bot | ✅ Telegram: [@RunOrPayChileBot](https://t.me/RunOrPayChileBot), link from the app, `/estado` `/pasaporte` `/eventos`, notifications (runs, goals, 48 h / 12 h reminders, witness, sponsors, YES bets, duels, events, stamps). WhatsApp 💡 |
| — | Mi agenda: everything you are in, with dates, what is next and .ics; "Próximo" strip; a top bar to the passport on every page | ✅ |
| — | Agregar a mi wallet: a challenge or event as a ticket asset (RUN11, EVT3) in the runner's wallet | ✅ testnet; the name and icon from stellar.toml need the app on port 443 |
| — | Events on a map (Leaflet + OpenStreetMap, address search with Nominatim), "Cómo llegar" | ✅ |
| 25 | Yield on stakes (Blend) | 💡 |
| 26 | Mainnet with real USDC | 💡 |

## Business ideas

| # | Idea | Status |
|---|---|---|
| 27 | Company wellness programs | ✅ page `/empresas` and flows on existing pieces (events with a pool, sponsor per km, stamps); pilots pending |
| 28 | Health insurance discounts with private proof of activity | ✅ page and flow on existing pieces ("≥ 40 km this month" as a challenge), marked as exploring; pilots pending |
| 29 | Municipalities donate per km run by residents | ✅ page ("Santiago Corre") and flows on existing pieces (public events, sponsor per km, stamps); pilots pending |
| 30 | Ranking | ✅ public ranking by km proven (week / month / all, per event): `/r` and the landing's "Ranking" tab, short addresses only. A private ZK rank (prove you are in the top 10% without revealing your km) stays 💡 |
| 31 | People back a runner and share the win | ✅ "¿Cumplirá?" on `/c/<id>`: YES/NO bets between friends (testnet, play money), one Trustless Work escrow per bet, betting closes at half the window (or 24 h before the deadline), winners get their bet back plus a pro-rata share of the losing side, settled by the judge; card line and Telegram notice |
| 32 | Same engine for bike, swim, steps, gym | ✅ bike and walk/hike (pace limit per sport, Strava types per sport). Swim, steps, gym 💡 |
