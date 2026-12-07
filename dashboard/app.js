'use strict';
/* Token Launch Radar front end: renders window.RADAR (written by main.ts from the sealed
   snapshot). No network, no framework — filters, sorting and the detail view are all local. */
const D = window.RADAR;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => n >= 1e9 ? '$' + (n / 1e9).toFixed(2) + 'B'
  : n >= 1e6 ? '$' + (n / 1e6).toFixed(1) + 'M'
  : n >= 1e3 ? '$' + (n / 1e3).toFixed(0) + 'K' : '$' + n.toFixed(0);
const pct = (n) => (n === null ? '—' : (n >= 0 ? '+' : '') + n.toFixed(1) + '%');
const fx = (n) => '×' + n.toFixed(3);

const state = { q: '', category: 'all', chain: 'all', band: 'all', tier: 'all', watch: false,
  sortKey: 'rank', sortDir: 1, selected: D.rows[0].slug };

/* ---------- header, KPIs, methodology strip ---------- */
$('snapshotMeta').innerHTML =
  'sealed snapshot <b>' + esc(D.asOf) + '</b><br>' + D.universe + ' protocols ≥ $5M TVL · floor ' + money(D.floorUsd);
const kpis = [
  [String(D.boardSize), 'pre-token protocols ranked', 'hot'],
  [D.watchlistSize + ' / ' + D.watchlistSize, 'house watchlist covered', 'gold'],
  [money(D.totalImplied), 'aggregate implied launch value', ''],
  [money(D.totalTvl), 'TVL behind the board', ''],
  [D.globalMultiple.toFixed(2) + '×', 'global peer mcap / TVL median', ''],
  [String(D.liveTokenCount), 'already record a token (set aside)', ''],
];
$('kpis').innerHTML = kpis.map(([v, l, cls]) =>
  '<div class="kpi ' + cls + '"><div class="v">' + esc(v) + '</div><div class="l">' + esc(l) + '</div></div>').join('');
const topCats = D.categories.slice(0, 6);
const maxMult = Math.max(...topCats.map((c) => c.multiple));
$('method').innerHTML =
  '<b>Value model.</b> <span class="formula">implied = TVL × category peer multiple × momentum × age × breadth × propensity</span> — ' +
  'the multiple is the median mcap/TVL of token-bearing protocols in the same category of this snapshot ' +
  '(winsorized 0.02–2.5×, shrunk toward the ' + D.globalMultiple.toFixed(2) + '× global median when peers are few). ' +
  'Momentum damps the 7-day TVL change to ±10.5%; age rewards protocols that have run longer with no token; ' +
  'propensity is the share of the category that already tokenized. Every input is shown per protocol on the right.' +
  '<div class="multbars">' + topCats.map((c) =>
    '<span class="multbar">' + esc(c.category) + ' ' + c.multiple.toFixed(2) + '× (' + c.peers + ' peers)' +
    '<i style="width:' + Math.max(14, Math.round(c.multiple / maxMult * 110)) + 'px"></i></span>').join('') + '</div>';

/* ---------- filter options ---------- */
function fillSelect(id, values, allLabel) {
  $(id).innerHTML = '<option value="all">' + allLabel + '</option>' +
    values.map((v) => '<option value="' + esc(v) + '">' + esc(v) + '</option>').join('');
}
fillSelect('fCategory', [...new Set(D.rows.map((r) => r.category))].sort(), 'All categories');
const chainCounts = {};
for (const r of D.rows) for (const c of r.chains) chainCounts[c] = (chainCounts[c] || 0) + 1;
fillSelect('fChain', Object.keys(chainCounts).sort((a, b) => chainCounts[b] - chainCounts[a] || (a < b ? -1 : 1)), 'All chains');

/* ---------- board ---------- */
const COLUMNS = [
  ['rank', '#'], ['name', 'Protocol'], ['tvl', 'TVL'], ['change7d', '7d'],
  ['implied', 'Implied value'], ['multiple', 'Peer ×'], ['score', 'Score'], ['tier', 'Tier'],
];
function head() {
  $('headRow').innerHTML = COLUMNS.map(([key, label]) =>
    '<th data-key="' + key + '">' + label +
    (state.sortKey === key ? ' <span class="arrow">' + (state.sortDir === 1 ? '▲' : '▼') + '</span>' : '') + '</th>').join('');
  for (const th of document.querySelectorAll('#headRow th')) {
    th.addEventListener('click', () => {
      const key = th.dataset.key;
      if (state.sortKey === key) state.sortDir *= -1;
      else { state.sortKey = key; state.sortDir = key === 'name' || key === 'rank' ? 1 : -1; }
      render();
    });
  }
}
function inBand(r) {
  if (state.band === 'mega') return r.tvl >= 5e8;
  if (state.band === 'large') return r.tvl >= 1e8 && r.tvl < 5e8;
  if (state.band === 'mid') return r.tvl >= 5e7 && r.tvl < 1e8;
  if (state.band === 'early') return r.tvl < 5e7;
  return true;
}
function visible() {
  const q = state.q.trim().toLowerCase();
  const rows = D.rows.filter((r) =>
    (state.category === 'all' || r.category === state.category) &&
    (state.chain === 'all' || r.chains.includes(state.chain)) &&
    (state.tier === 'all' || r.tier === state.tier) &&
    (!state.watch || r.watchlist) && inBand(r) &&
    (!q || (r.name + ' ' + r.slug + ' ' + r.category + ' ' + r.chains.join(' ')).toLowerCase().includes(q)));
  const key = state.sortKey;
  rows.sort((a, b) => {
    let d;
    if (key === 'name') d = a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
    else if (key === 'tier') d = 'SABC'.indexOf(a.tier) - 'SABC'.indexOf(b.tier);
    else d = (a[key] ?? -Infinity) - (b[key] ?? -Infinity);
    return d * state.sortDir || a.rank - b.rank;
  });
  return rows;
}
function momCell(r) {
  if (r.change7d === null) return '<span class="dim">—</span>';
  const w = Math.min(100, Math.abs(r.change7d) / 15 * 100);
  const color = r.change7d >= 0 ? 'var(--green)' : 'var(--red)';
  const left = r.change7d >= 0 ? 50 : 50 - w / 2;
  return '<span class="mom"><span class="' + (r.change7d >= 0 ? 'pos' : 'neg') + '">' + pct(r.change7d) + '</span>' +
    '<span class="bar"><i style="left:' + left + '%;width:' + (w / 2) + '%;background:' + color + '"></i></span></span>';
}
function render() {
  head();
  const rows = visible();
  $('count').innerHTML = 'showing <b>' + rows.length + '</b> of ' + D.boardSize + ' protocols';
  $('empty').hidden = rows.length > 0;
  $('tbody').innerHTML = rows.map((r) =>
    '<tr data-slug="' + esc(r.slug) + '" class="' + (r.rank <= 3 ? 'top3 ' : '') + (r.slug === state.selected ? 'sel' : '') + '">' +
    '<td class="rank">' + r.rank + '</td>' +
    '<td><span class="pname">' + esc(r.name) + '</span> ' +
      (r.watchlist ? '<span class="badge watch">WATCHLIST</span>'
        : r.tvl >= D.floorUsd ? '<span class="badge early">OFF-LIST</span>' : '<span class="badge early">EARLY</span>') +
      '<div class="psub">' + esc(r.category) + ' · ' + esc(r.chains.slice(0, 3).join(', ')) +
      (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '') + '</div></td>' +
    '<td>' + money(r.tvl) + '</td><td>' + momCell(r) + '</td>' +
    '<td class="implied">' + money(r.implied) + '</td>' +
    '<td>' + r.multiple.toFixed(2) + '×</td>' +
    '<td><span class="scorebar"><i style="width:' + r.score + '%"></i></span>' + r.score + '</td>' +
    '<td><span class="tier ' + r.tier + '">' + r.tier + '</span></td></tr>').join('');
  for (const tr of document.querySelectorAll('#tbody tr')) {
    tr.addEventListener('click', () => { state.selected = tr.dataset.slug; render(); $('detail').scrollTop = 0; });
  }
  renderDetail();
}

/* ---------- detail view ---------- */
function renderDetail() {
  const r = D.rows.find((x) => x.slug === state.selected) || D.rows[0];
  const kv = [
    ['TVL (snapshot)', money(r.tvl)],
    ['Peer multiple', r.multiple.toFixed(3) + '× · ' + r.peers + ' peers' +
      (r.rawMultiple === null ? ' · global used' : ' · raw ' + r.rawMultiple.toFixed(2) + '×')],
    ['Momentum (7d ' + pct(r.change7d) + ')', fx(r.momentumF)],
    ['Age (' + (r.ageYears === null ? 'unreported' : r.ageYears.toFixed(1) + ' yrs') + ')', fx(r.ageF)],
    ['Chain breadth (' + r.chains.length + ')', fx(r.breadthF)],
    ['Tokenization (' + Math.round(r.propensity * 100) + '% of category)', fx(r.propensityF)],
  ];
  $('detail').innerHTML =
    '<div class="dhead"><div><h2>' + esc(r.name) + '</h2>' +
    '<div class="dsub">#' + r.rank + ' · ' + esc(r.category) + ' · ' +
    (r.watchlist ? 'house watchlist (≥ $50M floor)' : r.tvl >= D.floorUsd ? 'above floor, off house list' : 'early radar (below $50M floor)') + '</div></div>' +
    '<span class="tier ' + r.tier + '">' + r.tier + '</span></div>' +
    '<div class="bigval"><small>Implied launch value (estimate)</small>' + money(r.implied) + '</div>' +
    '<div class="chips">' + r.chains.map((c) => '<span class="chip">' + esc(c) + '</span>').join('') + '</div>' +
    '<h3>Why it ranks here</h3><p>' + esc(r.why) + '</p>' +
    '<h3>Value build-up</h3><table class="kv">' +
    kv.map(([k, v]) => '<tr><td>' + esc(k) + '</td><td>' + esc(v) + '</td></tr>').join('') +
    '<tr class="total"><td>Implied launch value</td><td>' + money(r.implied) + '</td></tr></table>' +
    '<h3>Thesis</h3><p>' + esc(r.thesis) + '</p>' +
    '<h3>Risks</h3><ul class="risks">' + r.risks.map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul>' +
    '<h3>Farm plan — concrete steps</h3><ol>' + r.farm_steps.map((x) => '<li>' + esc(x) + '</li>').join('') + '</ol>';
}

/* ---------- wire controls ---------- */
$('q').addEventListener('input', (e) => { state.q = e.target.value; render(); });
$('fCategory').addEventListener('change', (e) => { state.category = e.target.value; render(); });
$('fChain').addEventListener('change', (e) => { state.chain = e.target.value; render(); });
$('fBand').addEventListener('change', (e) => { state.band = e.target.value; render(); });
$('fTier').addEventListener('change', (e) => { state.tier = e.target.value; render(); });
$('fWatch').addEventListener('change', (e) => { state.watch = e.target.checked; render(); });
$('reset').addEventListener('click', () => {
  Object.assign(state, { q: '', category: 'all', chain: 'all', band: 'all', tier: 'all', watch: false, sortKey: 'rank', sortDir: 1 });
  $('q').value = ''; $('fCategory').value = 'all'; $('fChain').value = 'all';
  $('fBand').value = 'all'; $('fTier').value = 'all'; $('fWatch').checked = false;
  render();
});
render();
