// View as (src/view-as.js): an owner looks at Lilin as someone else, read-only, to see what that person sees.
// The server does all the deciding; this is the page's side of it:
//   * a banner pinned over everything ("Viewing as ebi · read-only · Stop") with the minutes left,
//   * the page tells the server who it thinks it is showing (X-Lilin-View-As on every API call), and reloads the
//     moment the two disagree (the view ran out, or was started or stopped in another tab), so a page full of
//     someone else's things can never act as the owner by mistake,
//   * playback stays off (nothing may land in the person's history; the server refuses it too),
//   * House → People gets a "View as" button per person.
import { T } from './i18n.js';

// Who this page shows Lilin as: nobody (id null), or the person. Known from the server's first answer.
const page = { id: null, name: '', booted: false, leaving: false };

// Added to every API call (app.js api()).
export const viewAsHeaders = () => (page.id != null ? { 'X-Lilin-View-As': String(page.id) } : {});
export const viewingAs = () => (page.id != null ? { id: page.id, name: page.name } : null);

function reloadOnce() {
  if (page.leaving) return;
  page.leaving = true;
  location.reload();
}
// Every API answer passes through here (app.js api()): the server says "ended" when the page believes in a view
// that is over, and names the person on answers served as someone while the page thinks it is the owner's own.
export function viewAsAnswer(response) {
  const said = response.headers.get('X-Lilin-View-As');
  if (!said || page.leaving) return;
  if (said === 'ended') reloadOnce();
  else if (page.booted && page.id == null) reloadOnce();
}

// Who an owner may view: anyone but themselves; another owner only once they allow it (You → Account).
export const canViewAs = (me, person) => Boolean(me?.isOwner && person && person.id !== me.id && (!person.isOwner || person.settings?.allowViewAs === true));

const minutesLeft = (until, now) => Math.max(0, Math.ceil((until - now) / 60000));

export function createViewAs({ h, icon, api, jsonPost, toast, me }) {
  let banner = null, skew = 0, until = 0;

  async function stop() {
    if (page.leaving) return;
    page.leaving = true;
    try { await api('/api/view-as/stop', jsonPost({})); } catch { /* over either way: the reload shows the truth */ }
    location.assign('/');
  }

  function tick() {
    const left = minutesLeft(until, Date.now() + skew);
    const el = banner?.querySelector('.view-as-left');
    if (el) el.textContent = left > 1 ? T('{0} min left', left) : T('under a minute left');
    if (Date.now() + skew >= until) reloadOnce();
  }

  // Called once at start with /api/status's viewAs ({ id, name, expiresAt, serverNow } or nothing).
  function begin(view) {
    page.booted = true;
    if (!view) return;
    page.id = view.id;
    page.name = view.name;
    skew = (view.serverNow || Date.now()) - Date.now();
    until = view.expiresAt;
    document.documentElement.classList.add('viewing-as');
    const stopBtn = h('button', { type: 'button', class: 'view-as-stop', onclick: stop }, T('Stop'));
    banner = h('div', { class: 'view-as-banner', role: 'status', 'aria-live': 'off' },
      h('span', { class: 'view-as-eye', 'aria-hidden': 'true' }, icon('eye')),
      h('span', { class: 'view-as-text' },
        h('span', { class: 'view-as-who' }, T('Viewing as'), ' ', h('strong', {}, view.name)),
        h('span', { class: 'view-as-ro' }, T('read-only')),
        h('span', { class: 'view-as-left' })),
      stopBtn);
    document.body.append(banner);
    tick();
    setInterval(tick, 15000);
    // A phone that slept through the end, or a tab that was in the background: check as soon as it's looked at again.
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { tick(); api('/api/view-as').then((r) => { if (!r.viewing || r.viewing.id !== page.id) reloadOnce(); }).catch(() => {}); } });
  }

  // Play, in any of its forms: off while viewing. True (with a word why) when the caller should stop.
  function noPlay() {
    if (page.id == null) return false;
    toast(T('Playback is off while you’re viewing as {0}, so nothing lands in their history.', page.name));
    return true;
  }

  async function start(person, opener) {
    if (opener) opener.disabled = true;
    try {
      await api('/api/view-as/start', jsonPost({ userId: person.id }));
      page.leaving = true;
      location.assign('/');
    } catch (err) {
      toast(err.message);
      if (opener) opener.disabled = false;
    }
  }

  // House → People: the button on a person's row (nothing for yourself, or an owner who hasn't allowed it).
  function personButton(person) {
    if (page.id != null) return null;
    // Another owner who hasn't switched it on: say why there's no button, so nobody goes looking for it.
    if (me()?.isOwner && person?.isOwner && person.id !== me().id && !canViewAs(me(), person)) {
      return h('span', { class: 'set-hint view-as-ask' }, T('View as: {0} is an owner too, and can allow it in You → Account.', person.name));
    }
    if (!canViewAs(me(), person)) return null;
    return h('button', { type: 'button', class: 'chip view-as-start', title: T('See Lilin the way {0} sees it. Read-only, for 30 minutes.', person.name),
      onclick: (e) => start(person, e.currentTarget) }, icon('eye'), h('span', {}, T('View as {0}', person.name)));
  }

  return { begin, noPlay, personButton, start, stop, viewing: viewingAs };
}
