import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../js/logic.js';

const P = (id, pos, team, extra = {}) => ({ id, name: id, pos, team, age: 25, exp: 3, bye: 10, inj: null, adp: 100, trend: 0, ...extra });
const players = {
  qb1: P('qb1', 'QB', 'KC'), qb2: P('qb2', 'QB', 'BUF'),
  rb1: P('rb1', 'RB', 'SF'), rb2: P('rb2', 'RB', 'DAL'), rb3: P('rb3', 'RB', 'MIA'),
  wr1: P('wr1', 'WR', 'CIN'), wr2: P('wr2', 'WR', 'LAR'), wr3: P('wr3', 'WR', 'DET', { inj: 'Out' }),
  te1: P('te1', 'TE', 'KC'), k1: P('k1', 'K', 'BAL'), LAR: P('LAR', 'DEF', 'LAR', { name: 'Los Angeles Rams' }),
  fa_rb: P('fa_rb', 'RB', 'NYJ', { adp: 150, trend: 120000 }), fa_k: P('fa_k', 'K', 'DEN'),
  rookie: P('rookie', 'WR', 'NYG', { exp: 0 }), byeguy: P('byeguy', 'RB', 'GB', { bye: 16 }),
};
const wk = (o) => Object.fromEntries(Object.entries(o).map(([id, p]) => [id, { pts_ppr: p, pts_half_ppr: p - 1, pts_std: p - 2, rec: 2, rec_yd: 50 }]));
const base = { qb1: 20, qb2: 18, rb1: 15, rb2: 10, rb3: 6, wr1: 16, wr2: 12, wr3: 14, te1: 9, k1: 8, LAR: 7, fa_rb: 14, fa_k: 9, byeguy: 12 };
const ctx = {
  meta: { season: 2026, week: 16, phase: 'regular', projWeeks: [16, 17, 18] },
  players,
  proj: { weeks: { 16: wk(base), 17: wk(base), 18: wk(base) }, ros: { qb1: [60, 57, 54], wr1: [48, 45, 42], rb1: [45, 42, 39], fa_rb: [42, 39, 36] } },
  matchups: { players: { wr1: { edge: 1.0, label: 'Smash', notes: [], metrics: { last3: 20, games: 3 } }, wr2: { edge: -1.0, label: 'Avoid', notes: ['Wind 20 mph'], metrics: null } } },
};
const slots = ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX', 'K', 'DEF', 'BN', 'BN', 'BN'];
const ppr = { preset: 'ppr' };

// --- review focus 1: no projection -> 0, never NaN
test('missing projection is 0, never NaN', () => {
  assert.equal(L.projection(ctx, 'rookie', 16, ppr), 0);
  assert.equal(L.projection(ctx, 'nobody', 16, ppr), 0);
  assert.equal(L.weeklyScore(ctx, 'rookie', 16, ppr), 0);
  assert.equal(L.points(undefined, ppr, 'WR'), 0);
  assert.equal(L.tradeValue(ctx, 'rookie', { preset: 'ppr' }) >= 0, true);
  assert.ok(Number.isFinite(L.tradeValue(ctx, 'nobody', { preset: 'ppr', dynasty: true })));
});

test('injured Out and bye are unusable that week; IR every week', () => {
  assert.equal(L.weeklyScore(ctx, 'wr3', 16, ppr), 0);
  assert.ok(L.weeklyScore(ctx, 'wr3', 17, ppr) > 0);
  assert.equal(L.weeklyScore(ctx, 'byeguy', 16, ppr), 0);
  const ir = { ...ctx, players: { ...players, wr3: { ...players.wr3, inj: 'IR' } } };
  assert.equal(L.weeklyScore(ir, 'wr3', 17, ppr), 0);
});

test('weekly score blends projection with last-3', () => {
  assert.equal(L.weeklyScore(ctx, 'wr1', 16, ppr), 0.8 * 16 + 0.2 * 20);
  assert.equal(L.weeklyScore(ctx, 'wr2', 16, ppr), 12);
});

test('scoring presets and custom scoring', () => {
  const st = { pts_ppr: 10, pts_half_ppr: 9, pts_std: 8, rec: 4, rec_yd: 60, rec_td: 0 };
  assert.equal(L.points(st, { preset: 'half' }, 'WR'), 9);
  assert.equal(L.points(st, { preset: 'ppr', custom: { rec: 1.5, rec_yd: 0.1 } }, 'WR'), 12);
  assert.equal(L.points(st, { preset: 'ppr', custom: { rec: 1.5 } }, 'K'), 10); // K/DEF keep preset
});

// --- best lineup
test('best lineup fills fixed slots then flex, skips unusable', () => {
  const roster = ['qb1', 'rb1', 'rb2', 'rb3', 'wr1', 'wr2', 'wr3', 'te1', 'k1', 'LAR'];
  const lu = L.bestLineup(roster, slots, (id) => L.weeklyScore(ctx, id, 16, ppr), (id) => players[id].pos);
  const bySlot = lu.starters.map((s) => [s.slot, s.id]);
  assert.deepEqual(bySlot, [['QB', 'qb1'], ['RB', 'rb1'], ['RB', 'rb2'], ['WR', 'wr1'], ['WR', 'wr2'], ['TE', 'te1'], ['FLEX', 'rb3'], ['K', 'k1'], ['DEF', 'LAR']]);
  assert.ok(lu.bench.includes('wr3'));
  assert.ok(Number.isFinite(lu.total));
});

test('superflex takes a QB; empty slot when nobody usable', () => {
  const lu = L.bestLineup(['qb1', 'qb2', 'wr3'], ['QB', 'SUPER_FLEX', 'WR'], (id) => L.weeklyScore(ctx, id, 16, ppr), (id) => players[id].pos);
  assert.deepEqual(lu.starters.map((s) => s.id), ['qb1', 'qb2', null]);
});

// --- waivers
test('waivers: suggests a strong add, swaps K for K only, FAAB bid in range', () => {
  const team = { slots, players: ['qb1', 'rb1', 'rb2', 'rb3', 'wr1', 'wr2', 'wr3', 'te1', 'k1', 'LAR'], scoring: ppr, source_ref: { faab_left: 100 } };
  const moves = L.waiverMoves(ctx, team, ['fa_rb', 'fa_k', 'rookie'], {});
  assert.ok(moves.length >= 1 && moves.length <= 6);
  const rb = moves.find((m) => m.add === 'fa_rb');
  assert.ok(rb && rb.gain >= 0.25 && ['Strong', 'Solid', 'Marginal'].includes(rb.tier));
  assert.ok(rb.bid >= 1 && rb.bid <= 100);
  const k = moves.find((m) => m.add === 'fa_k');
  if (k) assert.equal(k.drop, 'k1');
  const adds = moves.map((m) => m.add), drops = moves.map((m) => m.drop);
  assert.equal(new Set(adds).size, adds.length);
  assert.equal(new Set(drops).size, drops.length);
});

test('waivers: never drop only K for a skill player', () => {
  const team = { slots, players: ['qb1', 'rb1', 'wr1', 'te1', 'k1', 'LAR'], scoring: ppr, source_ref: {} };
  const moves = L.waiverMoves(ctx, team, ['fa_rb'], {});
  assert.ok(moves.every((m) => m.drop !== 'k1' && m.drop !== 'LAR'));
  assert.ok(moves.every((m) => m.bid === null));
});

test('faab bid formula', () => {
  assert.equal(L.faabBid(2, 100, 0, 'RB'), 7);
  assert.equal(L.faabBid(2, 100, 150000, 'RB'), 11);
  assert.equal(L.faabBid(50, 100, 0, 'RB'), 35);
  assert.equal(L.faabBid(50, 100, 0, 'K'), 3);
  assert.equal(L.faabBid(0, 0, 0, 'RB'), 0);
  assert.equal(L.faabBid(0.3, 10, 0, 'RB'), 1);
});

// --- start/sit
test('start/sit nudges by edge and gives a reason', () => {
  const r = L.startSit(ctx, ['wr1', 'wr2', 'wr3'], 16, ppr);
  assert.equal(r[0].id, 'wr1');
  assert.equal(r.at(-1).score, 0);
  assert.match(r[0].reason, /Smash|projection/i);
  assert.ok(r.every((x) => Number.isFinite(x.score)));
});

// --- trade
test('trade value: dynasty ages and rookies, fairness verdict', () => {
  const old = { ...ctx, players: { ...players, rb1: { ...players.rb1, age: 30 } } };
  assert.ok(L.tradeValue(old, 'rb1', { preset: 'ppr', dynasty: true }) < L.tradeValue(ctx, 'rb1', { preset: 'ppr', dynasty: true }));
  const even = L.tradeVerdict(ctx, ['wr1'], ['wr1'], { preset: 'ppr' });
  assert.equal(even.verdict, 'Fair');
  const lop = L.tradeVerdict(ctx, ['qb1'], ['rookie'], { preset: 'ppr' });
  assert.equal(lop.verdict, 'You lose value');
});

test('trade depth tax: two small pieces are worth less than their sum', () => {
  const v = L.tradeVerdict(ctx, ['rb1', 'wr1'], [], { preset: 'ppr' });
  assert.ok(v.give < L.tradeValue(ctx, 'rb1', ppr) + L.tradeValue(ctx, 'wr1', ppr));
});

// --- names / review focus 4
const named = {
  mw1: P('mw1', 'WR', 'LAC', { name: 'Mike Williams' }), mw2: P('mw2', 'WR', 'NYJ', { name: 'Mike Williams' }),
  mh: P('mh', 'WR', 'MIA', { name: 'Marvin Harrison Jr.' }), ja: P('ja', 'QB', 'BUF', { name: 'Josh Allen' }),
  ja2: P('ja2', 'DE', 'JAX', { name: 'Josh Allen' }), ka: P('ka', 'WR', 'NYJ', { name: 'Keenan Allen' }),
};

test('name normalization drops suffixes and punctuation', () => {
  assert.equal(L.normalizeName("Marvin Harrison Jr."), 'marvin harrison');
  assert.equal(L.normalizeName("Ja'Marr Chase"), 'jamarr chase');
  assert.equal(L.normalizeName('Kenneth Walker III'), 'kenneth walker');
});

test('same-name players are never silently picked', () => {
  const rows = L.resolveRows([{ rank: 1, name: 'Mike Williams' }], named);
  assert.equal(rows[0].pick, null);
  assert.deepEqual(rows[0].matches.sort(), ['mw1', 'mw2']);
  const hinted = L.resolveRows([{ rank: 1, name: 'Mike Williams', team: 'NYJ' }], named);
  assert.equal(hinted[0].pick, 'mw2');
});

test('fuzzy match tolerates OCR typos and initials', () => {
  assert.deepEqual(L.matchName('Marvin Harrisen', named).map((m) => m.id), ['mh']);
  const ini = L.matchName('J. Allen', named).map((m) => m.id).sort();
  assert.deepEqual(ini, ['ja', 'ja2']);
});

test('OCR lines become candidates with alternatives', () => {
  const c = L.ocrCandidates(['QB Josh Allen BUF 22.4', 'WR Mike Williams', 'Bench', 'Marvin Harrison Jr WR ARI'], named);
  assert.equal(c.length, 3);
  assert.equal(c[0].pick, 'ja'); // two Josh Allens; the QB/BUF on the line decides, alternatives still shown
  assert.ok(c[0].matches.includes('ja2'));
  assert.equal(c[1].pick, null);
  assert.equal(c[2].pick, 'mh');
});

test('ranking text parses CSV with header and numbered lists', () => {
  assert.deepEqual(L.parseRankingText('RK,Player,Team,Pos\n1,Josh Allen,BUF,QB\n2,"Mike Williams",NYJ,WR'),
    [{ rank: 1, name: 'Josh Allen', team: 'BUF', pos: 'QB' }, { rank: 2, name: 'Mike Williams', team: 'NYJ', pos: 'WR' }]);
  assert.deepEqual(L.parseRankingText('1. Josh Allen\n2) Keenan Allen\n\nfoo'),
    [{ rank: 1, name: 'Josh Allen' }, { rank: 2, name: 'Keenan Allen' }]);
});

test('rankings merge averages available ranks and flags stale imports', () => {
  const rows = L.mergeRankings(ctx, { espn: { rows: [{ rank: 2, id: 'qb1' }] }, fp: { rows: [{ rank: 4, id: 'qb1' }] } }, 'ppr');
  const q = rows.find((r) => r.id === 'qb1');
  assert.equal(q.app, 1);
  assert.equal(q.avg, (1 + 2 + 4) / 3);
  assert.equal(L.isStale('2026-12-01T00:00:00Z', new Date('2026-12-22T00:00:00Z')), true);
  assert.equal(L.isStale('2026-12-20T00:00:00Z', new Date('2026-12-22T00:00:00Z')), false);
});

// --- review focus 2 & 3
test('DEF ids are team codes; LA and LAR map both ways', () => {
  assert.equal(L.teamCode('LA'), 'LAR');
  assert.equal(L.teamCode('LAR'), 'LAR');
  assert.equal(L.espnTeamToSleeper(14), 'LAR');
  assert.equal(L.defId('LA'), 'LAR');
});

test('offseason and week 18 do not crash', () => {
  const off = { ...ctx, meta: { phase: 'off', week: 0, projWeeks: [] }, proj: { weeks: {}, ros: {} } };
  const team = { slots, players: ['qb1'], scoring: ppr, source_ref: {} };
  assert.deepEqual(L.waiverMoves(off, team, ['fa_rb'], {}), []);
  assert.equal(L.teamScore(off, team, team.players), 0);
  assert.ok(L.seasonMessage(off.meta));
  const w18 = { ...ctx, meta: { ...ctx.meta, week: 18, projWeeks: [18] } };
  assert.ok(Number.isFinite(L.teamScore(w18, team, team.players)));
});

test('league setting helpers tolerate missing data', () => {
  assert.equal(L.sleeperPreset(null), 'std');
  assert.equal(L.sleeperPreset({ rec: 0.5 }), 'half');
  assert.equal(L.espnPreset(undefined), 'std');
  assert.deepEqual(L.espnSlots(null), []);
  assert.deepEqual(L.espnSlots({ 0: 1, 2: 2, 23: 1, 20: 2 }), ['QB', 'RB', 'RB', 'FLEX', 'BN', 'BN']);
});

// --- injury return windows
const inj = (inj, part) => ({ id: 'x', pos: 'WR', team: 'KC', inj, inj_part: part });

test('return window: questionable is this week, doubtful a week or two', () => {
  assert.deepEqual(L.returnWindow(inj('Questionable', 'Ankle'), 16).weeks, [16, 16]);
  assert.match(L.returnWindow(inj('Questionable', 'Ankle'), 16).text, /this week/i);
  assert.deepEqual(L.returnWindow(inj('Doubtful', 'Hamstring'), 16).weeks, [17, 18]);
});

test('return window: out uses typical recovery by body part', () => {
  assert.deepEqual(L.returnWindow(inj('Out', 'Concussion'), 10).weeks, [11, 12]);
  assert.deepEqual(L.returnWindow(inj('Out', 'Knee - MCL'), 10).weeks, [12, 16]);
  assert.deepEqual(L.returnWindow(inj('Out', 'Mystery'), 10).weeks, [11, 13]);
  assert.match(L.returnWindow(inj('Out', "Coach's Decision"), 10).text, /coach/i);
});

test('return window: season-ending and past week 18', () => {
  const acl = L.returnWindow(inj('IR', 'Knee - ACL'), 8);
  assert.equal(acl.weeks, null);
  assert.match(acl.text, /season/i);
  assert.match(L.returnWindow(inj('IR', 'Ankle'), 16).text, /not expected back this regular season/i);
  assert.equal(L.returnWindow(inj('IR', 'Ankle'), 8).weeks[0], 12); // IR: at least 4 games
});

test('return window: healthy or offseason', () => {
  assert.equal(L.returnWindow(inj(null, null), 16), null);
  assert.match(L.returnWindow(inj('Out', 'Ankle'), 0).text, /out/i);
});

test('projection range scales floor and ceiling ratios; none without data', () => {
  const c = { ...ctx, matchups: { players: { wr1: { edge: 0, metrics: { games: 3, last3: 16, floor_r: 0.5, ceil_r: 1.5 } } }, teams: {} } };
  assert.deepEqual(L.projRange(c, 'wr1', 16, ppr), [8, 24]);
  assert.equal(L.projRange(c, 'wr2', 16, ppr), null);
  assert.equal(L.projRange(c, 'wr3', 16, ppr), null); // out this week
});

test('start/sit reason mentions teammate boost and TD odds', () => {
  const c = { ...ctx, matchups: { teams: {}, players: { wr1: { edge: 0, label: 'Neutral', notes: [], td: 0.42, boost: [{ from: 'wr2', kind: 'targets', share: 0.25 }] }, wr2: { edge: 0, notes: [] } } } };
  const [r] = L.startSit(c, ['wr1', 'wr2'], 16, ppr);
  assert.equal(r.id, 'wr1');
  assert.match(r.reason, /42% to score/);
  assert.match(r.reason, /more targets/);
});

test('weather impact wording matches the grade adjustments', () => {
  assert.equal(L.weatherImpact(null, 'outdoors'), 'Forecast not out yet');
  assert.equal(L.weatherImpact(null, 'dome'), 'No weather effect');
  assert.equal(L.weatherImpact({ wind_mph: 8, precip_in: 0, temp_f: 50 }, 'outdoors'), 'No weather effect');
  assert.match(L.weatherImpact({ wind_mph: 22, precip_in: 0, temp_f: 40 }, 'outdoors'), /strong wind.*passing and kicking/i);
  assert.match(L.weatherImpact({ wind_mph: 16, precip_in: 0.2, temp_f: 28 }, 'open'), /wind.*snow/i);
});

test('games list pairs both teams once, sorted by kickoff', () => {
  const teams = {
    KC: { opp: 'BUF', home: true, kickoff: '2026-12-27T21:25:00Z' }, BUF: { opp: 'KC', home: false, kickoff: '2026-12-27T21:25:00Z' },
    NYJ: { opp: 'NE', home: false, kickoff: '2026-12-27T18:00:00Z' }, NE: { opp: 'NYJ', home: true, kickoff: '2026-12-27T18:00:00Z' },
  };
  assert.deepEqual(L.gamesList(teams).map((g) => [g.home, g.away]), [['NE', 'NYJ'], ['KC', 'BUF']]);
});
