// Pure per-team math. No DOM, no network. Tested with `node --test site/tests/`.

export const SKILL = ['QB', 'RB', 'WR', 'TE'];
const FLEX = { FLEX: ['RB', 'WR', 'TE'], SUPER_FLEX: ['QB', 'RB', 'WR', 'TE'], REC_FLEX: ['WR', 'TE'], WRRB_FLEX: ['WR', 'RB'] };
const FIXED = new Set(['QB', 'RB', 'WR', 'TE', 'K', 'DEF']);
const OUT_ALL = new Set(['IR', 'PUP', 'Sus', 'NA']);
const OUT_WEEK = new Set(['Out', 'Doubtful']);
const PRESET_KEY = { ppr: 'pts_ppr', half: 'pts_half_ppr', std: 'pts_std' };
const PRESET_IDX = { ppr: 0, half: 1, std: 2 };
const WEEK_WEIGHTS = [0.5, 0.3, 0.2];

const num = (x) => (Number.isFinite(x) ? x : 0);
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

// --- team codes ---------------------------------------------------------------
const CODE = { LA: 'LAR', STL: 'LAR', OAK: 'LV', SD: 'LAC', JAC: 'JAX', WSH: 'WAS' };
export const teamCode = (c) => (c ? CODE[String(c).toUpperCase()] || String(c).toUpperCase() : c);
export const defId = teamCode; // Sleeper DEF players use the team code as id
const ESPN_TEAMS = { 1: 'ATL', 2: 'BUF', 3: 'CHI', 4: 'CIN', 5: 'CLE', 6: 'DAL', 7: 'DEN', 8: 'DET', 9: 'GB', 10: 'TEN', 11: 'IND', 12: 'KC', 13: 'LV', 14: 'LAR', 15: 'MIA', 16: 'MIN', 17: 'NE', 18: 'NO', 19: 'NYG', 20: 'NYJ', 21: 'PHI', 22: 'ARI', 23: 'PIT', 24: 'LAC', 25: 'SF', 26: 'SEA', 27: 'TB', 28: 'WAS', 29: 'CAR', 30: 'JAX', 33: 'BAL', 34: 'HOU' };
export const espnTeamToSleeper = (id) => ESPN_TEAMS[id] || null;
const ESPN_SLOTS = { 0: 'QB', 2: 'RB', 3: 'WRRB_FLEX', 4: 'WR', 5: 'REC_FLEX', 6: 'TE', 7: 'SUPER_FLEX', 16: 'DEF', 17: 'K', 20: 'BN', 21: 'IR', 23: 'FLEX' };
export function espnSlots(counts) {
  counts ||= {};
  const order = [0, 2, 4, 6, 3, 5, 23, 7, 17, 16, 20, 21];
  return order.flatMap((id) => Array(counts[id] || 0).fill(ESPN_SLOTS[id]));
}
export function espnPreset(scoringItems) {
  const rec = (scoringItems || []).find((i) => i.statId === 53)?.points ?? 0;
  return rec >= 1 ? 'ppr' : rec >= 0.5 ? 'half' : 'std';
}
export const sleeperPreset = (s) => ((s?.rec ?? 0) >= 1 ? 'ppr' : (s?.rec ?? 0) >= 0.5 ? 'half' : 'std');

export function seasonMessage(meta = {}) {
  if (meta.phase === 'off') return 'Offseason: no games this week. Start/sit, waivers and weekly projections return when the season starts.';
  if (meta.phase === 'post') return 'NFL playoffs: fantasy regular season is over, so weekly tools are paused.';
  if (meta.week === 18) return 'Last regular-season week: lookahead stops at week 18.';
  return null;
}

// --- scoring --------------------------------------------------------------------
export function points(stats, scoring = {}, pos) {
  if (!stats) return 0;
  // shortcut: custom league scoring is applied to QB/RB/WR/TE only; K/DEF use the preset (bucketed DEF rules aren't in projections).
  if (scoring.custom && SKILL.includes(pos)) {
    let t = 0;
    for (const [k, v] of Object.entries(scoring.custom)) if (k in stats) t += num(stats[k]) * num(v);
    return num(t);
  }
  return num(stats[PRESET_KEY[scoring.preset] || 'pts_ppr']);
}

export const projection = (ctx, id, week, scoring) => points(ctx.proj?.weeks?.[week]?.[id], scoring, ctx.players[id]?.pos);

export function isUsable(p, week, thisWeek) {
  if (!p) return false;
  if (p.bye === week) return false;
  if (OUT_ALL.has(p.inj)) return false;
  if (OUT_WEEK.has(p.inj) && week === thisWeek) return false;
  return true;
}

export function weeklyScore(ctx, id, week, scoring) {
  const p = ctx.players[id];
  if (!isUsable(p, week, ctx.meta.week)) return 0;
  const proj = projection(ctx, id, week, scoring);
  const m = ctx.matchups?.players?.[id]?.metrics;
  return m && m.games > 0 ? 0.8 * proj + 0.2 * num(m.last3) : proj;
}

// Typical bad-week and good-week outcome for this week's projection (20th / 80th percentile of his weeks).
export function projRange(ctx, id, week, scoring) {
  const m = ctx.matchups?.players?.[id]?.metrics;
  if (!m?.floor_r || !isUsable(ctx.players[id], week, ctx.meta.week)) return null;
  const proj = projection(ctx, id, week, scoring);
  return proj > 0 ? [Math.round(proj * m.floor_r * 10) / 10, Math.round(proj * m.ceil_r * 10) / 10] : null;
}

// --- best lineup ----------------------------------------------------------------
export function bestLineup(roster, slots, scoreFn, posOf) {
  const score = new Map(roster.map((id) => [id, num(scoreFn(id))]));
  const byScore = [...roster].sort((a, b) => score.get(b) - score.get(a));
  const used = new Set();
  const starters = slots.map((slot) => ({ slot, id: null, pts: 0 }));
  const fill = (s) => {
    const ok = FIXED.has(s.slot) ? [s.slot] : FLEX[s.slot];
    const id = byScore.find((x) => !used.has(x) && score.get(x) > 0 && ok.includes(posOf(x)));
    if (id) { used.add(id); s.id = id; s.pts = score.get(id); }
  };
  starters.filter((s) => FIXED.has(s.slot)).forEach(fill);
  starters.filter((s) => FLEX[s.slot]).forEach(fill);
  const real = starters.filter((s) => FIXED.has(s.slot) || FLEX[s.slot]);
  return { starters: real, bench: roster.filter((id) => !used.has(id)), total: real.reduce((t, s) => t + s.pts, 0) };
}

const posOfCtx = (ctx) => (id) => ctx.players[id]?.pos;

export function teamScore(ctx, team, roster) {
  const weeks = (ctx.meta.projWeeks || []).slice(0, 3);
  let total = 0;
  weeks.forEach((w, i) => {
    const sc = (id) => weeklyScore(ctx, id, w, team.scoring);
    const lu = bestLineup(roster, team.slots, sc, posOfCtx(ctx));
    let bench = 0;
    for (const pos of SKILL) bench += Math.max(0, ...lu.bench.filter((id) => ctx.players[id]?.pos === pos).map(sc));
    total += WEEK_WEIGHTS[i] * (lu.total + 0.12 * bench);
  });
  return num(total);
}

// --- waivers --------------------------------------------------------------------
export const market = (p) => (p && Number.isFinite(p.adp) ? Math.max(0, (200 - p.adp) / 200) : 0);

export function faabBid(gain, left, trend, pos) {
  if (!(left > 0)) return 0;
  let pct = Math.min(0.35, 0.01 + 0.03 * gain + (trend >= 100000 ? 0.04 : 0));
  if (pos === 'K' || pos === 'DEF') pct = Math.min(pct, 0.03);
  return clamp(Math.round(left * pct), 1, left);
}

const tier = (g) => (g >= 2 ? 'Strong' : g >= 1 ? 'Solid' : g >= 0.25 ? 'Marginal' : null);

export function waiverMoves(ctx, team, freeAgents, opts = {}) {
  if (!(ctx.meta.projWeeks || []).length) return [];
  const ref = team.source_ref || {};
  const dynasty = opts.dynasty ?? ref.format === 'dynasty';
  const left = Number.isFinite(ref.faab_left) ? ref.faab_left : null;
  const roster = team.players;
  const sum = (id) => ctx.meta.projWeeks.reduce((t, w) => t + weeklyScore(ctx, id, w, team.scoring), 0);
  const adds = freeAgents.filter((id) => ctx.players[id] && !roster.includes(id))
    .map((id) => [id, sum(id)]).filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1]).slice(0, 40).map(([id]) => id);
  const count = (pos) => roster.filter((id) => ctx.players[id]?.pos === pos).length;
  const base = teamScore(ctx, team, roster);
  const all = [];
  for (const a of adds) {
    const pa = ctx.players[a];
    for (const d of roster) {
      const pd = ctx.players[d] || {};
      if ((pa.pos === 'K' || pa.pos === 'DEF') && pd.pos !== pa.pos) continue;
      if ((pd.pos === 'K' || pd.pos === 'DEF') && pd.pos !== pa.pos && count(pd.pos) <= 1) continue;
      let gain = teamScore(ctx, team, roster.filter((x) => x !== d).concat(a)) - base;
      gain -= (dynasty ? 6 : 2) * Math.max(0, market(pd) - market(pa));
      if (dynasty && SKILL.includes(pd.pos) && (pd.exp ?? 99) <= 1) gain -= 3;
      all.push({ add: a, drop: d, gain: Math.round(gain * 100) / 100 });
    }
  }
  all.sort((x, y) => y.gain - x.gain);
  const usedA = new Set(), usedD = new Set(), out = [];
  for (const m of all) {
    if (out.length >= 6 || !tier(m.gain)) break;
    if (usedA.has(m.add) || usedD.has(m.drop)) continue;
    usedA.add(m.add); usedD.add(m.drop);
    const pa = ctx.players[m.add];
    out.push({ ...m, tier: tier(m.gain), bid: left === null ? null : faabBid(m.gain, left, pa.trend || 0, pa.pos) });
  }
  return out;
}

// --- start / sit ----------------------------------------------------------------
export function startSit(ctx, ids, week, scoring) {
  return ids.map((id) => {
    const p = ctx.players[id];
    const m = ctx.matchups?.players?.[id] || {};
    const proj = projection(ctx, id, week, scoring);
    if (!isUsable(p, week, ctx.meta.week)) {
      return { id, proj, score: 0, label: m.label || null, reason: p ? (p.bye === week ? 'Bye week' : `${p.inj}: can't play`) : 'Unknown player' };
    }
    const edge = num(m.edge);
    const score = proj * (1 + 0.06 * clamp(edge, -2, 2));
    const opp = ctx.matchups?.teams?.[p.team]?.opp;
    const bits = [`Projection ${proj.toFixed(1)}`];
    if (m.label && m.label !== 'Neutral') bits.push(`${m.label} matchup${opp ? ` vs ${opp}` : ''}`);
    const wx = (m.notes || []).find((n) => /wind|rain|snow/i.test(n));
    if (wx) bits.push(wx);
    if (m.boost?.length) bits.push(`${ctx.players[m.boost[0].from]?.name || 'A teammate'} out, more ${m.boost[0].kind}`);
    if (Number.isFinite(m.td)) bits.push(`${Math.round(m.td * 100)}% to score (Vegas)`);
    if (p.inj) bits.push(p.inj);
    return { id, proj, score: Math.round(score * 10) / 10, label: m.label || null, reason: bits.join(', ') };
  }).sort((a, b) => b.score - a.score);
}

// --- trades ---------------------------------------------------------------------
const AGE_CURVE = { // [max age, multiplier]
  RB: [[24, 1.15], [26, 1.0], [27, 0.85], [28, 0.7], [99, 0.55]],
  WR: [[26, 1.1], [28, 1.0], [29, 0.85], [30, 0.7], [99, 0.55]],
  TE: [[27, 1.05], [29, 1.0], [30, 0.85], [31, 0.7], [99, 0.55]],
  QB: [[30, 1.05], [33, 1.0], [35, 0.85], [36, 0.7], [99, 0.5]],
};
export const ageMult = (pos, age) => (AGE_CURVE[pos] && Number.isFinite(age) ? AGE_CURVE[pos].find(([a]) => age <= a)[1] : 1);
export const popularity = (trend) => Math.min(1, Math.log10(1 + Math.max(0, trend || 0)) / 5);

export function tradeValue(ctx, id, opts = {}) {
  const p = ctx.players[id];
  if (!p) return 0;
  const ros = num(ctx.proj?.ros?.[id]?.[PRESET_IDX[opts.preset] ?? 0]);
  if (!opts.dynasty) return num(ros + 40 * market(p) + 10 * popularity(p.trend));
  const rookie = SKILL.includes(p.pos) && (p.exp ?? 99) <= 1 ? 10 : 0;
  return num((ros + 120 * market(p) + 10 * popularity(p.trend)) * ageMult(p.pos, p.age) + rookie);
}

const DEPTH = [1, 0.85, 0.7, 0.55];
export function packageValue(values) {
  return [...values].sort((a, b) => b - a).reduce((t, v, i) => t + v * DEPTH[Math.min(i, DEPTH.length - 1)], 0);
}

export function tradeVerdict(ctx, giveIds, getIds, opts = {}) {
  const give = packageValue(giveIds.map((id) => tradeValue(ctx, id, opts)));
  const get = packageValue(getIds.map((id) => tradeValue(ctx, id, opts)));
  const diff = (get - give) / Math.max(give, get, 1);
  const verdict = Math.abs(diff) <= 0.1 ? 'Fair' : diff > 0 ? 'You gain value' : 'You lose value';
  return { give: Math.round(give * 10) / 10, get: Math.round(get * 10) / 10, diffPct: Math.round(diff * 100), verdict };
}

// --- names ----------------------------------------------------------------------
const SUFFIX = new Set(['jr', 'sr', 'ii', 'iii', 'iv', 'v']);
export function normalizeName(s) {
  return String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/['’.]/g, '').replace(/-/g, ' ').replace(/[^a-z ]/g, ' ')
    .split(/\s+/).filter((w) => w && !SUFFIX.has(w)).join(' ');
}

export function levenshtein(a, b) {
  if (a === b) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

const indexCache = new WeakMap();
function nameIndex(players) {
  if (indexCache.has(players)) return indexCache.get(players);
  const full = new Map(), initials = new Map(), nick = new Map();
  const add = (m, k, id) => m.set(k, [...(m.get(k) || []), id]);
  for (const p of Object.values(players)) {
    const n = normalizeName(p.name);
    if (!n) continue;
    add(full, n, p.id);
    const t = n.split(' ');
    if (t.length > 1) add(initials, `${t[0][0]} ${t.slice(1).join(' ')}`, p.id);
    if (p.pos === 'DEF') add(nick, t.at(-1), p.id);
  }
  const idx = { full, initials, nick, names: [...full.keys()] };
  indexCache.set(players, idx);
  return idx;
}

// All players whose name is closest to `text` (exact, initial + last name, or small edit distance).
export function matchName(text, players) {
  const idx = nameIndex(players);
  const n = normalizeName(text);
  if (!n) return [];
  if (idx.full.has(n)) return idx.full.get(n).map((id) => ({ id, dist: 0 }));
  if (/^[a-z] /.test(n) && idx.initials.has(n)) return idx.initials.get(n).map((id) => ({ id, dist: 0 }));
  const thr = Math.max(1, Math.floor(n.length / 8));
  const hits = [];
  for (const name of idx.names) {
    if (Math.abs(name.length - n.length) > thr) continue;
    const d = levenshtein(n, name);
    if (d <= thr) idx.full.get(name).forEach((id) => hits.push({ id, dist: d }));
  }
  return hits.sort((a, b) => a.dist - b.dist);
}

function applyHints(ids, players, { team, pos }) {
  let out = ids;
  for (const [key, val] of [['pos', pos], ['team', team && teamCode(team)]]) {
    if (!val) continue;
    const f = out.filter((id) => players[id]?.[key] === val);
    if (f.length) out = f;
  }
  return out;
}

const pick1 = (ids) => (ids.length === 1 ? ids[0] : null);

// Never picks silently between same-name players unless team/position hints leave exactly one.
export function resolveRows(rows, players) {
  return rows.map((r) => {
    const hits = matchName(r.name, players);
    const best = hits.filter((h) => h.dist === (hits[0]?.dist ?? 0)).map((h) => h.id);
    const narrowed = applyHints(best, players, { team: r.team, pos: r.pos && r.pos.replace(/\d+$/, '').toUpperCase().replace(/^(DST|D\/ST)$/, 'DEF') });
    return { ...r, matches: [...new Set(hits.map((h) => h.id))], pick: pick1(narrowed) };
  });
}

const POS_TOKENS = { QB: 'QB', RB: 'RB', WR: 'WR', TE: 'TE', K: 'K', DEF: 'DEF', DST: 'DEF', 'D/ST': 'DEF' };
const TEAM_TOKENS = new Set([...Object.values(ESPN_TEAMS), 'LA', 'WSH', 'JAC']);

// Turns OCR'd screenshot lines into candidate players for a confirm checklist.
export function ocrCandidates(lines, players) {
  const idx = nameIndex(players);
  const out = [];
  for (const line of lines) {
    const raw = String(line).split(/[\s,|]+/).filter(Boolean);
    const hints = {};
    const words = [];
    for (const tok of raw) {
      const up = tok.toUpperCase().replace(/[^A-Z/]/g, '');
      if (POS_TOKENS[up] && tok === tok.toUpperCase()) hints.pos = POS_TOKENS[up];
      else if (TEAM_TOKENS.has(up) && tok === tok.toUpperCase()) hints.team = up;
      else words.push(tok);
    }
    const toks = normalizeName(words.join(' ')).split(' ').filter(Boolean);
    let hits = [];
    for (let len = Math.min(4, toks.length); len >= 2 && !hits.length; len--) {
      for (let i = 0; i + len <= toks.length; i++) {
        const h = matchName(toks.slice(i, i + len).join(' '), players);
        if (h.length && (!hits.length || h[0].dist < hits[0].dist)) hits = h;
      }
    }
    if (!hits.length && (hints.pos === 'DEF' || /d\/?st|defense/i.test(line))) {
      const t = toks.find((w) => idx.nick.has(w));
      if (t) hits = idx.nick.get(t).map((id) => ({ id, dist: 0 }));
    }
    if (!hits.length) continue;
    const best = hits.filter((h) => h.dist === hits[0].dist).map((h) => h.id);
    out.push({ text: String(line), matches: [...new Set(hits.map((h) => h.id))], pick: pick1(applyHints(best, players, hints)) });
  }
  return out;
}

// --- imported rankings ------------------------------------------------------------
function splitCsv(line) {
  const out = []; let cur = '', q = false;
  for (const ch of line) {
    if (ch === '"') q = !q;
    else if ((ch === ',' || ch === '\t') && !q) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

export function parseRankingText(text) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return [];
  const head = splitCsv(lines[0]).map((h) => h.toLowerCase());
  const col = (re) => head.findIndex((h) => re.test(h));
  const nameCol = col(/player|name/);
  if (head.length > 1 && nameCol >= 0) {
    const rk = col(/^(rk|rank|#|ecr|overall)$/), tm = col(/^(team|tm)$/), ps = col(/^(pos|position)$/);
    return lines.slice(1).map(splitCsv).map((c, i) => {
      const r = { rank: rk >= 0 ? parseInt(c[rk], 10) || i + 1 : i + 1, name: c[nameCol] };
      if (tm >= 0 && c[tm]) r.team = c[tm].toUpperCase();
      if (ps >= 0 && c[ps]) r.pos = c[ps].toUpperCase().replace(/\d+$/, '');
      return r;
    }).filter((r) => r.name);
  }
  return lines.map((l) => l.match(/^(\d+)\s*[.):\-]?\s+(.+)$/)).filter(Boolean)
    .map((m) => ({ rank: parseInt(m[1], 10), name: m[2].split(/[,\t(]/)[0].trim() }));
}

export const SOURCES = { espn: 'ESPN', fp: 'FantasyPros', wp: 'WalterPicks' };

export function mergeRankings(ctx, imported = {}, preset = 'ppr') {
  const i = PRESET_IDX[preset] ?? 0;
  const app = Object.entries(ctx.proj?.ros || {}).filter(([id, v]) => ctx.players[id] && v[i] > 0)
    .sort((a, b) => b[1][i] - a[1][i]).map(([id]) => id);
  const rows = new Map();
  const row = (id) => rows.get(id) || rows.set(id, { id, app: null, espn: null, fp: null, wp: null }).get(id);
  app.forEach((id, k) => { row(id).app = k + 1; });
  for (const src of Object.keys(SOURCES)) for (const r of imported[src]?.rows || []) if (ctx.players[r.id]) row(r.id)[src] = r.rank;
  const out = [...rows.values()].map((r) => {
    const ranks = [r.app, r.espn, r.fp, r.wp].filter((x) => x !== null);
    return { ...r, avg: ranks.reduce((a, b) => a + b, 0) / ranks.length };
  });
  return out.sort((a, b) => a.avg - b.avg);
}

export const isStale = (iso, now = new Date()) => !iso || now - new Date(iso) > 7 * 864e5;

export function searchUrls(name) {
  const q = encodeURIComponent(name);
  return {
    espn: `https://www.espn.com/search/_/q/${q}`,
    fp: `https://www.google.com/search?q=${encodeURIComponent(`site:fantasypros.com/nfl/players ${name}`)}`,
    wp: `https://www.google.com/search?q=${encodeURIComponent(`site:walterpicks.com ${name}`)}`,
  };
}

// --- injury return windows ---------------------------------------------------------
// Typical games missed by body part (low, high). An estimate from common recovery times, not team news.
const RECOVERY = [
  [/acl|achilles|lisfranc|torn|rupture/i, 'season'],
  [/high ankle/i, [2, 6]], [/mcl|pcl|meniscus/i, [2, 6]], [/fractur|broken/i, [4, 8]], [/pectoral/i, [6, 12]],
  [/concussion/i, [1, 2]], [/illness|rest|personal/i, [0, 1]], [/foot/i, [2, 6]],
  [/knee|shoulder/i, [1, 4]],
  [/hamstring|groin|calf|quad|ankle|toe|back|neck|hip|rib|abdomen|oblique|wrist|hand|thumb|finger|elbow/i, [1, 3]],
];
const SEVERITY = { Questionable: 1, Doubtful: 2, Out: 3, PUP: 4, IR: 5, Sus: 6, NA: 7 };
export const injurySeverity = (p) => SEVERITY[p?.inj] || 9;

export function returnWindow(p, week) {
  if (!p?.inj) return null;
  const part = p.inj_part || '';
  if (!(week >= 1 && week <= 18)) return { weeks: null, text: `${p.inj}${part ? ` (${part})` : ''}` };
  if (/coach/i.test(part)) return { weeks: null, text: "Coach's decision: back whenever the coaches choose" };
  if (p.inj === 'Sus') return { weeks: null, text: 'Suspended: check team news for the length' };
  if (p.inj === 'NA') return { weeks: null, text: 'Not with the team: no estimate' };
  if (p.inj === 'Questionable') return { weeks: [week, week], text: 'Game-time decision this week' };
  const hit = RECOVERY.find(([re]) => re.test(part));
  let range = p.inj === 'Doubtful' ? [1, 2] : hit ? hit[1] : [1, 3];
  if (range === 'season') return { weeks: null, text: 'Likely season-ending injury' };
  if (p.inj === 'IR' || p.inj === 'PUP') range = [Math.max(range[0], 4), Math.max(range[1], 6)]; // 4-game minimum
  const [lo, hi] = [week + range[0], week + range[1]];
  if (lo > 18) return { weeks: null, text: 'Not expected back this regular season' };
  const span = hi > 18 ? `week ${lo} or later` : lo === hi ? `week ${lo}` : `weeks ${lo}–${hi}`;
  return { weeks: [lo, Math.min(hi, 18)], text: `Likely back ${span}` };
}

// --- weather tab -------------------------------------------------------------------
// Same thresholds as the data job's grade adjustment (pipeline/core.py weather_adjust).
export function weatherImpact(w, roof) {
  if (roof === 'dome' || roof === 'closed' || roof === 'retractable') return 'No weather effect';
  if (!w) return 'Forecast not out yet';
  const bits = [];
  if (w.wind_mph >= 20) bits.push('strong wind');
  else if (w.wind_mph >= 15) bits.push('wind');
  if (w.precip_in >= 0.1) bits.push(w.temp_f <= 32 ? 'snow' : 'rain');
  if (!bits.length) return 'No weather effect';
  const s = bits.join(' and ');
  return `${s[0].toUpperCase()}${s.slice(1)}: passing and kicking downgraded`;
}

export function gamesList(teams = {}) {
  return Object.entries(teams).filter(([, g]) => g.home)
    .map(([home, g]) => ({ ...g, home, away: g.opp }))
    .sort((a, b) => a.kickoff.localeCompare(b.kickoff));
}
