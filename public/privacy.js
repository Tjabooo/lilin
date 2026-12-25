import { T } from './i18n.js';

const PROFILE_SECTIONS = [
  ['stats', 'Numbers', 'Stats on your profile and your watching and reading totals on the Friends week board.'],
  ['ratings', 'Ratings', 'Star ratings on your profile and Friends feed.'],
  ['reviews', 'Reviews', 'Written and pinned reviews on your profile and reviews in the Friends feed.'],
  ['liked', 'Liked', 'Likes on your profile and in Friends. Likes and highly rated reviews can appear in Friends’ picks.'],
  ['finished', 'Finished shows', 'The shows you’ve finished on your profile.'],
  ['books', 'Finished books', 'The books you’ve finished, as a shelf on your profile.'],
  ['favorites', 'Favourites', 'The titles you picked to feature on your profile.'],
  ['match', 'Taste match', 'Friends can compare their ratings with yours.'],
  ['anime', 'Anime & manga', 'Activity and stats from linked lists. Profile links show separately.'],
  ['lists', 'Lists', 'Shared lists on your profile and inside Lilin. Each list has its own Private switch.'],
  ['quotes', 'Quotes', 'Book highlights you chose to share appear on your profile for friends.'],
  ['friends', 'Friends', 'Your friends list on your profile.'],
  ['comments', 'Comments', 'People who can see your profile can see and leave comments there.'],
];

export function createPrivacy({ h, api, jsonPost, toast, row, toggle, segmented, notice, profiles, me, saveMe, openPage, redraw, root, readOnly }) {
  let busy = false;
  let loadError = null;
  const heading = (name) => h('h3', { class: 'set-head' }, T(name));
  const note = (text) => h('p', { class: 'set-hint' }, T(text));

  async function save(change, focus) {
    if (busy || readOnly()) return;
    busy = true;
    const page = root();
    for (const control of page.querySelectorAll('button, input, select')) control.disabled = true;
    try {
      await change();
      toast(T('Saved'));
    } catch (err) {
      toast(err.message);
    } finally {
      busy = false;
      if (redraw()) root().querySelector(focus)?.focus({ preventScroll: true });
    }
  }

  function switchRow(id, label, hint, checked, onChange, inactive = false) {
    const control = toggle(checked, onChange, T(label));
    const input = control.querySelector('input');
    input.id = id;
    input.disabled = busy || readOnly() || inactive;
    const node = row(T(label), T(hint), control);
    node.classList.add('privacy-switch');
    node.querySelector('.set-hint').id = `${id}-hint`;
    input.setAttribute('aria-describedby', `${id}-hint`);
    return node;
  }

  function accountToggle(key, label, hint, { fallback = true, inactive = false } = {}) {
    const id = `privacy-${key}`;
    const checked = !inactive && (me().settings?.[key] ?? fallback);
    return switchRow(id, label, hint, checked, (on) => save(() => saveMe({ [key]: on }), `#${id}`), inactive);
  }

  // Who sees your name on title pages: everyone, friends or nobody (the setting is true, 'friends' or false).
  function titleActivity() {
    const label = 'Activity on title pages', hint = 'Who sees your name on your reviews, likes and reading progress: on the pages of films, shows and comics, and in Popular. Books only ever show it to friends. Your profile has its own setting above.';
    // An older server only knows on and off: offered once it answers for Friends (until its next reload).
    if (!me().titleActivityFriends) return accountToggle('shareTitleActivity', label, 'Show your reviews, likes and reading progress on title pages and in Popular. Profile sharing and shared highlights have their own controls.');
    const now = me().settings?.shareTitleActivity ?? true;
    const pick = segmented([['true', T('Everyone')], ['friends', T('Friends')], ['false', T('Nobody')]], String(now), (v) => {
      if (v !== String(now)) save(() => saveMe({ shareTitleActivity: v === 'friends' ? v : v === 'true' }), '#privacy-title-activity [aria-pressed="true"]');
    }, T(label));
    pick.id = 'privacy-title-activity';
    for (const button of pick.children) button.disabled = busy || readOnly();
    return row(T(label), T(hint), pick);
  }

  function sectionToggle(data, key, label, hint, supported) {
    const section = data.sections.find((s) => s.id === key);
    if (!section) return null;
    const id = `privacy-section-${key}`;
    return switchRow(id, label, hint, section.on, (on) => {
      const patch = supported ? { sectionVisibility: { [key]: on } } : { sections: data.sections.map((s) => s.id === key ? { ...s, on } : s) };
      return save(() => profiles.savePrivacy(patch), `#${id}`);
    });
  }

  function setHidden(key, hidden, focus) {
    return save(async () => {
      await api('/api/profiles/me/hidden', jsonPost({ key, hidden }));
      await profiles.mine({ fresh: true });
    }, focus);
  }

  function page() {
    if (!me().email || me().restricted) {
      return [
        row(T('Your profile'), me().restricted ? T('Your profile is private on this account.') : T('The home network uses one shared account.'), null),
        row(T('Watch Together'), T('You can share rooms by sending a link.'), null),
        row(T('Account'), T('Manage your sign-in and signed-in devices.'), h('button', { type: 'button', class: 'chip', onclick: () => openPage('you/account') }, T('Open Account'))),
      ];
    }
    const data = profiles.mineNow();
    if (!data && !loadError) profiles.mine().then(redraw, (err) => { loadError = err.message; redraw(); });
    const settings = me().settings || {};
    const supported = typeof settings.shareLiveActivity === 'boolean';
    const liveBlocked = data?.visibility === 'private'
      ? 'Right now is off while your profile is set to Only me.'
      : !data?.sections.some((s) => s.id === 'recent' && s.on)
        ? 'Right now is off while Recent activity is off. Listed rooms can still appear.'
        : null;
    const audience = [['public', T('Everyone')], ['friends', T('Friends')], ['private', T('Only me')]];
    const visibility = data && segmented(audience, data.visibility, (value) => {
      if (value !== data.visibility) save(() => profiles.savePrivacy({ visibility: value }), '#privacy-audience [aria-pressed="true"]');
    }, T('Who can see your profile'));
    if (visibility) {
      visibility.id = 'privacy-audience';
      for (const button of visibility.children) button.disabled = busy || readOnly();
    }
    const hiddenSearch = (data && !readOnly()) ? profiles.titleSearch({
      placeholder: T('Find a film or show to hide'),
      onPick: (card) => setHidden(`${card.type}:${card.id}`, true, '#privacy-hide-search'),
    }) : null;
    return [
      heading('Profile visibility'),
      row(T('Who can see your profile'), T('Default is Friends. Only me hides your profile details and your activity in Friends. Your name and picture can still appear around Lilin.'), visibility),
      note('Owners can open profiles for moderation. People with Activity access can see server activity logs.'),
      !data && (loadError ? notice(T('Couldn’t load your settings'), loadError, () => { loadError = null; redraw(); }) : note('Loading…')),

      heading('Activity and rooms'),
      data && sectionToggle(data, 'recent', 'Recent activity', 'Show your recent history on your profile and in Friends, and share your episode progress with friends.', supported),
      supported && data && accountToggle('shareLiveActivity', 'Live watching and reading',
        liveBlocked || 'Show what you’re watching or reading in Friends → Right now. Listed rooms have their own setting.',
        { inactive: Boolean(liveBlocked) }),
      supported ? titleActivity() : null,
      supported ? accountToggle('listWatchRooms', 'List new Watch Together rooms', 'Friends can find rooms you start. With this off, share the room link or invite people. You can change this for each room.') : note('Room and activity switches will appear after Lilin updates.'),
      supported && note('Activity sharing and new room listings are on by default.'),

      data && heading('On your profile'),
      data && note('All profile sections start on. Some also control what friends see in the Friends tab.'),
      ...(data ? PROFILE_SECTIONS.map(([key, label, hint]) => sectionToggle(data, key, label, hint, supported)) : []),

      data && heading('Hidden films and shows'),
      data && note('Hide individual titles from shared activity, likes and reviews. Your own history stays available.'),
      hiddenSearch && h('details', { class: 'set-details' }, h('summary', { id: 'privacy-hide-search' },
        h('span', { class: 'set-text set-label' }, T('Hide a film or show')), h('span', { class: 'set-details-chev', 'aria-hidden': 'true' })), hiddenSearch.node),
      data && !data.hidden?.length && note('No hidden titles.'),
      ...(data?.hidden || []).map(({ key, card }) => {
        const [type, id] = key.split(':');
        const title = card?.title || T(type === 'movie' ? 'Film #{0}' : 'Show #{0}', id);
        return row(title, null, h('button', { type: 'button', class: 'chip', 'aria-label': T('Show {0} again', title), disabled: busy || readOnly(),
          onclick: () => setHidden(key, false, '#privacy-hide-search') }, T('Show again')));
      }),

      heading('Other sharing'),
      row(T('Linked accounts'), T('Letterboxd, MyAnimeList and AniList are optional. Manage links and choose how much of a linked anime or manga list to show.'),
        h('button', { type: 'button', class: 'chip', disabled: readOnly(), onclick: (e) => profiles.openMine(e.currentTarget, { edit: true, focus: 'letterboxd' }) }, T('Edit profile'))),
      me().isOwner && accountToggle('allowViewAs', 'Let owners view Lilin as me', 'Allow other owners to see your account read-only. Off by default. Each visit is recorded in Activity.', { fallback: false }),
    ];
  }
  return { page, saving: () => busy };
}
