// Cloudflare Access seats. Every address that signs in through Access takes a seat, and the free Zero Trust plan
// has 50. An address Lilin stops using (a member switched to a username, a member was removed) keeps its seat
// until Cloudflare's idle expiry frees it, so Lilin frees it itself: PATCH /access/seats with access_seat and
// gateway_seat false. That only frees the seat. It does NOT end the address's Cloudflare sign-ins (revoking
// them after a username switch sent browsers round Cloudflare's login in a loop, 2026-11-23), and if the
// address ever signs in again it simply takes a seat again.
//
// Needs CF_API_TOKEN (Zero Trust: Edit) and CF_ACCOUNT_ID in .env, the same as invites.js.
// Read at call time, so tools (tools/janitor.mjs) and tests can set them after import.
const api = () => (process.env.CF_API_BASE || 'https://api.cloudflare.com/client/v4').replace(/\/+$/, '');
export const seatsConfigured = () => Boolean(process.env.CF_API_TOKEN && process.env.CF_ACCOUNT_ID);

async function call(method, suffix, body) {
  const r = await fetch(`${api()}/accounts/${process.env.CF_ACCOUNT_ID}/access${suffix}`, {
    method,
    headers: { Authorization: `Bearer ${process.env.CF_API_TOKEN}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  let data = {};
  try { data = await r.json(); } catch { /* not JSON */ }
  if (!r.ok || data.success === false) {
    const why = data.errors?.map((e) => e.message).join('; ') || `HTTP ${r.status}`;
    throw new Error(`Cloudflare refused: ${why}`);
  }
  return data;
}

export const isSeated = (u) => Boolean(u?.access_seat || u?.gateway_seat);

// Every Access user ({ email, seat_uid, access_seat, gateway_seat, last_successful_login, ... }).
// `email` narrows the list on Cloudflare's side; the caller still matches it exactly.
export async function accessUsers({ email = '' } = {}) {
  const all = [];
  for (let page = 1; page <= 100; page++) {
    const q = new URLSearchParams({ per_page: '100', page: String(page), ...(email ? { email } : {}) });
    const data = await call('GET', `/users?${q}`);
    const rows = Array.isArray(data.result) ? data.result : [];
    all.push(...rows);
    const total = data.result_info?.total_count;
    if (rows.length < 100 || (total != null && all.length >= total)) break;
  }
  return all;
}

// Frees the seats of these Access users (rows from accessUsers). Returns how many were freed.
export async function unseatUsers(users) {
  const body = users.filter((u) => isSeated(u) && u.seat_uid).map((u) => ({ seat_uid: u.seat_uid, access_seat: false, gateway_seat: false }));
  if (!body.length) return 0;
  await call('PATCH', '/seats', body);
  return body.length;
}

// Frees the seat of an address Lilin no longer uses. Returns how many seats were freed (0 when it had none).
export async function unseatEmail(email) {
  email = String(email || '').trim().toLowerCase();
  if (!seatsConfigured() || !email.includes('@')) return 0;
  const rows = (await accessUsers({ email })).filter((u) => String(u.email || '').toLowerCase() === email);
  return unseatUsers(rows);
}

// Which seated users to free when seats run low (tools/janitor.mjs). Pure, so it can be tested.
//   known      Set of addresses that have a Lilin account (lower case)
//   keep       addresses never freed (owners)
//   idleDays   a last sign-in at least this old frees the seat
//   graceDays  an address without a Lilin account keeps its seat this long after signing in (its account may
//              be on its way: invite pages sign in before the account exists)
// Returns [{ user, email, reason: 'no-account' | 'idle', days }] (days = since the last sign-in, null = never).
export function seatsToFree(users, { known = new Set(), keep = [], idleDays = 15, graceDays = 1, now = Date.now() } = {}) {
  const keepSet = new Set(keep.map((e) => String(e).toLowerCase()));
  const out = [];
  for (const user of users) {
    if (!isSeated(user) || !user.seat_uid) continue;
    const email = String(user.email || '').toLowerCase();
    if (!email || keepSet.has(email)) continue;
    const last = Date.parse(user.last_successful_login || '');
    const days = Number.isFinite(last) ? (now - last) / 86400000 : null;
    if (!known.has(email) && (days == null || days >= graceDays)) out.push({ user, email, reason: 'no-account', days });
    else if (days != null && days >= idleDays) out.push({ user, email, reason: 'idle', days });
  }
  return out;
}
