# Token Launch Radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/ricardosuu/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/ricardosuu/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token-launch radar built for the make.fun `token-radar-01` bounty. It reads the sealed
DefiLlama snapshot (`/input/snapshot.json` in the grader, `data/snapshot.json` locally),
finds every protocol that **records no token** (`gecko_id` and `symbol` both null) and is
not a wrapped / staked / bridged / CEX product or a versioned re-deployment, ranks them by
implied launch value, and writes a static, offline dashboard: a ranked board, a detail view
per protocol (value build-up, thesis, risks, concrete farm plan), and working filters
(search, category, chain, TVL band, tier, watchlist-only) with sortable columns.

The board covers all 40 protocols on the house watchlist (TVL ≥ $50M) and every smaller
eligible protocol below the floor — the early radar — for 198 ranked rows in total.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
# then open out/dashboard/index.html
```

Node 22 standard library only, no network, deterministic: two runs write identical bytes.
Outputs: `board.json` (ranked rows with `implied_value_usd` and `farm_steps`), `data.js`
(the dashboard's data), `dashboard/`, `screenshots/`, and `dossier.json` via the vendored
`vendor/makefun-board.ts`.

## Methodology

**Implied launch value** is estimated entirely from the snapshot's own figures:

```
implied = TVL × category peer multiple × momentum × age × breadth × propensity
```

- **Category peer multiple** — for token-bearing protocols, `mcap_usd / tvl_usd`; the
  category figure is the median of its peers, each ratio winsorized to [0.02×, 2.5×] so one
  outlier cannot set a category. Sparse categories are shrunk toward the snapshot-wide
  median (≈0.20×) in log space with weight `n/(n+4)`; a category with no token-bearing
  peers uses the global median and says so in the detail view.
- **Momentum** — `1 + clamp(change_7d, −30, +30)/100 × 0.35`: a hot week adds at most
  10.5%, a bleeding one haircuts symmetrically. One week never dominates the ranking.
- **Age** — `0.90 + 0.10 × (1 − e^(−years/1.5))` from `listed_at`: a protocol that has run
  for years with no token is the profile launches are priced from; unknown dates get 0.96.
- **Breadth** — `0.94 + 0.06 × min(chains, 8)/8`: multi-chain presence is distribution a
  launch can monetize.
- **Propensity** — `0.90 + 0.20 × share`, where `share` is the fraction of the category
  that already records a token (shrunk toward the snapshot-wide share): categories that
  usually tokenize are likelier to produce the next launch.

A separate 0–100 **radar score** (log-TVL scale, momentum, age, chain count, peer-sample
confidence) is shown for triage; rank itself is strictly by implied value, ties broken by
TVL then slug, so `implied_value_usd` never rises as rank ascends.

**Farm plans** are category-shaped and concrete: a test-size bridge first, the core
position (vault deposit for curators/allocators, supply+borrow for lending, swap+LP for
DEXs, real-size trading for perps/prediction markets, buy-and-hold for RWA…), a sensible
dollar size by tier, an 8–12 week weekly cadence, gas budgeting, one-wallet sybil hygiene,
and an explicit unwind trigger. Every step is in `board.json` and in the detail view.

## Caveats

- "Records no token" is DefiLlama's record, not proof none exists; a listed protocol may
  have a token its record does not carry. Verify before sizing any position.
- Implied values are estimates from a frozen snapshot, not predictions that a token will
  launch, and no airdrop is promised by anyone. Farm only where the underlying yield or
  activity is acceptable on its own.
- Categories with fewer than three token-bearing peers lean mostly on the global median;
  the detail view flags those values as wide bands.
- TVL can be mercenary and curator/allocator TVL is assets managed for others; the model
  prices the snapshot as it stands, which is the bounty's question, not a valuation opinion.

## Layout

- `main.ts` — eligibility, peer multiples, scoring, farm plans, output writing
- `dashboard/` — `index.html`, `app.css`, `app.js` (no network, no framework)
- `vendor/makefun-board.ts` — make.fun's dossier library, copied unchanged from the kit
- `data/snapshot.json` — local copy of the sealed input for offline runs
- `screenshots/` — board, protocol detail, and filtered views of the dashboard

MIT licensed; see `LICENSE`.
