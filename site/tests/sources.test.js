import { test } from 'node:test';
import assert from 'node:assert/strict';
import { espnTeams } from '../js/sources.js';

const players = {
  ja: { id: 'ja', name: 'Josh Allen', pos: 'QB', team: 'BUF', espn_id: '3918298' },
  ja2: { id: 'ja2', name: 'Josh Allen', pos: 'QB', team: 'JAX', espn_id: null },
  pn: { id: 'pn', name: 'Puka Nacua', pos: 'WR', team: 'LAR', espn_id: null },
  LAR: { id: 'LAR', name: 'Los Angeles Rams', pos: 'DEF', team: 'LAR' },
};
const byEspn = new Map([['3918298', 'ja']]);
const mock = (status, body) => { globalThis.fetch = async () => ({ ok: status === 200, status, json: async () => body }); };

test('ESPN public league: slots, scoring, D/ST ids, name fallback', async () => {
  mock(200, {
    settings: { rosterSettings: { lineupSlotCounts: { 0: 1, 2: 2, 4: 2, 6: 1, 23: 1, 16: 1, 17: 1, 20: 6 } }, scoringSettings: { scoringItems: [{ statId: 53, points: 0.5 }] } },
    teams: [{ id: 3, name: 'Team Three', roster: { entries: [
      { playerId: 3918298 },
      { playerId: -16014 },
      { playerId: 4426515, playerPoolEntry: { player: { fullName: 'Puka Nacua', proTeamId: 14, defaultPositionId: 3 } } },
      { playerId: 999, playerPoolEntry: { player: { fullName: 'Nobody Known', proTeamId: 1, defaultPositionId: 2 } } },
    ] } }],
  });
  const [t] = await espnTeams('123', 2026, byEspn, players);
  assert.deepEqual(t.slots, ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX', 'K', 'DEF', 'BN', 'BN', 'BN', 'BN', 'BN', 'BN']);
  assert.equal(t.scoring.preset, 'half');
  assert.deepEqual(t.players, ['ja', 'LAR', 'pn']);
  assert.deepEqual(t.source_ref.unknown, ['Nobody Known']);
});

test('ESPN private league gives a clear message', async () => {
  mock(401, {});
  await assert.rejects(espnTeams('1', 2026, byEspn, players), /private/i);
});
