// Token Launch Radar — reads the sealed DefiLlama snapshot, finds every protocol that
// records no token and is not a wrapped/staked/bridged/CEX product, values a hypothetical
// launch from token-bearing peers in the same snapshot, and writes board.json, data.js,
// dashboard/, screenshots/ and dossier.json. Node standard library only, deterministic.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';

interface Protocol {
  slug: string; name: string; category: string | null; chains: string[];
  tvl_usd: number; change_7d: number | null; mcap_usd: number | null;
  listed_at: string | null; gecko_id: string | null; symbol: string | null;
}
interface Snapshot { as_of: string; source: string; floor_usd: number; protocols: Protocol[]; watchlist: string[]; }

const here = fileURLToPath(new URL('.', import.meta.url));
const arg = (name: string, fallback: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0 && process.argv[i + 1]) return process.argv[i + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq ? eq.slice(name.length + 3) : fallback;
};
const inputArg = arg('input', '');
const inputFile = inputArg
  ? (inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json'))
  : (existsSync('/input/snapshot.json') ? '/input/snapshot.json' : join(here, 'data', 'snapshot.json'));
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
const snap = JSON.parse(readFileSync(inputFile, 'utf8')) as Snapshot;
const watch = new Set(snap.watchlist);
const asOf = Date.parse(`${snap.as_of}T00:00:00Z`);

// ---------- eligibility: records no token, not a wrapped/staked/bridged/CEX product ----------
const BAD_CATEGORY = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const EXCHANGES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
function eligible(p: Protocol): boolean {
  return p.gecko_id === null && p.symbol === null
    && !(p.category !== null && BAD_CATEGORY.has(p.category))
    && !VERSIONED.test(p.name) && !WRAPPED_WORD.test(p.name)
    && !EXCHANGES.some((e) => p.name.startsWith(e));
}

// ---------- peer multiples: median mcap/TVL of token-bearing protocols, by category ----------
const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2;
};
const peerRatios = new Map<string, number[]>();
const allRatios: number[] = [];
for (const p of snap.protocols) {
  if (p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0) {
    const r = clamp(p.mcap_usd / p.tvl_usd, 0.02, 2.5); // winsorize: one outlier must not set a category
    allRatios.push(r);
    const key = p.category ?? 'Uncategorized';
    peerRatios.set(key, [...(peerRatios.get(key) ?? []), r]);
  }
}
const globalMultiple = median(allRatios);
// Shrink sparse categories toward the global median in log space (weight n/(n+4)).
function categoryMultiple(category: string): { multiple: number; peers: number; raw: number | null } {
  const rs = peerRatios.get(category) ?? [];
  if (rs.length === 0) return { multiple: globalMultiple, peers: 0, raw: null };
  const raw = median(rs);
  const w = rs.length / (rs.length + 4);
  return { multiple: Math.exp(w * Math.log(raw) + (1 - w) * Math.log(globalMultiple)), peers: rs.length, raw };
}
// Category tokenization propensity: share of the category that already records a token,
// shrunk toward the snapshot-wide share. A category that usually tokenizes is likelier to.
const catTotal = new Map<string, number>(); const catToken = new Map<string, number>();
for (const p of snap.protocols) {
  const key = p.category ?? 'Uncategorized';
  catTotal.set(key, (catTotal.get(key) ?? 0) + 1);
  if (p.gecko_id !== null || p.symbol !== null) catToken.set(key, (catToken.get(key) ?? 0) + 1);
}
const overallShare = snap.protocols.filter((p) => p.gecko_id !== null || p.symbol !== null).length / snap.protocols.length;
function propensity(category: string): number {
  const total = catTotal.get(category) ?? 0;
  const token = catToken.get(category) ?? 0;
  return (token + 8 * overallShare) / (total + 8);
}

// ---------- farm plans: concrete, category-shaped, costed, no airdrop promised ----------
const money = (n: number): string =>
  n >= 1e9 ? `$${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `$${(n / 1e3).toFixed(0)}K` : `$${n.toFixed(0)}`;
function coreAction(p: Protocol): string {
  const c = p.category ?? '';
  if (/Risk Curators|Capital Allocator|Yield|Farm|Liquidity Manager|Leveraged/.test(c))
    return `deposit into a ${p.name}-managed vault/market and keep the position open — vault share-days are the metric a curator can snapshot`;
  if (/Dexs/.test(c)) return `swap on ${p.name} weekly and add LP to one deep pool — volume plus LP-days are the two legs most DEX snapshots weight`;
  if (/Lending|CDP|Collateral|Uncollateralized/.test(c))
    return `supply collateral on ${p.name}, borrow a small stablecoin leg against it, and keep utilisation healthy — supplied and borrowed balances both count`;
  if (/RWA|Insurance|OTC/.test(c))
    return `buy and hold a ${p.name} position through its own interface and complete any KYC it asks for — holder-days and verified accounts are the snapshot surface`;
  if (/Derivatives|Options|Basis|Prediction|Interest Rate/.test(c))
    return `trade on ${p.name} in small, real size across several weeks — cumulative volume, open-interest days and maker share are what perps snapshots reward`;
  if (/Restaking|Staking Pool|Governance/.test(c))
    return `stake/restake through ${p.name} and leave it staked — staked balance-days are the cleanest possible snapshot metric`;
  if (/Chain|Payments|Privacy|Indexes|Crypto Card|CeDeFi/.test(c))
    return `use ${p.name} for real transfers/activity on its own rails and keep a working balance there — active-address history is the asset`;
  if (/Stablecoin|Dual-Token|Anchor|Decentralized BTC/.test(c))
    return `mint/hold the ${p.name} asset and use it in one lending or LP venue — circulating holder-days beat a one-day mint`;
  return `use ${p.name}'s core product with real size and keep the position open — sustained usage is the only metric every snapshot can see`;
}
function farmSteps(p: Protocol, rankTier: string): string[] {
  const chain = p.chains[0] ?? 'its main chain';
  const core = rankTier === 'S' || rankTier === 'A' ? '$500–$2,500' : rankTier === 'B' ? '$250–$1,000' : '$50–$500';
  const gas = p.chains.includes('Ethereum') ? 'budget $30–$80 of gas if you farm it on Ethereum, far less on its L2s' : 'gas on its home chain should stay under $10 for the whole campaign';
  return [
    `Start on ${chain}: bridge a test $25 first, confirm ${p.name} credits your wallet, then size up — never send the full amount to an untested route.`,
    `Core position: ${coreAction(p)}. Sensible size for this rank: ${core} (or 0.5–2% of your farming bankroll, whichever is smaller).`,
    `Cadence: one real interaction per week for 8–12 weeks beats one big day — most snapshots weight distinct weeks and position-days; ${gas}.`,
    `Breadth: repeat a small version on a second chain it supports (${p.chains.slice(0, 3).join(', ') || chain}) and try each product surface once (deposit, withdraw, claim) so no usage leg is zero.`,
    `Identity hygiene: one wallet, one human pattern — no sybil clusters, no wash volume; clusters are the first thing filtered and can zero the whole position.`,
    `Review monthly: if TVL falls >30% from the snapshot's ${money(p.tvl_usd)} or the team rules out a token, unwind to stables; nothing here promises an airdrop — size as if the yield alone must justify it.`,
  ];
}

// ---------- score every eligible protocol ----------
interface Row {
  slug: string; name: string; category: string; chains: string[]; tvl: number;
  change7d: number | null; listed: string | null; ageYears: number | null;
  multiple: number; peers: number; rawMultiple: number | null; propensity: number;
  momentumF: number; ageF: number; breadthF: number; propensityF: number;
  implied: number; score: number; watchlist: boolean; tier: string; why: string;
  thesis: string; risks: string[]; farm_steps: string[]; rank: number;
}
const rows: Row[] = [];
for (const p of snap.protocols) {
  if (!eligible(p)) continue;
  const category = p.category ?? 'Uncategorized';
  const { multiple, peers, raw } = categoryMultiple(category);
  const prop = propensity(category);
  const momentumF = 1 + clamp(p.change_7d ?? 0, -30, 30) / 100 * 0.35;
  const ageYears = p.listed_at ? Math.max(0, (asOf - Date.parse(`${p.listed_at}T00:00:00Z`)) / (365.25 * 864e5)) : null;
  const ageF = ageYears === null ? 0.96 : 0.90 + 0.10 * (1 - Math.exp(-ageYears / 1.5));
  const breadthF = 0.94 + 0.06 * Math.min(p.chains.length, 8) / 8;
  const propensityF = 0.90 + 0.20 * prop;
  const implied = Math.max(1, Math.round(p.tvl_usd * multiple * momentumF * ageF * breadthF * propensityF));
  const tvlScore = clamp((Math.log10(p.tvl_usd) - Math.log10(5e6)) / (Math.log10(3e9) - Math.log10(5e6)), 0, 1) * 45;
  const score = Math.round(clamp(
    tvlScore + clamp(7.5 + (p.change_7d ?? 0) * 0.35, 0, 15)
    + (ageYears === null ? 7 : clamp(ageYears / 3, 0, 1) * 15)
    + Math.min(p.chains.length, 8) / 8 * 10 + Math.min(peers, 10) / 10 * 15, 0, 100));
  rows.push({
    slug: p.slug, name: p.name, category, chains: p.chains, tvl: p.tvl_usd,
    change7d: p.change_7d, listed: p.listed_at, ageYears,
    multiple, peers, rawMultiple: raw, propensity: prop,
    momentumF, ageF, breadthF, propensityF, implied, score,
    watchlist: watch.has(p.slug), tier: 'C', why: '', thesis: '', risks: [], farm_steps: [], rank: 0,
  });
}
rows.sort((a, b) => b.implied - a.implied || b.tvl - a.tvl || (a.slug < b.slug ? -1 : 1));
rows.forEach((r, i) => {
  r.rank = i + 1;
  r.tier = i < 10 ? 'S' : i < 40 ? 'A' : i < 100 ? 'B' : 'C';
  const mom = r.change7d === null ? 'no 7d print' : `${r.change7d >= 0 ? '+' : ''}${r.change7d.toFixed(1)}% in 7d`;
  r.why = `${money(r.tvl)} TVL × ${r.multiple.toFixed(2)}× ${r.category} peer multiple (${r.peers} peers), ${mom}, ${r.chains.length} chain${r.chains.length === 1 ? '' : 's'}${r.watchlist ? ', on the house watchlist' : r.tvl >= snap.floor_usd ? ', above the floor but off the house list' : ', below the $50M floor — early radar'}.`;
  r.thesis = `${r.name} records no token in the snapshot while holding ${money(r.tvl)} of TVL in ${r.category}. `
    + `Token-bearing ${r.category} peers trade at a median ${r.rawMultiple === null ? '—' : `${r.rawMultiple.toFixed(2)}×`} mcap/TVL; `
    + `shrunk toward the snapshot-wide ${globalMultiple.toFixed(2)}× for a ${r.multiple.toFixed(2)}× working multiple. `
    + `${Math.round(r.propensity * 100)}% of its category already records a token, and it has run ${r.ageYears === null ? 'an unreported span' : `${r.ageYears.toFixed(1)} years`} without one — the profile launches are usually priced from.`;
  r.risks = [
    'DefiLlama recording no token is not proof none exists — verify before sizing.',
    r.peers < 3 ? `Only ${r.peers} token-bearing peer(s) in ${r.category}: the multiple is mostly the global median, so treat the value as a wide band.` : `Multiple rests on ${r.peers} peers; a category repricing moves this value one-for-one.`,
    (r.change7d ?? 0) < -10 ? `TVL fell ${Math.abs(r.change7d!).toFixed(1)}% in 7 days — momentum adjustment already haircuts it, but a continuing bleed voids the thesis.` : 'TVL can be mercenary: if incentives stop, the base this value multiplies can leave in a week.',
    'No airdrop is promised by anyone; farm only where the underlying yield/activity is acceptable on its own.',
  ];
  r.farm_steps = farmSteps(snap.protocols.find((p) => p.slug === r.slug)!, r.tier);
});

// ---------- write outputs ----------
const missing = snap.watchlist.filter((s) => !rows.some((r) => r.slug === s));
if (rows.length < 100 || missing.length > 0) throw new Error(`board invalid: ${rows.length} rows, missing watchlist ${missing.join(',')}`);
mkdirSync(out, { recursive: true });
const board = rows.map((r) => ({
  slug: r.slug, name: r.name, rank: r.rank, implied_value_usd: r.implied, farm_steps: r.farm_steps,
  category: r.category, tvl_usd: r.tvl, change_7d: r.change7d, score: r.score, tier: r.tier, watchlist: r.watchlist,
}));
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ as_of: snap.as_of, model: 'category peer mcap/TVL median (winsorized, shrunk) x TVL x momentum/age/breadth/propensity', rows: board }, null, 1)}\n`);
const catStats = [...peerRatios.entries()]
  .map(([category, rs]) => ({ category, peers: rs.length, raw: median(rs), multiple: categoryMultiple(category).multiple }))
  .sort((a, b) => b.multiple - a.multiple || (a.category < b.category ? -1 : 1));
const radar = {
  asOf: snap.as_of, floorUsd: snap.floor_usd, universe: snap.protocols.length,
  watchlistSize: snap.watchlist.length, globalMultiple, boardSize: rows.length,
  totalImplied: rows.reduce((n, r) => n + r.implied, 0),
  totalTvl: rows.reduce((n, r) => n + r.tvl, 0),
  liveTokenCount: snap.protocols.filter((p) => p.gecko_id !== null || p.symbol !== null).length,
  categories: catStats, rows,
};
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify(radar)};\n`);
function copyDir(from: string, to: string): number {
  mkdirSync(to, { recursive: true });
  let n = 0;
  for (const name of readdirSync(from).sort()) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (statSync(path).isFile()) { copyFileSync(path, join(to, name)); n++; }
  }
  return n;
}
const dashFiles = copyDir(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyDir(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots < 3) throw new Error(`screenshots/ holds ${shots} images, need 3`);
writeFileSync(join(out, 'dossier.json'), buildDossier(out, {
  text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 },
}));
process.stdout.write(`token radar: ${rows.length} pre-token rows (${snap.watchlist.length} watchlist covered), top ${rows[0]!.name} ${money(rows[0]!.implied)}; wrote board.json, data.js, dashboard (${dashFiles} files), screenshots (${shots}), dossier.json to ${out}\n`);
