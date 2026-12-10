// The next anime season's first and last day (seasons start in January, April, July and October).
export function nextAnimeSeason(now = new Date()) {
  const q = Math.floor(now.getUTCMonth() / 3) + 1; // the next quarter, 4 = next January
  const y = now.getUTCFullYear() + (q === 4 ? 1 : 0), m = (q % 4) * 3;
  const iso = (d) => d.toISOString().slice(0, 10);
  return { 'first_air_date.gte': iso(new Date(Date.UTC(y, m, 1))), 'first_air_date.lte': iso(new Date(Date.UTC(y, m + 3, 0))) };
}
