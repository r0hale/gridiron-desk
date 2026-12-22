// Loads the pre-built JSON from the data job.
export async function loadData() {
  const get = async (n) => {
    const r = await fetch(`data/${n}.json`, { cache: 'no-cache' });
    if (!r.ok) throw new Error(`data/${n}.json: HTTP ${r.status}`);
    return r.json();
  };
  const [meta, players, matchups, proj] = await Promise.all(['meta', 'players', 'matchups', 'projections'].map(get));
  return { meta, players, matchups, proj };
}
