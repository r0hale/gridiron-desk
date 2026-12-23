// Team badges: colored tiles with the team code (no league or team logos are used).
// [background, ring/second color, text]
export const TEAM_COLORS = {
  ARI: ['#97233F', '#FFB612', '#fff'], ATL: ['#A71930', '#000000', '#fff'], BAL: ['#241773', '#9E7C0C', '#fff'],
  BUF: ['#00338D', '#C60C30', '#fff'], CAR: ['#0085CA', '#101820', '#fff'], CHI: ['#0B162A', '#C83803', '#fff'],
  CIN: ['#FB4F14', '#000000', '#000'], CLE: ['#311D00', '#FF3C00', '#fff'], DAL: ['#003594', '#869397', '#fff'],
  DEN: ['#FB4F14', '#002244', '#000'], DET: ['#0076B6', '#B0B7BC', '#fff'], GB: ['#203731', '#FFB612', '#FFB612'],
  HOU: ['#03202F', '#A71930', '#fff'], IND: ['#002C5F', '#A2AAAD', '#fff'], JAX: ['#006778', '#D7A22A', '#fff'],
  KC: ['#E31837', '#FFB81C', '#fff'], LV: ['#000000', '#A5ACAF', '#A5ACAF'], LAC: ['#0080C6', '#FFC20E', '#fff'],
  LAR: ['#003594', '#FFA300', '#FFD100'], MIA: ['#008E97', '#FC4C02', '#fff'], MIN: ['#4F2683', '#FFC62F', '#fff'],
  NE: ['#002244', '#C60C30', '#fff'], NO: ['#D3BC8D', '#101820', '#101820'], NYG: ['#0B2265', '#A71930', '#fff'],
  NYJ: ['#125740', '#ffffff', '#fff'], PHI: ['#004C54', '#A5ACAF', '#fff'], PIT: ['#FFB612', '#101820', '#101820'],
  SF: ['#AA0000', '#B3995D', '#fff'], SEA: ['#002244', '#69BE28', '#69BE28'], TB: ['#D50A0A', '#34302B', '#fff'],
  TEN: ['#0C2340', '#4B92DB', '#fff'], WAS: ['#5A1414', '#FFB612', '#FFB612'],
};

export function teamBadge(code) {
  const c = TEAM_COLORS[code];
  if (!c) return code ? `<span class="badge badge-none">${String(code).replace(/[^A-Z0-9]/gi, '').slice(0, 3)}</span>` : '';
  return `<span class="badge" style="--b:${c[0]};--r:${c[1]};--t:${c[2]}" title="${code}">${code}</span>`;
}
