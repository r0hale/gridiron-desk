// Read-only league links. Never asks for passwords or cookies; never changes anything in a league.
import { espnSlots, espnPreset, espnTeamToSleeper, sleeperPreset, resolveRows } from './logic.js';

const ESPN_POS = { 1: 'QB', 2: 'RB', 3: 'WR', 4: 'TE', 5: 'K', 16: 'DEF' };

const SLEEPER = 'https://api.sleeper.app/v1';

async function json(url) {
  const r = await fetch(url);
  if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), { status: r.status });
  return r.json();
}

function sleeperTeam(lg, rosters, userId, season) {
  const mine = rosters.find((r) => r.owner_id === userId || (r.co_owners || []).includes(userId));
  if (!mine) return null;
  return {
    name: lg.name,
    source: 'sleeper',
    source_ref: {
      league_id: lg.league_id, roster_id: mine.roster_id, user_id: userId, season,
      format: lg.settings?.type === 2 ? 'dynasty' : 'redraft',
      faab_left: lg.settings?.waiver_type === 2 ? Math.max(0, (lg.settings.waiver_budget ?? 100) - (mine.settings?.waiver_budget_used ?? 0)) : null,
      rostered: rosters.flatMap((r) => r.players || []),
    },
    scoring: { preset: sleeperPreset(lg.scoring_settings), custom: lg.scoring_settings || null },
    slots: lg.roster_positions || [],
    players: mine.players || [],
  };
}

// Every Sleeper team the user owns this season, ready to save.
export async function sleeperTeams(username, season) {
  const user = await json(`${SLEEPER}/user/${encodeURIComponent(username.trim())}`).catch(() => null);
  if (!user || !user.user_id) throw new Error(`No Sleeper user named "${username}".`);
  const leagues = await json(`${SLEEPER}/user/${user.user_id}/leagues/nfl/${season}`);
  const out = [];
  for (const lg of leagues || []) {
    const t = sleeperTeam(lg, await json(`${SLEEPER}/league/${lg.league_id}/rosters`), user.user_id, season);
    if (t) out.push(t);
  }
  if (!out.length) throw new Error(`"${username}" has no ${season} NFL leagues on Sleeper.`);
  return out;
}

// Re-read one linked Sleeper team (roster, rostered set, FAAB). Keeps the user's own team name.
export async function refreshSleeper(team) {
  const { league_id, user_id, season } = team.source_ref;
  const [lg, rosters] = await Promise.all([json(`${SLEEPER}/league/${league_id}`), json(`${SLEEPER}/league/${league_id}/rosters`)]);
  const t = sleeperTeam(lg, rosters, user_id, season);
  if (!t) throw new Error('You are no longer on a roster in this league.');
  return { ...team, ...t, name: team.name };
}

// Public ESPN leagues only; private leagues answer 401/403 and we say so.
export async function espnTeams(leagueId, season, playersByEspn, players) {
  const url = `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${season}/segments/0/leagues/${encodeURIComponent(leagueId)}?view=mTeam&view=mRoster&view=mSettings`;
  let data;
  try {
    data = await json(url);
  } catch (e) {
    if (e.status === 401 || e.status === 403) throw new Error('This ESPN league is private. Build the team by hand or from a screenshot instead.');
    if (e.status === 404) throw new Error('ESPN league not found. Check the league ID and season.');
    throw new Error(`Couldn't reach ESPN (${e.message}). Private leagues can't be linked; try a screenshot.`);
  }
  const s = data.settings || {};
  const slots = espnSlots(s.rosterSettings?.lineupSlotCounts);
  const preset = espnPreset(s.scoringSettings?.scoringItems);
  const dynasty = s.draftSettings?.keeperCount > 5;
  return (data.teams || []).map((t) => {
    const roster = [], unknown = [];
    for (const e of t.roster?.entries || []) {
      const pid = e.playerId, info = e.playerPoolEntry?.player || {};
      let sid = pid < 0 ? espnTeamToSleeper(-pid - 16000) : playersByEspn.get(String(pid));
      if (!sid && info.fullName) { // not every player has an ESPN id in our data: match by name + team + position
        sid = resolveRows([{ name: info.fullName, team: espnTeamToSleeper(info.proTeamId), pos: ESPN_POS[info.defaultPositionId] }], players)[0].pick;
      }
      if (sid) roster.push(sid); else unknown.push(info.fullName || String(pid));
    }
    return {
      name: t.name || [t.location, t.nickname].filter(Boolean).join(' ') || `Team ${t.id}`,
      source: 'espn',
      source_ref: { league_id: String(leagueId), team_id: t.id, season, format: dynasty ? 'dynasty' : 'redraft', faab_left: null, unknown },
      scoring: { preset },
      slots,
      players: roster,
    };
  });
}
