// Teams and imported rankings: always cached in localStorage; synced to Supabase when signed in.
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../config.js';

const LS_TEAMS = 'gd.teams', LS_RANK = 'gd.rankings';
const FIELDS = ['id', 'name', 'source', 'source_ref', 'scoring', 'slots', 'players', 'updated_at'];
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => localStorage.setItem(k, JSON.stringify(v));

let sb = null, user = null;
export const status = { mode: 'local', message: 'Saved in this browser only.' };

export async function init() {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    status.mode = 'off';
    status.message = 'Accounts are not set up on this site. Your teams are saved in this browser.';
    return status;
  }
  try {
    const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
    sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
    const { data } = await sb.auth.getSession();
    user = data.session?.user || null;
    if (user) await afterSignIn();
    else setLocal();
  } catch (e) {
    sb = null;
    status.mode = 'unreachable';
    status.message = "Can't reach the account server right now. Everything still works and is saved in this browser.";
  }
  return status;
}

function setLocal() {
  status.mode = 'local';
  status.message = 'Signed out: teams are saved in this browser. Sign in to sync across devices.';
}

const fail = (e) => {
  status.mode = 'unreachable';
  status.message = `Sync failed (${e.message || e}). Changes are kept in this browser.`;
};

async function afterSignIn() {
  status.mode = 'cloud';
  status.message = `Signed in as ${user.email}. Teams sync across your devices.`;
  const flag = `gd.uploaded.${user.id}`;
  if (!localStorage.getItem(flag)) {
    const local = read(LS_TEAMS, []);
    if (local.length) {
      const { error } = await sb.from('teams').upsert(local.map(toRow));
      if (error) return fail(error);
    }
    const ranks = read(LS_RANK, {});
    for (const [source, r] of Object.entries(ranks)) {
      await sb.from('imported_rankings').upsert({ source, rows: r.rows, imported_at: r.imported_at, user_id: user.id });
    }
    localStorage.setItem(flag, '1');
  }
}

const toRow = (t) => ({ ...Object.fromEntries(FIELDS.map((k) => [k, t[k]])), user_id: user.id });

export const signedIn = () => !!user;
export const accountsOn = () => status.mode !== 'off';

export async function signUp(email, password) {
  const { data, error } = await sb.auth.signUp({ email, password });
  if (error) throw error;
  user = data.user;
  if (!data.session) throw new Error('Account created, but email confirmation is on for this project. Confirm by email, then sign in.');
  await afterSignIn();
}

export async function signIn(email, password) {
  const { data, error } = await sb.auth.signInWithPassword({ email, password });
  if (error) throw error;
  user = data.user;
  await afterSignIn();
}

export async function signOut() {
  await sb?.auth.signOut();
  user = null;
  localStorage.removeItem(LS_TEAMS); // don't leave a synced account's teams on a shared computer
  localStorage.removeItem(LS_RANK);
  setLocal();
}

export async function listTeams() {
  if (user && status.mode === 'cloud') {
    const { data, error } = await sb.from('teams').select('*').order('updated_at');
    if (!error) { write(LS_TEAMS, data); return data; }
    fail(error);
  }
  return read(LS_TEAMS, []);
}

export async function saveTeam(team) {
  const t = { ...team, id: team.id || crypto.randomUUID(), updated_at: new Date().toISOString() };
  const all = read(LS_TEAMS, []).filter((x) => x.id !== t.id);
  write(LS_TEAMS, [...all, t]);
  if (user && status.mode === 'cloud') {
    const { error } = await sb.from('teams').upsert(toRow(t));
    if (error) fail(error);
  }
  return t;
}

export async function deleteTeam(id) {
  write(LS_TEAMS, read(LS_TEAMS, []).filter((x) => x.id !== id));
  if (user && status.mode === 'cloud') {
    const { error } = await sb.from('teams').delete().eq('id', id);
    if (error) fail(error);
  }
}

export async function getRankings() {
  if (user && status.mode === 'cloud') {
    const { data, error } = await sb.from('imported_rankings').select('*');
    if (!error) {
      const r = Object.fromEntries(data.map((x) => [x.source, { rows: x.rows, imported_at: x.imported_at }]));
      write(LS_RANK, r);
      return r;
    }
    fail(error);
  }
  return read(LS_RANK, {});
}

export async function saveRanking(source, rows) {
  const entry = { rows, imported_at: new Date().toISOString() };
  write(LS_RANK, { ...read(LS_RANK, {}), [source]: entry });
  if (user && status.mode === 'cloud') {
    const { error } = await sb.from('imported_rankings').upsert({ source, ...entry, user_id: user.id });
    if (error) fail(error);
  }
}

export async function deleteRanking(source) {
  const r = read(LS_RANK, {});
  delete r[source];
  write(LS_RANK, r);
  if (user && status.mode === 'cloud') await sb.from('imported_rankings').delete().eq('source', source);
}
