import * as L from './logic.js';
import * as S from './store.js';
import { loadData } from './data.js';
import { sleeperTeams, refreshSleeper, espnTeams } from './sources.js';
import { readLines } from './ocr.js';
import { teamBadge } from './teams.js';

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (x, d = 1) => (Number.isFinite(x) ? x.toFixed(d) : '–');
const DEFAULT_SLOTS = ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX', 'K', 'DEF', 'BN', 'BN', 'BN', 'BN', 'BN', 'BN'];

const st = { ctx: null, teams: [], teamId: localStorage.getItem('gd.current'), tab: 'teams', rankings: {}, pending: null, sel: {} };
const team = () => st.teams.find((t) => t.id === st.teamId) || st.teams[0] || null;
const P = (id) => st.ctx.players[id];
const week = () => st.ctx.meta.week;

// --- small view helpers -----------------------------------------------------------
function who(id, opts = {}) {
  const p = P(id);
  if (!p) return `<span class="muted">Player not on an NFL team (Sleeper id ${esc(id)})</span>`;
  const m = st.ctx.matchups.players?.[id];
  const inj = p.inj && opts.inj !== false ? ` <span class="tag inj sev${L.injurySeverity(p)}" title="${esc(p.inj_part || '')}">${esc(p.inj)}</span>` : '';
  const label = opts.label !== false && m?.label ? ` <span class="tag ${esc(m.label)}" title="Edge ${esc(m.edge ?? '')}">${esc(m.label)}</span>` : '';
  return `<span class="who">${teamBadge(p.team)}<strong>${esc(p.name)}</strong> <span class="pos">${esc(p.pos)}</span>${inj}${label}</span>`;
}
// Kickoff, opponent and weather (or roof) for the player's game this week.
function gameLine(id) {
  const p = P(id), g = p && st.ctx.matchups.teams?.[p.team];
  if (!g) return '';
  const when = new Date(g.kickoff).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  let sky;
  if (g.roof === 'dome' || g.roof === 'closed') sky = 'Indoors';
  else if (g.roof === 'retractable') sky = 'Retractable roof';
  else if (g.weather) {
    const w = g.weather;
    sky = `${Math.round(w.temp_f)}°F, wind ${Math.round(w.wind_mph)} mph${w.precip_in >= 0.05 ? (w.temp_f <= 32 ? ', snow' : ', rain') : ''}`;
  } else sky = 'Outdoors, forecast closer to kickoff';
  return `<div class="game small">${g.home ? 'vs' : 'at'} ${esc(g.opp)}, ${esc(when)}. ${esc(sky)}</div>`;
}

// Usage and efficiency behind the projection.
function usage(id) {
  const m = st.ctx.matchups.players?.[id]?.metrics;
  if (!m) return '';
  const pct = (x) => `${Math.round(x * 100)}%`;
  const bits = [
    m.snap_pct != null && `${pct(m.snap_pct)} of snaps`,
    m.target_share > 0 && `${pct(m.target_share)} of targets`,
    m.separation != null && `${m.separation} yd separation`,
    m.catchable != null && `${pct(m.catchable)} catchable targets`,
    m.ryoe_per_att != null && `${m.ryoe_per_att > 0 ? '+' : ''}${m.ryoe_per_att} rush yd over expected per carry`,
    m.time_to_throw != null && `${m.time_to_throw}s to throw`,
    m.last3 != null && `${fmt(m.last3)} pts per game lately`,
  ].filter(Boolean);
  return bits.length ? `<div class="note">${esc(bits.join(', '))}</div>` : '';
}

const range = (id, t) => { const r = L.projRange(st.ctx, id, week(), scoring(t)); return r ? `${fmt(r[0])}–${fmt(r[1])}` : '–'; };

const notes = (id) => (st.ctx.matchups.players?.[id]?.notes || []).map((n) => `<div class="note">${esc(n)}</div>`).join('');

function searchBox(action, placeholder = 'Search players…') {
  return `<div class="search" data-search="${action}"><input type="search" placeholder="${esc(placeholder)}" aria-label="${esc(placeholder)}"><div class="results"></div></div>`;
}

function searchPlayers(q) {
  const n = L.normalizeName(q);
  if (n.length < 2) return [];
  const ros = st.ctx.proj.ros || {};
  return Object.values(st.ctx.players).filter((p) => L.normalizeName(p.name).includes(n))
    .sort((a, b) => (ros[b.id]?.[0] || 0) - (ros[a.id]?.[0] || 0)).slice(0, 8);
}

const scoring = (t) => t?.scoring || { preset: 'ppr' };

// --- boot -----------------------------------------------------------------------
async function boot() {
  try {
    st.ctx = await loadData();
  } catch (e) {
    $('#view').innerHTML = `<div class="card error">Couldn't load player data (${esc(e.message)}). The data job may not have run yet.</div>`;
    return;
  }
  const m = st.ctx.meta;
  $('#weekinfo').textContent = `${m.season} season, ${m.phase === 'regular' ? `week ${m.week}` : m.phase === 'post' ? 'playoffs' : 'offseason'}. Stats through week ${m.dataThrough ?? '–'}. Data updated ${new Date(m.generatedAt).toLocaleString()}.`;
  const msg = m.message || L.seasonMessage(m);
  if (msg) { $('#banner').hidden = false; $('#banner').textContent = msg; }
  await S.init();
  await reload();
}

async function reload() {
  st.teams = await S.listTeams();
  st.rankings = await S.getRankings();
  render();
}

function render() {
  $('#status').textContent = S.status.message;
  renderAccount();
  const sel = $('#teamSelect');
  sel.innerHTML = st.teams.length ? st.teams.map((t) => `<option value="${esc(t.id)}"${t.id === team()?.id ? ' selected' : ''}>${esc(t.name)}</option>`).join('') : '<option>No teams yet</option>';
  sel.disabled = !st.teams.length;
  document.querySelectorAll('.tabs button').forEach((b) => b.setAttribute('aria-selected', b.dataset.tab === st.tab));
  $('.switcher').hidden = ['rankings', 'injuries', 'weather'].includes(st.tab);
  $('#view').innerHTML = { teams: viewTeams, injuries: viewInjuries, weather: viewWeather, startsit: viewStartSit, waivers: viewWaivers, trade: viewTrade, rankings: viewRankings }[st.tab]();
}

function renderAccount() {
  const el = $('#account');
  if (!S.accountsOn() || S.status.mode === 'unreachable' && !S.signedIn()) { el.innerHTML = ''; return; }
  el.innerHTML = S.signedIn()
    ? `<button class="ghost" data-action="signout">Sign out</button>`
    : `<form data-form="auth"><input name="email" type="email" placeholder="Email" required autocomplete="email">
       <input name="password" type="password" placeholder="Password (6+ chars)" minlength="6" required autocomplete="current-password">
       <button name="mode" value="in">Sign in</button><button class="ghost" name="mode" value="up">Create account</button></form>`;
}

// --- My Teams -------------------------------------------------------------------
function viewTeams() {
  const t = team();
  const season = st.ctx.meta.season;
  const add = `<div class="card"><h2>Add a team</h2><div class="grid">
    <form data-form="sleeper"><h3>Link Sleeper</h3><div class="row"><input name="user" placeholder="Sleeper username" required>
      <input name="season" type="number" value="${season}" style="width:6rem" aria-label="Season"><button>Find leagues</button></div>
      <p class="note">Public read-only data. No password needed.</p></form>
    <form data-form="espn"><h3>Link a public ESPN league</h3><div class="row"><input name="league" placeholder="League ID" inputmode="numeric" required>
      <input name="season" type="number" value="${season}" style="width:6rem" aria-label="Season"><button>Find teams</button></div>
      <p class="note">Only public leagues. Private league? Build it by hand or from a screenshot.</p></form>
    <form data-form="manual"><h3>Build by hand</h3><div class="row"><input name="name" placeholder="Team name" required><button>Create</button></div>
      <p class="note">Then search to add players.</p></form>
    <form data-form="shot"><h3>From screenshots</h3><div class="row"><input name="name" placeholder="Team name" required>
      <input name="files" type="file" accept="image/*" multiple required><button>Read</button></div>
      <p class="note">Read on your device; images are never uploaded.</p></form>
  </div><div id="pending">${viewPending()}</div></div>`;
  if (!t) return `<div class="card"><h2>Welcome</h2><p>Add a team to get start/sit, waiver and trade help. Nothing here ever changes your real league.</p></div>${add}`;
  const ref = t.source_ref || {};
  const lu = L.bestLineup(t.players, t.slots, (id) => (L.isUsable(P(id), week(), week()) ? L.projection(st.ctx, id, week(), scoring(t)) : 0), (id) => P(id)?.pos);
  const row = (s) => `<tr><td>${esc(s.slot)}</td><td>${s.id ? who(s.id) + gameLine(s.id) + notes(s.id) : '<span class="muted">Empty: nobody usable</span>'}</td>
    <td class="num">${s.id ? fmt(s.pts) : ''}</td><td class="num range">${s.id ? range(s.id, t) : ''}</td><td>${s.id ? `<button class="x" data-action="remove" data-id="${esc(s.id)}" aria-label="Remove">×</button>` : ''}</td></tr>`;
  const bench = lu.bench.map((id) => `<tr><td>BN</td><td>${who(id)}${gameLine(id)}${notes(id)}</td><td class="num">${fmt(L.projection(st.ctx, id, week(), scoring(t)))}</td><td class="num range">${range(id, t)}</td>
    <td><button class="x" data-action="remove" data-id="${esc(id)}" aria-label="Remove">×</button></td></tr>`).join('');
  const unknown = ref.unknown?.length ? `<p class="note">Not matched from ESPN: ${esc(ref.unknown.join(', '))}. Add them by search.</p>` : '';
  return `<div class="card"><h2>${esc(t.name)} <span class="muted small">${esc({ sleeper: 'Sleeper', espn: 'ESPN', manual: 'Built by hand' }[t.source] || t.source)}${ref.season ? `, ${esc(ref.season)}` : ''}</span></h2>
    <div class="row">
      <label>Scoring <select data-set="preset">${['ppr', 'half', 'std'].map((p) => `<option${scoring(t).preset === p ? ' selected' : ''} value="${p}">${{ ppr: 'PPR', half: 'Half PPR', std: 'Standard' }[p]}</option>`).join('')}</select></label>
      <label>Format <select data-set="format">${['redraft', 'dynasty'].map((f) => `<option${(ref.format || 'redraft') === f ? ' selected' : ''}>${f}</option>`).join('')}</select></label>
      <label>FAAB left <input data-set="faab" type="number" min="0" style="width:5rem" value="${Number.isFinite(ref.faab_left) ? ref.faab_left : ''}" placeholder="none"></label>
      ${t.source !== 'manual' ? '<button class="ghost" data-action="refresh">Refresh from league</button>' : ''}
      <button class="ghost" data-action="rename">Rename</button><button class="ghost" data-action="delete">Delete team</button>
    </div>
    ${scoring(t).custom ? '<p class="note">Using this league\'s own scoring for QB/RB/WR/TE.</p>' : ''}
    ${teammateBox(t)}
    <h3>Best lineup, week ${esc(week())} <span class="muted small">${fmt(lu.total)} projected</span></h3>
    <div class="scroll"><table class="lineup"><thead><tr><th>Slot</th><th>Player</th><th class="num">Proj</th><th class="num" title="Typical bad week to good week">Range</th><th></th></tr></thead><tbody>${lu.starters.map(row).join('')}${bench}</tbody></table></div>
    ${unknown}<h3>Add a player</h3>${searchBox('addplayer')}
    <p class="note">Lineup suggestion only. Set your real lineup in your league's app.</p></div>${add}`;
}

function teammateBox(t) {
  const hits = t.players.filter((id) => st.ctx.matchups.players?.[id]?.boost?.length);
  if (!hits.length) return '';
  const items = hits.map((id) => st.ctx.matchups.players[id].boost.map((b) => `<li>${who(id, { label: false })}: ${esc(P(b.from)?.name || 'teammate')} is ${esc(P(b.from)?.inj || 'out')}, so more ${esc(b.kind)} are open (he had ${Math.round(b.share * 100)}%).</li>`).join('')).join('');
  return `<div class="alert"><h3>Teammate out</h3><ul>${items}</ul></div>`;
}

function viewPending() {
  const p = st.pending;
  if (!p) return '';
  if (p.kind === 'linked') {
    return `<h3>Pick the teams to add</h3><form data-form="pickLinked">${p.teams.map((t, i) => `<label class="row"><input type="checkbox" name="t" value="${i}"${p.teams.length === 1 ? ' checked' : ''}> ${esc(t.name)} <span class="muted small">${t.players.length} players</span></label>`).join('')}
      <button>Add selected</button> <button type="button" class="ghost" data-action="cancelPending">Cancel</button></form>`;
  }
  if (p.kind === 'confirm') return confirmList(p, 'Save team');
  if (p.kind === 'busy') return `<p class="muted">${esc(p.text)}</p>`;
  if (p.kind === 'error') return `<p class="error">${esc(p.text)}</p>`;
  return '';
}

// Confirm checklist for screenshot / rankings imports. Ambiguous rows have no default pick.
function confirmList(p, saveLabel) {
  const opt = (id) => { const x = P(id); return `${x.name} (${x.pos}, ${x.team})`; };
  const rows = p.rows.map((r, i) => {
    const amb = !r.pick;
    const choices = r.matches.map((id) => `<option value="${esc(id)}"${id === r.pick ? ' selected' : ''}>${esc(opt(id))}</option>`).join('');
    return `<tr><td><input type="checkbox" name="use" value="${i}"${amb ? '' : ' checked'} aria-label="Use row"></td>
      <td>${p.showRank ? `${esc(r.rank)}. ` : ''}<span class="muted small">${esc(r.text || r.name)}</span></td>
      <td class="badgecell" data-badge="${i}">${r.pick ? teamBadge(P(r.pick).team) : ''}</td>
      <td>${r.matches.length ? `<select name="pick${i}"><option value="">${amb ? 'Did you mean…? (pick one)' : 'Skip'}</option>${choices}</select>` : '<span class="muted small">No match: will be skipped</span>'}
      ${amb && r.matches.length > 1 ? '<div class="note">Several players match: check team and position.</div>' : ''}</td></tr>`;
  }).join('');
  return `<h3>Check the matches</h3><p class="note">Nothing is saved until you confirm. Rows with several possible players start unticked.</p>
    <form data-form="${p.form}"><div class="scroll"><table><tbody>${rows || '<tr><td>No player names found.</td></tr>'}</tbody></table></div>
    <div class="row"><button>${esc(saveLabel)}</button><button type="button" class="ghost" data-action="cancelPending">Cancel</button></div></form>`;
}

// --- Start / Sit ----------------------------------------------------------------
function needTeam() {
  return team() ? null : '<div class="card">Add a team first on My Teams.</div>';
}
const regularOnly = () => (st.ctx.meta.phase !== 'regular' ? `<div class="card">${esc(L.seasonMessage(st.ctx.meta))}</div>` : null);

function viewStartSit() {
  const t = team();
  if (regularOnly() || needTeam()) return regularOnly() || needTeam();
  const picked = st.sel.ss ||= [];
  const pool = [...new Set([...t.players, ...picked])];
  const res = picked.length >= 2 ? L.startSit(st.ctx, picked, week(), scoring(t)) : null;
  let verdict = '';
  if (res) {
    const [a, b] = res;
    verdict = `<p class="verdict">Start ${esc(P(a.id)?.name)}${a.score - b.score < 0.5 ? ' (coin flip)' : ''}</p>
      <div class="scroll"><table><thead><tr><th>Player</th><th class="num">Proj</th><th class="num" title="Typical bad week to good week">Range</th><th class="num">Score</th><th>Why</th></tr></thead><tbody>${res.map((r) => `<tr><td>${who(r.id)}${gameLine(r.id)}${usage(r.id)}</td><td class="num">${fmt(r.proj)}</td><td class="num range">${range(r.id, t)}</td><td class="num">${fmt(r.score)}</td><td class="small">${esc(r.reason)}</td></tr>`).join('')}</tbody></table></div>
      <p class="note">Score = projection nudged up to ±12% by matchup edge (opponent, Vegas total, game script, weather). Range = a typical bad week to a typical good week for this player: a wide range is boom-or-bust, a narrow one is steady.</p>`;
  }
  return `<div class="card"><h2>Who should I start? <span class="muted small">Week ${esc(week())}</span></h2>
    <p class="muted small">Tick two or more players.</p>
    <div class="grid">${['QB', 'RB', 'WR', 'TE', 'K', 'DEF'].map((pos) => {
      const ids = pool.filter((id) => P(id)?.pos === pos);
      return ids.length ? `<div><h3>${pos}</h3>${ids.map((id) => `<label class="row"><input type="checkbox" data-ss="${esc(id)}"${picked.includes(id) ? ' checked' : ''}> ${who(id)}</label>`).join('')}</div>` : '';
    }).join('')}</div>
    <h3>Compare someone not on your team</h3>${searchBox('ssadd')}
    ${verdict || '<p class="muted">Pick at least two players to compare.</p>'}</div>`;
}

// --- Waivers --------------------------------------------------------------------
function freeAgents(t) {
  if (t.source === 'sleeper' && t.source_ref?.rostered?.length) {
    const taken = new Set(t.source_ref.rostered);
    return { ids: Object.keys(st.ctx.players).filter((id) => !taken.has(id)), real: true };
  }
  const ros = st.ctx.proj.ros || {};
  const mine = new Set(t.players);
  const ids = Object.keys(ros).filter((id) => P(id) && !mine.has(id)).sort((a, b) => ros[b][0] - ros[a][0]).slice(0, 150);
  return { ids, real: false };
}

function viewWaivers() {
  const t = team();
  if (regularOnly() || needTeam()) return regularOnly() || needTeam();
  if (!st.sel.waivers || st.sel.waivers.teamId !== t.id || st.sel.waivers.stamp !== t.updated_at) {
    setTimeout(() => {
      const fa = freeAgents(t);
      st.sel.waivers = { teamId: t.id, stamp: t.updated_at, real: fa.real, moves: L.waiverMoves(st.ctx, t, fa.ids) };
      if (st.tab === 'waivers') render();
    }, 30);
    return '<div class="card"><p class="muted">Working out waiver moves…</p></div>';
  }
  const w = st.sel.waivers;
  const label = w.real ? 'Free agents in your Sleeper league (as of your last refresh).'
    : "This app can't see this league's free agents, so these are top-ranked players not on your roster. Check they're available.";
  const rows = w.moves.map((m) => `<tr><td>${who(m.add)}${notes(m.add)}</td><td>${who(m.drop, { label: false })}</td>
    <td class="num">+${fmt(m.gain, 2)}</td><td><span class="tag ${m.tier}">${m.tier}</span></td><td class="num">${m.bid === null ? '–' : `$${m.bid}`}</td></tr>`).join('');
  return `<div class="card"><h2>Waiver moves</h2><p class="note">${esc(label)}</p>
    ${rows ? `<div class="scroll"><table><thead><tr><th>Add</th><th>Drop</th><th class="num">Gain</th><th>Tier</th><th class="num">FAAB bid</th></tr></thead><tbody>${rows}</tbody></table></div>`
      : '<p>No moves worth making right now.</p>'}
    <p class="note">Gain = change in projected starting points over the next three weeks (weighted 0.5/0.3/0.2), with small credit for bench depth and penalties for dropping valuable or young players. ${Number.isFinite(t.source_ref?.faab_left) ? '' : 'Set "FAAB left" on My Teams to get bids.'} Suggestions only: make claims in your league's app.</p></div>`;
}

// --- Trade ----------------------------------------------------------------------
function viewTrade() {
  const t = team();
  if (needTeam()) return needTeam();
  const tr = st.sel.trade ||= { give: [], get: [] };
  const opts = { preset: scoring(t).preset, dynasty: (t.source_ref?.format || 'redraft') === 'dynasty' };
  const val = (id) => L.tradeValue(st.ctx, id, opts);
  const side = (k) => tr[k].map((id) => `<div class="row">${who(id, { label: false })} <span class="muted small">${fmt(val(id))}</span>
    <button class="x" data-action="tradeRemove" data-side="${k}" data-id="${esc(id)}" aria-label="Remove">×</button></div>`).join('') || '<p class="muted small">Nobody yet.</p>';
  const v = tr.give.length || tr.get.length ? L.tradeVerdict(st.ctx, tr.give, tr.get, opts) : null;
  return `<div class="card"><h2>Trade analyzer <span class="muted small">${opts.dynasty ? 'Dynasty' : 'Redraft'}, ${esc({ ppr: 'PPR', half: 'Half PPR', std: 'Standard' }[opts.preset] || opts.preset)}</span></h2>
    <div class="grid"><div><h3>You give</h3>${side('give')}
      <select data-action="tradeGiveSel"><option value="">Add from your roster…</option>${t.players.filter((id) => P(id) && !tr.give.includes(id)).map((id) => `<option value="${esc(id)}">${esc(P(id).name)} (${esc(P(id).pos)})</option>`).join('')}</select></div>
    <div><h3>You get</h3>${side('get')}${searchBox('tradeget')}</div></div>
    ${v ? `<p class="verdict">${esc(v.verdict)}</p><p>You give ${fmt(v.give)}, you get ${fmt(v.get)} (${v.diffPct > 0 ? '+' : ''}${v.diffPct}%)</p>` : ''}
    <p class="note">Value = rest-of-season projected points + name value (draft rank) + popularity (recent adds). Dynasty adds an age curve by position. Extra players in a package count less (100/85/70/55%). Within ±10% is called fair. Format is set per team on My Teams.</p></div>`;
}

// --- Weather ------------------------------------------------------------------
function viewWeather() {
  if (regularOnly()) return regularOnly();
  const games = L.gamesList(st.ctx.matchups.teams);
  const mine = new Set(st.teams.flatMap((t) => t.players));
  const roofText = { dome: 'Dome', closed: 'Roof closed', retractable: 'Retractable roof', outdoors: 'Outdoors', open: 'Roof open' };
  const rows = games.map((g) => {
    const w = g.weather;
    const effect = L.weatherImpact(w, g.roof);
    const hit = /downgraded/.test(effect);
    const forecast = w ? `${Math.round(w.temp_f)}°F, wind ${Math.round(w.wind_mph)} mph, ${w.precip_in >= 0.01 ? `${w.precip_in} in/hr ${w.temp_f <= 32 ? 'snow' : 'rain'}` : 'dry'}` : '–';
    const yours = [...mine].filter((id) => [g.home, g.away].includes(P(id)?.team)).map((id) => who(id, { label: false })).join('<br>');
    const when = new Date(g.kickoff).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    return `<tr${hit ? ' class="wx-hit"' : ''}><td class="game-cell">${teamBadge(g.away)} at ${teamBadge(g.home)}</td><td>${esc(when)}</td>
      <td>${esc(g.stadium || '')}<div class="small muted">${esc(roofText[g.roof] || g.roof || '')}</div></td>
      <td>${esc(forecast)}</td><td>${hit ? `<strong>${esc(effect)}</strong>` : esc(effect)}</td><td>${yours || '<span class="muted small">None</span>'}</td></tr>`;
  }).join('');
  const hits = games.filter((g) => /downgraded/.test(L.weatherImpact(g.weather, g.roof))).length;
  return `<div class="card"><h2>Game weather, week ${esc(week())}</h2>
    <p>${hits ? `${hits} game${hits > 1 ? 's' : ''} with weather that lowers passing and kicking grades.` : 'No games this week have weather bad enough to change grades.'}</p>
    <p class="note">Forecasts from Open-Meteo for the first three hours after kickoff, refreshed with each data update and available about 10 days out. Wind of 15+ mph or steady rain or snow lowers QB, WR, TE and kicker grades; 20+ mph lowers them more. Domes and retractable roofs are ignored.</p>
    <div class="scroll"><table class="wx"><thead><tr><th>Game</th><th>Kickoff</th><th>Stadium</th><th>Forecast</th><th>Fantasy effect</th><th>Your players</th></tr></thead>
    <tbody>${rows || '<tr><td colspan="6">No games found for this week.</td></tr>'}</tbody></table></div></div>`;
}

// --- Injuries -----------------------------------------------------------------
function viewInjuries() {
  const scope = st.sel.injScope || (st.teams.length ? 'mine' : 'all');
  const pos = st.sel.injPos || 'ALL';
  const mine = new Set(st.teams.flatMap((t) => t.players));
  const ros = st.ctx.proj.ros || {};
  const list = Object.values(st.ctx.players)
    .filter((p) => p.inj && (scope === 'all' || mine.has(p.id)) && (pos === 'ALL' || p.pos === pos))
    .filter((p) => scope === 'mine' || ros[p.id] || p.adp || p.inj !== 'Out' || !/coach/i.test(p.inj_part || '')) // hide deep-bench healthy scratches
    .sort((a, b) => L.injurySeverity(a) - L.injurySeverity(b) || (a.adp ?? 999) - (b.adp ?? 999));
  const rows = list.map((p) => {
    const w = L.returnWindow(p, st.ctx.meta.week);
    const extra = [p.practice && `Practice: ${p.practice}`, p.inj_notes, p.news && `News ${new Date(p.news).toLocaleDateString()}`].filter(Boolean);
    return `<tr><td>${who(p.id, { label: false, inj: false })}${scope === 'all' && mine.has(p.id) ? ' <span class="tag mine">Yours</span>' : ''}</td>
      <td><span class="tag inj sev${L.injurySeverity(p)}">${esc(p.inj)}</span></td><td>${esc(p.inj_part || 'Not given')}</td>
      <td>${esc(w?.text || '')}</td><td class="small muted">${extra.map(esc).join('<br>')}</td></tr>`;
  }).join('');
  const updated = new Date(st.ctx.meta.generatedAt).toLocaleString();
  return `<div class="card"><h2>Injury report</h2>
    <div class="row"><label>Show <select data-action="injScope"><option value="mine"${scope === 'mine' ? ' selected' : ''}>Players on my teams</option><option value="all"${scope === 'all' ? ' selected' : ''}>Everyone</option></select></label>
      <label>Position <select data-action="injPos">${['ALL', 'QB', 'RB', 'WR', 'TE', 'K'].map((p) => `<option${p === pos ? ' selected' : ''}>${p}</option>`).join('')}</select></label></div>
    <p class="note">From Sleeper's injury feed, refreshed daily (last update ${esc(updated)}). Return windows are estimates from typical recovery times for that injury, not team reports.</p>
    <div class="scroll"><table><thead><tr><th>Player</th><th>Status</th><th>Injury</th><th>Estimated return</th><th>Details</th></tr></thead>
    <tbody>${rows || `<tr><td colspan="5">${scope === 'mine' ? (st.teams.length ? 'Nobody on your teams is injured.' : 'Add a team to see your injured players, or switch to Everyone.') : 'No injuries listed.'}</td></tr>`}</tbody></table></div></div>`;
}

// --- Rankings -------------------------------------------------------------------
function viewRankings() {
  const preset = st.sel.rkPreset || scoring(team()).preset || 'ppr';
  const pos = st.sel.rkPos || 'ALL';
  const rows = L.mergeRankings(st.ctx, st.rankings, preset).filter((r) => pos === 'ALL' || P(r.id)?.pos === pos).slice(0, 300);
  const srcInfo = Object.entries(L.SOURCES).map(([k, name]) => {
    const r = st.rankings[k];
    if (!r) return `<li>${esc(name)}: not imported</li>`;
    return `<li>${esc(name)}: ${r.rows.length} players, imported ${esc(new Date(r.imported_at).toLocaleDateString())}
      ${L.isStale(r.imported_at) ? '<span class="tag stale">stale: over 7 days old</span>' : ''} <button class="x" data-action="dropRank" data-src="${k}">remove</button></li>`;
  }).join('');
  const cell = (x) => `<td class="num">${x ?? '–'}</td>`;
  const table = rows.map((r) => {
    const p = P(r.id), u = L.searchUrls(p.name);
    return `<tr><td>${who(r.id, { label: false })}<div class="links small"><a href="${esc(u.espn)}" target="_blank" rel="noopener">ESPN</a> <a href="${esc(u.fp)}" target="_blank" rel="noopener">FantasyPros</a> <a href="${esc(u.wp)}" target="_blank" rel="noopener">WalterPicks</a></div></td>
      ${cell(r.app)}${cell(r.espn)}${cell(r.fp)}${cell(r.wp)}<td class="num"><strong>${fmt(r.avg)}</strong></td></tr>`;
  }).join('');
  return `<div class="card"><h2>Rankings</h2>
    <div class="row"><label>Scoring <select data-action="rkPreset">${['ppr', 'half', 'std'].map((p) => `<option${p === preset ? ' selected' : ''} value="${p}">${p.toUpperCase()}</option>`).join('')}</select></label>
      <label>Position <select data-action="rkPos">${['ALL', 'QB', 'RB', 'WR', 'TE', 'K', 'DEF'].map((p) => `<option${p === pos ? ' selected' : ''}>${p}</option>`).join('')}</select></label></div>
    <p class="note">"App" ranks by rest-of-season projected points. The other columns are lists you import yourself; they stay private to you.</p>
    <div class="scroll"><table><thead><tr><th>Player</th><th class="num">App</th><th class="num">ESPN</th><th class="num">FantasyPros</th><th class="num">WalterPicks</th><th class="num">Avg</th></tr></thead>
    <tbody>${table || '<tr><td colspan="6">No rankings yet (projections appear during the season).</td></tr>'}</tbody></table></div></div>
    <div class="card"><h2>Import your own rankings</h2><ul>${srcInfo}</ul>
    <form data-form="rankImport"><div class="row"><label>Source <select name="src">${Object.entries(L.SOURCES).map(([k, n]) => `<option value="${k}">${esc(n)}</option>`).join('')}</select></label>
      <input type="file" name="file" accept=".csv,.txt,text/csv,text/plain"></div>
      <textarea name="text" placeholder="Or paste a list: one player per line, like &quot;1. Josh Allen&quot;, or a CSV with Rank, Player, Team, Pos columns."></textarea>
      <div class="row"><button>Check matches</button></div></form>
    <div id="pendingRank">${st.pending?.kind === 'confirm' && st.pending.form === 'rankSave' ? confirmList(st.pending, 'Save rankings') : st.pending?.kind === 'error' ? `<p class="error">${esc(st.pending.text)}</p>` : ''}</div></div>`;
}

// --- events ---------------------------------------------------------------------
async function updateTeam(patch) {
  const t = team();
  const saved = await S.saveTeam({ ...t, ...patch });
  st.teams = st.teams.map((x) => (x.id === saved.id ? saved : x));
  render();
}

async function addTeams(list) {
  for (const t of list) {
    const saved = await S.saveTeam(t);
    st.teams.push(saved);
    st.teamId = saved.id;
  }
  localStorage.setItem('gd.current', st.teamId);
  st.pending = null;
  render();
}

const espnIndex = () => new Map(Object.values(st.ctx.players).filter((p) => p.espn_id).map((p) => [p.espn_id, p.id]));

function setPending(p) { st.pending = p; render(); }

document.addEventListener('click', async (e) => {
  const tab = e.target.closest('[data-tab]');
  if (tab) { st.tab = tab.dataset.tab; st.pending = null; render(); return; }
  const res = e.target.closest('[data-pick]');
  if (res) return onPick(res.closest('[data-search]').dataset.search, res.dataset.pick);
  const a = e.target.closest('[data-action]');
  if (!a || a.tagName === 'SELECT') return;
  const t = team();
  switch (a.dataset.action) {
    case 'remove': return updateTeam({ players: t.players.filter((id) => id !== a.dataset.id) });
    case 'rename': { const n = prompt('Team name', t.name); if (n) await updateTeam({ name: n.trim() }); return; }
    case 'delete':
      if (!confirm(`Delete "${t.name}" from Gridiron Desk? (Your real league is not affected.)`)) return;
      await S.deleteTeam(t.id); st.teams = st.teams.filter((x) => x.id !== t.id); st.teamId = st.teams[0]?.id; render(); return;
    case 'refresh':
      try {
        if (t.source === 'sleeper') await updateTeam(await refreshSleeper(t));
        else {
          const all = await espnTeams(t.source_ref.league_id, t.source_ref.season, espnIndex(), st.ctx.players);
          const fresh = all.find((x) => x.source_ref.team_id === t.source_ref.team_id);
          if (fresh) await updateTeam({ ...fresh, name: t.name, source_ref: { ...fresh.source_ref, format: t.source_ref.format, faab_left: t.source_ref.faab_left } });
        }
      } catch (err) { alert(err.message); }
      return;
    case 'cancelPending': return setPending(null);
    case 'tradeRemove': st.sel.trade[a.dataset.side] = st.sel.trade[a.dataset.side].filter((id) => id !== a.dataset.id); return render();
    case 'dropRank': await S.deleteRanking(a.dataset.src); st.rankings = await S.getRankings(); return render();
    case 'signout': await S.signOut(); return reload();
  }
});

function onPick(kind, id) {
  const t = team();
  if (kind === 'addplayer' && !t.players.includes(id)) return updateTeam({ players: [...t.players, id] });
  if (kind === 'ssadd') { const s = st.sel.ss ||= []; if (!s.includes(id)) s.push(id); return render(); }
  if (kind === 'tradeget') { if (!st.sel.trade.get.includes(id)) st.sel.trade.get.push(id); return render(); }
}

document.addEventListener('input', (e) => {
  const box = e.target.closest('[data-search]');
  if (!box || e.target.tagName !== 'INPUT') return;
  $('.results', box).innerHTML = searchPlayers(e.target.value).map((p) => `<button type="button" data-pick="${esc(p.id)}">${teamBadge(p.team)} ${esc(p.name)} <span class="pos">${esc(p.pos)}</span></button>`).join('');
});

document.addEventListener('change', async (e) => {
  const el = e.target;
  if (el.id === 'teamSelect') { st.teamId = el.value; localStorage.setItem('gd.current', el.value); st.sel = {}; return render(); }
  if (el.dataset.ss) { const s = st.sel.ss ||= []; st.sel.ss = el.checked ? [...s, el.dataset.ss] : s.filter((x) => x !== el.dataset.ss); return render(); }
  const t = team();
  if (el.dataset.set === 'preset') return updateTeam({ scoring: { ...scoring(t), preset: el.value } });
  if (el.dataset.set === 'format') return updateTeam({ source_ref: { ...t.source_ref, format: el.value } });
  if (el.dataset.set === 'faab') return updateTeam({ source_ref: { ...t.source_ref, faab_left: el.value === '' ? null : Math.max(0, parseInt(el.value, 10) || 0) } });
  if (el.dataset.action === 'tradeGiveSel' && el.value) { st.sel.trade.give.push(el.value); return render(); }
  const bm = el.name?.match(/^pick(\d+)$/);
  if (bm) { const cell = document.querySelector(`[data-badge="${bm[1]}"]`); if (cell) cell.innerHTML = el.value ? teamBadge(P(el.value).team) : ''; return; }
  if (el.dataset.action === 'injScope') { st.sel.injScope = el.value; return render(); }
  if (el.dataset.action === 'injPos') { st.sel.injPos = el.value; return render(); }
  if (el.dataset.action === 'rkPreset') { st.sel.rkPreset = el.value; return render(); }
  if (el.dataset.action === 'rkPos') { st.sel.rkPos = el.value; return render(); }
});

document.addEventListener('submit', async (e) => {
  const f = e.target.closest('form[data-form]');
  if (!f) return;
  e.preventDefault();
  const fd = new FormData(f);
  const kind = f.dataset.form;
  try {
    if (kind === 'auth') {
      const mode = e.submitter?.value || 'in';
      await (mode === 'up' ? S.signUp : S.signIn)(fd.get('email'), fd.get('password'));
      return reload();
    }
    if (kind === 'sleeper') {
      setPending({ kind: 'busy', text: 'Looking up Sleeper leagues…' });
      return setPending({ kind: 'linked', teams: await sleeperTeams(fd.get('user'), fd.get('season')) });
    }
    if (kind === 'espn') {
      setPending({ kind: 'busy', text: 'Reading ESPN league…' });
      const teams = await espnTeams(fd.get('league').trim(), fd.get('season'), espnIndex(), st.ctx.players);
      return setPending({ kind: 'linked', teams, single: true });
    }
    if (kind === 'pickLinked') {
      const picked = fd.getAll('t').map((i) => st.pending.teams[+i]);
      if (picked.length) await addTeams(picked);
      return;
    }
    if (kind === 'manual') return addTeams([{ name: fd.get('name').trim(), source: 'manual', source_ref: { format: 'redraft', faab_left: null }, scoring: { preset: 'ppr' }, slots: DEFAULT_SLOTS, players: [] }]);
    if (kind === 'shot') {
      const files = [...f.querySelector('[name=files]').files];
      const name = fd.get('name').trim();
      setPending({ kind: 'busy', text: 'Reading screenshot text… (first time downloads the reader, ~10 MB)' });
      const lines = await readLines(files, (p) => { const el = $('#pending'); if (el) el.textContent = `Reading… ${Math.round(p * 100)}%`; });
      return setPending({ kind: 'confirm', form: 'shotSave', name, rows: L.ocrCandidates(lines, st.ctx.players) });
    }
    if (kind === 'shotSave' || kind === 'rankSave') {
      const p = st.pending;
      const chosen = fd.getAll('use').map((i) => ({ row: p.rows[+i], id: fd.get(`pick${i}`) })).filter((x) => x.id);
      if (kind === 'shotSave') {
        return addTeams([{ name: p.name, source: 'manual', source_ref: { format: 'redraft', faab_left: null, from: 'screenshot' }, scoring: { preset: 'ppr' }, slots: DEFAULT_SLOTS, players: [...new Set(chosen.map((x) => x.id))] }]);
      }
      await S.saveRanking(p.src, chosen.map((x) => ({ rank: x.row.rank, id: x.id })));
      st.rankings = await S.getRankings();
      return setPending(null);
    }
    if (kind === 'rankImport') {
      const file = fd.get('file');
      const text = file && file.size ? await file.text() : fd.get('text');
      const parsed = L.parseRankingText(text);
      if (!parsed.length) throw new Error('No ranked players found. Use "1. Name" lines or a CSV with a Player column.');
      return setPending({ kind: 'confirm', form: 'rankSave', src: fd.get('src'), showRank: true, rows: L.resolveRows(parsed, st.ctx.players) });
    }
  } catch (err) {
    const text = err.message || String(err);
    setPending({ kind: 'error', text: kind === 'auth' ? `Couldn't ${e.submitter?.value === 'up' ? 'create the account' : 'sign in'}: ${text}. Your teams are still saved in this browser.` : text });
  }
});

boot();
