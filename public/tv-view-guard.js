// What the TV app may do while it's only being looked at (View as TV). It runs as whoever is signed in, so anything that
// would change something for them, or make this browser count as a TV, is answered here and never reaches the server.
//   null                 goes to the server
//   { status, body }     the answer instead
// A write added to the TV app later is refused until it's put in one of these lists.
const PASS = [/^\/api\/subs\/fetch$/]; // asking for subtitles only fills the server's cache
// Sent by the app on its own: it hears yes, so it doesn't complain or try again.
const QUIET = [/^\/api\/me\/progress$/, /^\/api\/activity\/exit$/, /^\/api\/client\/report$/, /^\/api\/pulse\/beacon$/, /^\/api\/subs\/off$/,
  /^\/api\/auth\/logout$/, /^\/api\/watch\/[\w-]+\/leave$/, /^\/api\/notices\/[a-f0-9]+\/seen$/];

export function guard(method, pathname, refusal) {
  if (/^(GET|HEAD)$/i.test(method || 'GET')) {
    // Checking in would add this browser to the list of TVs, and take the profiles waiting for a real one.
    if (pathname === '/api/tv/profiles/inbox') return { status: 200, body: { device: null, profiles: [] } };
    if (pathname === '/api/tv/open' || pathname === '/api/tv/type') return { status: 404, body: { error: 'Not found.' } };
    // A message can't be marked as read here, so it would come back again and again.
    if (pathname === '/api/notices/pending') return { status: 200, body: { next: null } };
    return null;
  }
  if (PASS.some((r) => r.test(pathname))) return null;
  if (QUIET.some((r) => r.test(pathname))) return { status: 200, body: {} };
  return { status: 403, body: { error: refusal } };
}
