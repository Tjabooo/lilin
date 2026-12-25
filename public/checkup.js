// "Is everything okay?" on House and House → Machines (src/checkup.js): one press checks everything a film needs on its
// way to a screen and says it in plain words, what's wrong first. The answer stays until the next press or a reload.
import { T } from './i18n.js';

const NAMES = { lilin: () => T('Lilin'), drives: () => T('Drives'), downloads: () => T('Downloads'), subtitles: () => T('Subtitles'),
  titles: () => T('Film and show info'), video: () => T('Video converter'), outside: () => T('From outside the house'), machines: () => T('Machines') };

// One row's line. gb and clock come from app.js.
export function checkLine(x, { bytes, clock }) {
  const free = () => bytes(Math.max(0, x.free));
  return ({
    'lilin-ok': () => T('Running, and saving what it should.'),
    'lilin-readonly': () => T('Can’t save anything: its own folder can’t be written to.'),
    'drive-ok': () => T('{0}: {1} free.', T(x.name), free()),
    'drive-tight': () => T('{0}: getting full, {1} free.', T(x.name), free()),
    'drive-full': () => T('{0}: full. Downloads stop until something is deleted.', T(x.name)),
    'drive-readonly': () => T('{0}: nothing can be saved there. The drive may have come loose.', T(x.name)),
    'downloads-running': () => (x.n === 1 ? T('Working, 1 on its way.') : T('Working, {0} on their way.', x.n)),
    'downloads-idle': () => T('Working, nothing on its way.'),
    'downloads-paused': () => T('Working, but paused until {0}.', clock(x.at)),
    'downloads-failed': () => (x.n === 1 ? T('Working, but 1 download has failed.') : T('Working, but {0} downloads have failed.', x.n)),
    'downloads-off': () => T('The download program doesn’t answer.'),
    'downloads-cut': () => T('The download program has no internet.'),
    'downloads-vpn': () => T('The VPN is down, so downloads wait until it’s back.'),
    'subs-ok': () => (x.n == null ? T('OpenSubtitles answers.') : T('OpenSubtitles answers, {0} left to fetch today.', x.n)),
    'subs-spent': () => T('Today’s subtitles from OpenSubtitles are used up. More tomorrow.'),
    'subs-off': () => T('OpenSubtitles doesn’t answer. Subtitles already here still work.'),
    'subs-key': () => T('OpenSubtitles refuses Lilin’s key.'),
    'titles-ok': () => T('TMDB answers.'),
    'titles-off': () => T('TMDB doesn’t answer. Search and new pictures won’t work until it does.'),
    'video-ok': () => T('Works.'),
    'video-off': () => T('Doesn’t start. Some videos won’t play.'),
    'outside-ok': () => T('Lilin can be reached from the internet.'),
    'outside-off': () => T('Lilin can’t be reached from the internet. At home it still works.'),
    'machines-ok': () => (x.n === 1 ? T('1 is on, and fine.') : T('{0} are on, and fine.', x.n)),
    'machines-issues': () => (x.lines || []).join(' · '),
    'no-answer': () => T('Didn’t answer in time.'),
  })[x.code]?.() || T('Didn’t answer in time.');
}

export function createCheckup({ h, api, jsonPost, toast, rerender, bytes, clock }) {
  const view = { busy: false, result: null };
  async function run() {
    if (view.busy) return;
    view.busy = true;
    rerender();
    try { view.result = await api('/api/house/checkup', jsonPost({})); } catch (err) { toast(err.message); }
    view.busy = false;
    rerender();
  }
  const verdict = (r) => (r.bad ? (r.bad === 1 ? T('1 thing isn’t working') : T('{0} things aren’t working', r.bad))
    : r.look ? (r.look === 1 ? T('Everything works, 1 thing to look at') : T('Everything works, {0} things to look at', r.look)) : T('Yes, everything works'));
  function card() {
    const r = view.result;
    return h('section', { class: 'house-card checkup', 'aria-labelledby': 'checkup-head' },
      h('div', { class: 'checkup-head' },
        h('div', { class: 'set-text' },
          h('h3', { class: 'row-title', id: 'checkup-head' }, T('Is everything okay?')),
          h('p', { class: `set-hint${r && !view.busy ? r.bad ? ' is-bad' : ' is-said' : ''}`, role: 'status' }, view.busy ? T('Checking…')
            : r ? `${verdict(r)} · ${clock(r.at)}` : T('Checks the server, drives, downloads, subtitles and the way in from outside.'))),
        h('button', { type: 'button', class: 'chip', disabled: view.busy || null, onclick: run }, r ? T('Check again') : T('Check now'))),
      r && h('ul', { class: 'house-services checkup-rows', 'aria-busy': view.busy ? 'true' : null }, r.rows.map((x) => h('li', {},
        h('span', { class: `activity-dot${x.state === 'ok' ? ' is-on' : x.state === 'bad' ? ' is-bad' : ' is-look'}`, 'aria-hidden': 'true' }),
        h('div', {}, h('span', { class: 'house-svc-name' }, NAMES[x.id]?.() || x.id), ' ', h('span', { class: 'muted' }, checkLine(x, { bytes, clock })))))));
  }
  return { card };
}
