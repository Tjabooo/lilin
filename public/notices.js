// Owner announcements (src/notices.js). Everyone but restricted people and the owner gets each new one the next
// time they open Lilin: a card over everything that only goes away with OK. The owner writes them in House →
// Server rules → Announcement (English and/or Swedish, title optional), previews, sends and takes them down;
// tapping one in the list below opens the whole message again.
import { T, lang } from './i18n.js';

// The viewer's language, else the other one (the owner may write only one of them).
export const pick = (pair) => (lang === 'sv' ? pair?.sv || pair?.en : pair?.en || pair?.sv) || '';

export function createNotices({ h, api, jsonPost, toast, ago, rerender }) {
  const owner = { list: null, loading: null, sending: false, composing: false, lang: lang === 'sv' ? 'sv' : 'en', draft: { title: { en: '', sv: '' }, text: { en: '', sv: '' } } };

  // The announcement itself: resolves when OK is pressed. Escape, clicks outside and Tab can't get past it.
  // read: the owner reopening a sent one from the list: Close instead of OK, Escape/outside closes it, and the
  // other language is shown under it when both were written.
  function showOne(n, { read = false } = {}) {
    return new Promise((resolve) => {
      const title = pick(n.title);
      const ok = h('button', { type: 'button', class: 'play-btn notice-ok' }, T(read ? 'Close' : 'OK'));
      const other = lang === 'sv' ? 'en' : 'sv';
      const otherText = read && n.text?.[other] && n.text[other] !== pick(n.text) ? n.text[other] : '';
      const otherTitle = otherText && n.title?.[other] !== title ? n.title?.[other] : '';
      const card = h('div', { class: 'notice-card', role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'notice-title', 'aria-describedby': 'notice-text' },
        h('div', { class: 'notice-mark', 'aria-hidden': 'true' }),
        h('div', { class: 'notice-from' }, T('Announcement')),
        title && h('h2', { class: 'notice-title', id: 'notice-title' }, title),
        h('p', { class: 'notice-text', id: 'notice-text' }, pick(n.text)),
        otherText && h('div', { class: 'notice-other' },
          h('div', { class: 'notice-lang-name' }, other === 'sv' ? 'Svenska' : 'English'),
          otherTitle && h('h3', { class: 'notice-title notice-other-title' }, otherTitle),
          h('p', { class: 'notice-text' }, otherText)),
        read && h('div', { class: 'set-hint notice-read-meta' }, [n.created && ago(n.created), n.seen === 1 ? T('1 person pressed OK') : n.seen != null && T('{0} people pressed OK', n.seen), n.active === false && T('Taken down')].filter(Boolean).join(' · ')),
        ok);
      const layer = h('div', { class: 'notice-layer' }, card);
      const opener = document.activeElement;
      const keys = (e) => {
        if (e.key === 'Escape' && read) { e.preventDefault(); e.stopPropagation(); ok.click(); return; }
        if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); ok.focus(); }
      };
      if (read) layer.addEventListener('click', (e) => { if (e.target === layer) ok.click(); });
      ok.onclick = () => {
        document.removeEventListener('keydown', keys, true);
        layer.classList.add('leaving');
        setTimeout(() => { layer.remove(); opener?.focus?.({ preventScroll: true }); resolve(); }, 180);
      };
      document.addEventListener('keydown', keys, true);
      document.body.append(layer);
      requestAnimationFrame(() => { layer.classList.add('open'); ok.focus({ preventScroll: true }); });
    });
  }

  // On open: every waiting announcement, one after the other, each marked seen once OK is pressed.
  let shown = false;
  async function showPending() {
    if (shown) return;
    shown = true;
    let pending = [];
    try { pending = (await api('/api/notices')).pending || []; } catch { shown = false; return; }
    for (const n of pending) {
      await showOne(n);
      api(`/api/notices/${n.id}/seen`, jsonPost({})).catch(() => { /* it shows again next time */ });
    }
  }

  function loadOwner() {
    owner.loading ||= api('/api/notices').then((r) => { owner.list = r.all || []; })
      .catch(() => { owner.list = owner.list || []; }).finally(() => { owner.loading = null; });
    return owner.loading;
  }
  const filled = () => Boolean(owner.draft.text.en.trim() || owner.draft.text.sv.trim());

  // House → Server rules → Announcements (ebi 12-15 revamp): a "Write announcement" button opens the composer: one
  // language at a time behind an English/Svenska switch (a dot marks a written one), a counter, Preview, Send. Sent
  // ones are cards below (Showing / Taken down, how many pressed OK); tap one to read it all.
  function ownerCard() {
    if (!owner.list && !owner.loading) loadOwner().then(rerender);
    const d = owner.draft;
    const panel = h('div', { class: 'notice-panel' });
    const written = (part) => Boolean(d.text[part].trim() || d.title[part].trim());
    if (!owner.composing && (written('en') || written('sv'))) owner.composing = true; // a draft left half-written
    if (!owner.composing) {
      panel.append(h('div', { class: 'notice-start' },
        h('div', { class: 'set-text' },
          h('span', { class: 'set-label' }, T('Send everyone a message')),
          h('span', { class: 'set-hint' }, T('Shows once, the next time each person opens Lilin. They press OK to carry on.'))),
        h('button', { type: 'button', class: 'chip primary notice-write', onclick: () => { owner.composing = true; rerender(); } }, T('Write announcement'))));
    } else {
      const part = owner.lang;
      const count = h('span', { class: 'notice-count' });
      const paintCount = () => { count.textContent = `${d.text[part].length} / 2000`; };
      const sync = () => {
        send.disabled = owner.sending || !filled(); preview.disabled = !filled(); paintCount();
        for (const b of tabs.querySelectorAll('button')) b.classList.toggle('is-written', written(b.dataset.lang));
      };
      const title = h('input', { type: 'text', class: 'notice-input notice-title-input', maxlength: '120', placeholder: T('Title (optional)'), 'aria-label': T('Title (optional)'),
        oninput: (e) => { d.title[part] = e.target.value; sync(); } });
      title.value = d.title[part];
      const text = h('textarea', { class: 'notice-input notice-area', rows: '5', maxlength: '2000', placeholder: T('What do you want to tell everyone?'), 'aria-label': T('Message'),
        oninput: (e) => { d.text[part] = e.target.value; sync(); } });
      text.value = d.text[part];
      const tabs = h('div', { class: 'segmented notice-tabs', role: 'group', 'aria-label': T('Language') },
        [['en', 'English'], ['sv', 'Svenska']].map(([key, name]) => h('button', { type: 'button', 'data-lang': key, 'aria-pressed': String(part === key),
          class: written(key) ? 'is-written' : null, onclick: () => { if (owner.lang === key) return; owner.lang = key; rerender(); } },
        name, h('i', { class: 'notice-dot', 'aria-hidden': 'true' }))));
      const preview = h('button', { type: 'button', class: 'chip', disabled: !filled(), onclick: () => showOne({ title: d.title, text: d.text }) }, T('Preview'));
      const send = h('button', { type: 'button', class: 'chip notice-send', disabled: owner.sending || !filled(), onclick: async () => {
        if (!confirm(T('Send this announcement? Everyone who isn’t restricted gets it the next time they open Lilin.'))) return;
        owner.sending = true; send.disabled = true;
        try {
          owner.list = (await api('/api/notices', jsonPost({ title: d.title, text: d.text }))).all || [];
          owner.draft = { title: { en: '', sv: '' }, text: { en: '', sv: '' } };
          owner.composing = false;
          toast(T('Announcement sent'));
        } catch (err) { toast(err.message); }
        owner.sending = false;
        rerender();
      } }, T('Send announcement'));
      const cancel = h('button', { type: 'button', class: 'notice-cancel', onclick: () => {
        if ((written('en') || written('sv')) && !confirm(T('Throw away this announcement?'))) return;
        owner.draft = { title: { en: '', sv: '' }, text: { en: '', sv: '' } }; owner.composing = false; rerender();
      } }, T('Cancel'));
      paintCount();
      panel.append(h('div', { class: 'notice-editor' },
        h('div', { class: 'notice-editor-top' }, tabs,
          h('span', { class: 'set-hint' }, T('Write one or both. Each person sees their own language, else the other one.'))),
        title, text,
        h('div', { class: 'notice-editor-foot' }, count, cancel, preview, send)));
    }
    const act = async (n, what) => {
      if (what === 'delete' && !confirm(T('Delete this announcement?'))) return;
      try { owner.list = (await api(`/api/notices/${n.id}/${what}`, jsonPost({}))).all || []; } catch (err) { toast(err.message); }
      rerender();
    };
    if (owner.list?.length) {
      panel.append(h('div', { class: 'notice-sent-head' }, T('Sent'), h('span', { class: 'idea-n' }, String(owner.list.length))),
        h('ul', { class: 'notice-list' }, owner.list.map((n) => h('li', { class: `notice-row${n.active ? ' is-active' : ''}` },
          h('button', { type: 'button', class: 'notice-row-text', title: T('Read the whole announcement'), onclick: () => showOne(n, { read: true }) },
            h('span', { class: 'notice-row-state' }, h('i', { 'aria-hidden': 'true' }), n.active ? T('Showing') : T('Taken down')),
            h('div', { class: 'notice-row-title' }, pick(n.title) || pick(n.text).slice(0, 70)),
            pick(n.title) && h('div', { class: 'notice-row-snippet' }, pick(n.text)),
            h('div', { class: 'notice-row-meta' }, [ago(n.created), n.seen === 1 ? T('1 person pressed OK') : T('{0} people pressed OK', n.seen)].filter(Boolean).join(' · '))),
          h('div', { class: 'notice-row-actions' },
            n.active && h('button', { type: 'button', class: 'chip', onclick: () => act(n, 'stop') }, T('Take down')),
            h('button', { type: 'button', class: 'notice-delete', 'aria-label': T('Delete'), title: T('Delete'), onclick: () => act(n, 'delete') }))))));
      for (const del of panel.querySelectorAll('.notice-delete')) del.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 7h15M10 4h4M6.5 7l.9 12.1a1.5 1.5 0 0 0 1.5 1.4h6.2a1.5 1.5 0 0 0 1.5-1.4L17.5 7M10 11v6M14 11v6"/></svg>';
    } else if (owner.list && !owner.composing) {
      panel.append(h('p', { class: 'notice-none' }, T('Nothing sent yet.')));
    }
    return panel;
  }

  return { showPending, ownerCard, showOne };
}
