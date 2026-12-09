// Title doctor (src/title-doctor.js): the owner's sheet behind a title's ⋯ with everything Lilin knows about its
// files. Each copy on the server: where it is, the files made from it and which one each screen is sent, what the
// converter is doing with it, the subtitle files beside it with their timing checks, the intro / recap / credits
// marks and where they came from, who has it; the title's downloads; and the things that can be done about it,
// each one an action Lilin already had (check a subtitle's timing again, get a sharper copy, delete a copy).
// Shows fold by season and episode; a copy's streams are read (one ffprobe) when it is opened.
import { T, lang } from './i18n.js';

const pad2 = (n) => String(n).padStart(2, '0');
// "en", "eng", "jpn" → the language's name in the viewer's language (the code itself when the browser doesn't know it).
let languageNames = null;
export function langName(code) {
  const c = String(code || '').toLowerCase();
  if (!c || c === 'und') return T('Unknown language');
  try { languageNames ||= new Intl.DisplayNames([lang], { type: 'language' }); return languageNames.of(c) || c; } catch { return c; }
}
const clock = (s) => {
  s = Math.max(0, Math.round(Number(s) || 0));
  const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
  return hh ? `${hh}:${pad2(mm)}:${pad2(ss)}` : `${mm}:${pad2(ss)}`;
};

// What a file is, in words.
const ROLE = () => ({ original: T('The release'), mp4: T('MP4 copy'), file: T('The file'), sound: T('Copy with stereo sound'), h264: T('H.264 copy') });
const FROM = () => ({ chapter: T('a chapter in the file'), episodes: T('matching it with the episodes around it'), theme: T('the season’s theme music'), picture: T('the picture of the credits roll'), aniskip: 'AniSkip' });
const DOCTOR = () => ({ ok: T('Checked: fine'), missing: T('No English subtitles found'), unreadable: T('The subtitle file can’t be read'),
  short: T('Subtitles stop long before the video ends'), long: T('Subtitles run past the end of the video'), 'video-short': T('The video file looks cut off'),
  nothing: T('Nothing to download for this'), waiting: T('Waiting for the daily download limit'), failed: T('The check failed'), forced: T('Only the forced track was there') });

// What needs a look on a copy, as short words for its folded row. Pure, so tests can feed it a copy.
export function attention(copy, { subtitlesOn = false } = {}) {
  const out = [];
  if (copy.conversion?.error) out.push({ kind: 'bad', text: T('Couldn’t be made playable') });
  else if (copy.conversion?.state === 'converting') out.push({ kind: 'busy', text: copy.conversion.percent != null ? T('Being made playable · {0}%', Math.round(copy.conversion.percent)) : T('Being made playable') });
  else if (copy.conversion?.state === 'queued' || copy.conversion?.waiting) out.push({ kind: 'busy', text: T('Waiting to be made playable') });
  const english = (copy.subtitles || []).filter((s) => s.lang === 'en' && !s.forced);
  if (subtitlesOn && !english.length) out.push({ kind: 'warn', text: T('No English subtitles') });
  if ((copy.subtitles || []).some((s) => s.timing?.state === 'failed' || s.timing?.state === 'unsure')) out.push({ kind: 'warn', text: T('Subtitle timing unsure') });
  const doc = copy.subDoctor?.status;
  if (doc && !['ok', 'waiting'].includes(doc) && !(doc === 'missing' && out.some((o) => o.text === T('No English subtitles')))) out.push({ kind: 'warn', text: DOCTOR()[doc] || doc });
  return out;
}

// One subtitle file's timing, in words.
export function timingWords(t) {
  if (!t) return T('Timing not checked');
  const base = t.state === 'trusted' ? T('From the video itself, already in time')
    : t.state === 'synced' ? (t.parts > 1 ? T('Timing fixed, in {0} parts', t.parts) : T('Timing fixed ({0} s)', (t.offset > 0 ? '+' : '') + (Math.round((t.offset || 0) * 10) / 10)))
      : t.state === 'ok' ? T('Timing checked: fine')
        : t.state === 'unsure' ? T('Timing checked, but Lilin wasn’t sure')
          : t.state === 'failed' ? (t.error ? T('Timing check failed: {0}', t.error) : T('Timing check failed'))
            : ['queued', 'syncing', 'waiting'].includes(t.state) ? T('Timing check under way')
              : t.state === 'undone' ? T('Timing fix undone by hand') : T('Timing not checked');
  return t.manual ? `${base} · ${T('nudged by hand {0} s', (t.manual > 0 ? '+' : '') + t.manual)}` : base;
}

// The query for a title page's context (app.js titleContext): by TMDB id, with the library's own id as the fallback.
export function doctorQuery(c) {
  const q = new URLSearchParams();
  if (c.t?.id != null) { q.set('type', c.tv ? 'tv' : 'movie'); q.set('tmdbId', String(c.t.id)); }
  if (c.tv && c.showId) q.set('show', c.showId);
  const f = !c.tv && c.file?.();
  if (f?.id && f.kind !== 'dl') q.set('file', f.id);
  return q;
}

export function createTitleDoctor({ h, icon, api, jsonPost, toast, fmtBytes, ago, isOwner, openSheet, updateSheet, closeSheet, openDelete, upgrade, transferState, openTransfers }) {
  const tag = (kind, text) => h('span', { class: `td-tag is-${kind}` }, text);
  const line = (label, ...value) => h('div', { class: 'td-line' }, h('span', { class: 'td-key' }, label), h('span', { class: 'td-val' }, ...value));
  const section = (title, ...nodes) => h('section', { class: 'td-sec' }, h('h4', { class: 'td-head' }, title), ...nodes.filter(Boolean));
  const when = (ms) => (ms ? ago(ms) : '');

  // ---- one copy ----
  function streams(probe, release) {
    if (!probe) return [h('p', { class: 'muted' }, T('Lilin couldn’t read this file’s streams.'))];
    const v = probe.video;
    const video = v && [v.codec?.toUpperCase(), v.width && v.height ? `${v.width}×${v.height}` : null, v.fps && `${v.fps} fps`, v.hdr, v.bitDepth && `${v.bitDepth}-bit`,
      (v.bitrate || probe.bitrate) && `${Math.round((v.bitrate || probe.bitrate) / 100000) / 10} Mb/s`].filter(Boolean).join(' · ');
    const audioLine = (a) => [a.language ? langName(a.language) : T('Unknown language'), a.codec?.toUpperCase(), a.layout || (a.channels && `${a.channels} ch`), a.title, a.default && T('default')].filter(Boolean).join(' · ');
    const subLine = (s) => [s.language ? langName(s.language) : T('Unknown language'), s.codec, s.title, s.forced && T('forced'), s.hearingImpaired && 'SDH', s.default && T('default')].filter(Boolean).join(' · ');
    const out = [
      line(T('Picture'), video || T('None')),
      line(T('Length'), probe.duration ? clock(probe.duration) : '?', probe.container ? ` · ${probe.container}` : ''),
      line(T('Sound'), probe.audio?.length ? h('ul', { class: 'td-list' }, probe.audio.map((a) => h('li', {}, audioLine(a)))) : T('None')),
      line(T('Subtitles inside'), probe.subtitles?.length ? h('ul', { class: 'td-list' }, probe.subtitles.map((s) => h('li', {}, subLine(s)))) : T('None')),
    ];
    if (release) {
      out.push(line(T('The release had'), [release.video && [release.video.codec?.toUpperCase(), release.video.width && `${release.video.width}×${release.video.height}`, release.video.hdr].filter(Boolean).join(' '),
        release.audio?.length && release.audio.map((a) => [a.language ? langName(a.language) : null, a.codec?.toUpperCase(), a.layout].filter(Boolean).join(' ')).join(', '),
        release.subtitles?.length ? T('{0} subtitle tracks', release.subtitles.length) : null].filter(Boolean).join(' · ')));
    }
    return out;
  }

  function markerLines(stored, aniskip) {
    const from = FROM();
    const pick = (name) => {
      const own = stored?.[name];
      if (own) return { ...own, from: from[own.from] || own.from };
      const theirs = aniskip?.[name];
      if (!theirs) return null;
      return typeof theirs === 'number' ? { at: theirs, from: from.aniskip } : { ...theirs, from: from.aniskip };
    };
    const span = (m) => (m.at != null ? T('from {0}', clock(m.at)) : `${clock(m.start)} – ${clock(m.end)}`);
    const row = (label, m, none) => line(label, m ? `${span(m)} · ${T('found by {0}', m.from)}` : none);
    const looked = stored && (stored.compared?.intro || stored.compared?.credits || stored.intro || stored.credits);
    const none = looked ? T('Looked for, none found') : T('Not looked at yet (it is on first play)');
    return [row(T('Intro'), pick('intro'), none), row(T('Recap'), pick('recap'), none), row(T('Credits'), pick('credits'), none)];
  }

  function copyBody(copy, ctx) {
    const roles = ROLE();
    const body = h('div', { class: 'td-copy-body' });
    const act = h('div', { class: 'td-actions' });
    const status = h('p', { class: 'td-status', role: 'status' });
    const say = (text) => { status.textContent = text || ''; };
    const button = (ic, text, run, cls = '') => {
      const b = h('button', { type: 'button', class: `chip ${cls}`.trim() }, ic && icon(ic), h('span', {}, text));
      b.addEventListener('click', async () => {
        b.disabled = true; say('');
        try { await run(b); } catch (err) { say(err.message || T('That didn’t work. Try again.')); }
        b.disabled = false;
      });
      return b;
    };

    // where it is, who has it
    const pathEl = h('button', { type: 'button', class: 'td-path', title: T('Copy the path') }, copy.path);
    pathEl.addEventListener('click', async () => { try { await navigator.clipboard.writeText(copy.path); toast(T('Path copied')); } catch { /* shown: select it by hand */ } });
    body.append(section(T('On the server'),
      pathEl,
      line(T('In the library of'), copy.holders?.length ? copy.holders.join(', ') : T('Nobody: it’s only on the server')),
      copy.added && line(T('Added'), when(copy.added))));

    // the files and who gets which
    const whoGets = (role) => [copy.plays.tv === role && T('TVs'), copy.plays.browser === role && T('Safari, iPhone, iPad, Chrome'), copy.plays.noHevc === role && T('Firefox')].filter(Boolean);
    body.append(section(T('Files and who gets which'),
      h('ul', { class: 'td-files' }, copy.files.map((f) => {
        const gets = whoGets(f.role);
        return h('li', {}, h('span', { class: 'td-file-role' }, roles[f.role] || f.role), h('span', { class: 'td-file-name' }, f.name), h('span', { class: 'td-file-size' }, fmtBytes(f.size)),
          h('span', { class: `td-file-gets${gets.length ? '' : ' is-none'}` }, gets.length ? T('Plays on: {0}', gets.join(', ')) : T('Kept, not played')));
      })),
      h('p', { class: 'td-note' }, T('Phones on a slow connection, and files too heavy for a phone, get a lighter stream made live from the same file.'))));

    // conversion
    const cv = copy.conversion;
    const cvText = cv.error ? T('Couldn’t be made playable: {0}', cv.error)
      : cv.state === 'converting' ? (cv.percent != null ? T('Being made playable · {0}%', Math.round(cv.percent)) : T('Being made playable'))
        : cv.state === 'queued' ? T('Waiting in the converter’s queue') : cv.waiting ? (ctx.converter.enabled ? T('Not converted yet') : T('Not converted, and the converter is off: {0}', ctx.converter.reason || ''))
          : T('Nothing waiting. It plays as it is.');
    const cvSec = section(T('Making it playable'),
      h('p', { class: cv.error ? 'td-bad' : '' }, cvText),
      cv.error && h('p', { class: 'td-note' }, cv.retryAt ? T('Lilin tries again by itself in a while.') : T('Lilin tries again when the file changes. Getting another copy is usually the cure.')));
    body.append(cvSec);
    if (!cv.error && (cv.state === 'queued' || cv.waiting) && ctx.converter.enabled) {
      act.append(button('bolt', T('Make it playable now'), async () => {
        const r = await api(`/api/media/lib/${encodeURIComponent(copy.id)}/audio?plays=`); // the player's own request: this file to the front of the queue
        say(r.job === 'converting' ? T('Being made playable') : r.job === 'queued' ? T('It’s next in the queue.') : r.error || T('Nothing to do: it plays as it is.'));
      }));
    }

    // picture and sound: read when the copy is opened
    const probeBox = h('div', { class: 'td-probe' }, h('p', { class: 'muted' }, T('Reading the file…')));
    body.append(section(T('Picture and sound'), probeBox));

    // subtitle files beside it
    const subs = copy.subtitles || [];
    const subRow = (s) => {
      const kind = [langName(s.lang), s.forced && T('forced'), s.sdh && 'SDH', s.ai && T('machine translation')].filter(Boolean).join(' · ');
      const row = h('li', {}, h('span', { class: 'td-sub-lang' }, kind), h('span', { class: 'td-sub-how' }, timingWords(s.timing)), h('span', { class: 'td-file-name' }, s.name));
      const btns = h('span', { class: 'td-sub-btns' });
      if (s.main && s.timing?.canSync) btns.append(button('clock', T('Check timing again'), async () => {
        await api('/api/subs/sync', jsonPost({ kind: 'lib', id: copy.id, lang: s.lang, action: 'sync' }));
        say(T('Checking the timing of the {0} subtitles. Open the doctor again in a minute.', langName(s.lang)));
      }));
      if (s.main && s.timing?.canUndo) btns.append(button('rewatch', T('Undo the timing fix'), async () => {
        await api('/api/subs/sync', jsonPost({ kind: 'lib', id: copy.id, lang: s.lang, action: 'undo' }));
        say(T('The {0} subtitles are back as they were before the fix.', langName(s.lang)));
      }));
      if (btns.children.length) row.append(btns);
      return row;
    };
    const doc = copy.subDoctor;
    body.append(section(T('Subtitle files'),
      subs.length ? h('ul', { class: 'td-subs' }, subs.map(subRow)) : h('p', { class: 'muted' }, T('None saved beside it.')),
      line(T('Subtitle doctor'), doc ? [DOCTOR()[doc.status] || doc.status, doc.note, when(doc.at)].filter(Boolean).join(' · ') : T('Hasn’t looked at this file yet'))));
    if (ctx.subtitlesOn && !subs.some((s) => s.lang === 'en' && s.main)) {
      act.append(button('download', T('Get English subtitles'), async () => {
        await api('/api/subs/fetch', jsonPost({ kind: 'lib', id: copy.id, lang: 'en', remember: false }));
        say(T('English subtitles are saved beside it now.'));
      }));
    }

    // marks
    const marks = h('div', {}, ...markerLines(copy.markers, null));
    body.append(section(T('Intro, recap and credits'), marks));

    // what can be done about this copy
    if (ctx.sharper && ctx.kind === 'movie' && copy.quality !== '2160p' && !copy.dubbed) {
      act.append(button('upgrade', T('Get a sharper copy'), async () => {
        say(T('Looking for a sharper copy…'));
        const cmd = await ctx.sharper({ type: 'movie', tmdbId: ctx.tmdbId, upgrade: true });
        say(cmd?.error || cmd?.job?.message || T('A sharper copy is on its way. It shows under Downloads.'));
      }));
    }
    act.append(button('trash', T('Delete this copy…'), async () => { closeSheet(); openDelete({ id: copy.id }, ctx.opener); }, 'is-danger'));
    body.append(act, status);

    // the streams, and AniSkip's marks when Lilin has none of its own
    let asked = false;
    const load = async () => {
      if (asked) return;
      asked = true;
      try {
        const d = await api(`/api/admin/title-doctor/file?id=${encodeURIComponent(copy.id)}`);
        probeBox.replaceChildren(...streams(d.file, d.release));
        marks.replaceChildren(...markerLines(d.markers || copy.markers, d.aniskip));
      } catch (err) { probeBox.replaceChildren(h('p', { class: 'muted' }, err.message)); asked = false; }
    };
    return { body, load };
  }

  function copyCard(copy, ctx, { open = false } = {}) {
    const flags = attention(copy, ctx);
    const name = copy.season != null
      ? [`E${pad2(copy.episode ?? 0)}`, copy.episodeName].filter(Boolean).join(' · ')
      : copy.label || copy.name;
    const { body, load } = copyBody(copy, ctx);
    const card = h('details', { class: `td-copy${flags.some((f) => f.kind === 'bad') ? ' is-bad' : ''}` },
      h('summary', {},
        h('span', { class: 'td-copy-name' }, name),
        h('span', { class: 'td-copy-meta' }, [copy.season != null && copy.label, copy.season == null && (copy.label ? copy.name : fmtBytes(copy.size)), !copy.mine && T('not in your library')].filter(Boolean).join(' · ')),
        h('span', { class: 'td-tags' }, flags.length ? flags.map((f) => tag(f.kind, f.text)) : tag('ok', T('Looks fine'))),
        h('span', { class: 'set-details-chev', 'aria-hidden': 'true' })),
      body);
    card.addEventListener('toggle', () => { if (card.open) load(); });
    if (open) { card.open = true; load(); }
    return card;
  }

  // ---- the sheet ----
  function draw(report, c, opener) {
    const ctx = { ...report, tmdbId: c.t?.id ?? null, opener,
      sharper: upgrade && c.t?.id != null ? upgrade : null };
    const copies = report.copies || [];
    const total = copies.reduce((n, x) => n + (x.size || 0), 0);
    const needing = copies.filter((x) => attention(x, ctx).some((f) => f.kind !== 'busy')).length;
    const nodes = [
      h('h2', { id: 'picker-title' }, T('Title doctor')),
      h('p', { class: 'muted td-lede' }, [c.t?.title || report.title, copies.length ? (copies.length === 1 ? T('1 copy on the server') : T('{0} copies on the server', copies.length)) : null,
        total ? fmtBytes(total) : null, needing ? (needing === 1 ? T('1 needs a look') : T('{0} need a look', needing)) : copies.length ? T('nothing needs a look') : null].filter(Boolean).join(' · ')),
    ];
    if (!copies.length) nodes.push(h('p', { class: 'td-empty' }, T('Nothing of this title is on the server yet.')));
    else if (report.kind === 'movie') nodes.push(h('div', { class: 'td-copies' }, copies.map((x, i) => copyCard(x, ctx, { open: copies.length <= 2 || i === 0 }))));
    else {
      const seasons = new Map();
      for (const x of copies) { if (!seasons.has(x.season)) seasons.set(x.season, []); seasons.get(x.season).push(x); }
      const one = seasons.size === 1;
      for (const [season, list] of seasons) {
        const size = list.reduce((n, x) => n + (x.size || 0), 0);
        const bad = list.filter((x) => attention(x, ctx).some((f) => f.kind !== 'busy')).length;
        const head = h('summary', {},
          h('span', { class: 'td-copy-name' }, season == null ? T('Other videos') : T('Season {0}', season)),
          h('span', { class: 'td-copy-meta' }, [list.length === 1 ? T('1 episode') : T('{0} episodes', list.length), fmtBytes(size)].join(' · ')),
          h('span', { class: 'td-tags' }, bad ? tag('warn', bad === 1 ? T('1 needs a look') : T('{0} need a look', bad)) : tag('ok', T('Looks fine'))),
          h('span', { class: 'set-details-chev', 'aria-hidden': 'true' }));
        const tools = h('div', { class: 'td-actions' });
        const status = h('p', { class: 'td-status', role: 'status' });
        if (ctx.sharper && season != null && !list.some((x) => x.dubbed) && !list.every((x) => x.quality === '2160p')) {
          const b = h('button', { type: 'button', class: 'chip' }, icon('upgrade'), h('span', {}, T('Upgrade quality')));
          b.addEventListener('click', async () => {
            b.disabled = true;
            status.textContent = T('Looking for a better copy of this season…');
            try { const cmd = await ctx.sharper({ type: 'tv', tmdbId: ctx.tmdbId, season, upgrade: true }); status.textContent = cmd?.error || cmd?.job?.message || T('A better copy is on its way. Each episode switches once it has downloaded.'); }
            catch (err) { status.textContent = err.message; }
            b.disabled = false;
          });
          tools.append(b);
        }
        const box = h('details', { class: 'td-season' }, head, tools.children.length ? tools : null, status, h('div', { class: 'td-copies' }, list.map((x) => copyCard(x, ctx))));
        if (one || bad) box.open = true;
        nodes.push(box);
      }
    }
    // downloads of this title (the page already has them)
    const transfers = c.stateOf?.().transfers || [];
    if (transfers.length) {
      nodes.push(section(T('Downloads'),
        h('ul', { class: 'td-files' }, transfers.map((d) => h('li', {}, h('span', { class: 'td-file-role' }, transferState(d)),
          h('span', { class: 'td-file-name' }, d.name), h('span', { class: 'td-file-size' }, [Number.isFinite(d.progress) && `${Math.floor(d.progress * 100)}%`, d.size && fmtBytes(d.size)].filter(Boolean).join(' · '))))),
        h('div', { class: 'td-actions' }, h('button', { type: 'button', class: 'chip', onclick: () => { closeSheet(); openTransfers(c, opener); } }, icon('download'), h('span', {}, T('Download details'))))));
    }
    if (!report.converter?.enabled && report.converter?.reason) nodes.push(h('p', { class: 'td-note' }, T('The converter is off: {0}', report.converter.reason)));
    return nodes;
  }

  async function open(c, opener) {
    openSheet([h('h2', { id: 'picker-title' }, T('Title doctor')), h('p', { class: 'muted' }, T('Looking at the files…'))], opener);
    try {
      const report = await api(`/api/admin/title-doctor?${doctorQuery(c)}`);
      updateSheet(draw(report, c, opener));
    } catch (err) {
      updateSheet([h('h2', { id: 'picker-title' }, T('Title doctor')), h('p', { class: 'muted' }, err.message)]);
    }
  }

  // The ⋯ item on a title page: owners only.
  const menuItem = (c) => (isOwner() ? [icon('info'), T('Title doctor'), (opener) => open(c, opener)] : null);

  return { open, menuItem };
}
