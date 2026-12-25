// Go to: places and settings findable by name in search ("subtitles", "logga ut", "tv code"). Pure (no DOM).
// Each place points at a route (routes.js) or an action app.js runs (PLACE_ACTIONS there). Who sees a place is
// the route's own rule unless the place narrows it with who(me, status). Labels are English and go through T();
// syn holds extra words people type, per language. tests/routes-places.test.mjs checks every route has a place,
// every label has Swedish and every action is handled.
import { ROUTES, allowedRoute } from './routes.js';

// Things a place can do instead of opening a route (handled by PLACE_ACTIONS in app.js).
export const ACTIONS = ['whats-new', 'wrapped', 'pick', 'profile', 'manage-downloads', 'channels', 'torrents'];

const syn = (en, sv) => ({ en, sv });

export const PLACES = [
  { id: 'discover', route: 'discover', syn: syn(['home', 'browse', 'trending', 'films', 'shows', 'genres'], ['hem', 'bläddra', 'trendar', 'filmer', 'serier', 'genrer']) },
  { id: 'books', route: 'books', syn: syn(['ebooks', 'epub', 'pdf', 'novels', 'reader', 'gutenberg', 'upload a book'], ['böcker', 'e-böcker', 'romaner', 'läsare', 'ladda upp en bok']) },
  { id: 'read', route: 'read', syn: syn(['manga', 'manhwa', 'manhua', 'webtoon', 'comics', 'chapters'], ['läsa', 'serier', 'kapitel']) },
  { id: 'live', route: 'live', syn: syn(['tv', 'seele tv', 'channels', 'guide', 'live tv'], ['tv', 'kanaler', 'tablå']) },
  { id: 'instant', route: 'discover/instant', syn: syn(['instant', 'on lilin', 'on the server', 'ready to watch', 'library', 'my titles', 'collection'], ['direkt', 'på lilin', 'på servern', 'redo att se', 'bibliotek', 'mina titlar', 'samling']) },
  { id: 'saved', route: 'discover', label: 'My list', syn: syn(['my list', 'saved', 'watchlist', 'following', 'new episodes', 'continue watching'], ['min lista', 'sparat', 'sparad till senare', 'följer', 'nya avsnitt', 'fortsätt titta']) },
  { id: 'you', route: 'you', syn: syn(['settings', 'preferences', 'me', 'my account'], ['inställningar', 'jag', 'mitt konto']) },
  { id: 'history', route: 'you/history', syn: syn(['diary', 'watched', 'what i watched', 'recently watched', 'watch history'], ['historik', 'dagbok', 'sett', 'vad jag sett', 'tittarhistorik']) },
  { id: 'ratings', route: 'you/ratings', syn: syn(['reviews', 'my reviews', 'stars', 'my ratings'], ['betyg', 'recensioner', 'mina recensioner', 'stjärnor']) },
  { id: 'waiting', route: 'you/waiting', syn: syn(['get it when it’s out', 'not out yet', 'notify me', 'no seeders', 'nobody sharing', 'coming soon', 'waits'], ['hämta när den kommer ut', 'inte ute än', 'meddela mig', 'inga seeders', 'ingen delar', 'väntar på']) },
  { id: 'offline', route: 'you/offline', syn: syn(['downloads', 'saved videos', 'copies on this phone', 'to phone', 'download to phone', 'watch offline', 'airplane mode', 'flight', 'no internet'], ['nedladdningar', 'sparade videor', 'kopior på den här telefonen', 'till telefonen', 'titta offline', 'flygplansläge', 'flyg', 'utan internet']) },
  { id: 'liked', route: 'you/liked', syn: syn(['likes', 'thumbs up', 'favourites', 'favorites'], ['gillat', 'gillade', 'tummen upp', 'favoriter']) },
  { id: 'activity', route: 'you/activity', syn: syn(['what happened', 'log', 'history of everyone'], ['aktivitet', 'logg', 'vad som hänt']) },
  { id: 'house-activity', route: 'house/activity', syn: syn(['what happened', 'log', 'history of everyone'], ['aktivitet', 'logg', 'vad som hänt']) },
  { id: 'pulse', route: 'you/pulse', syn: syn(['playback health', 'stalls', 'buffering', 'stuttering', 'rough sessions', 'problems'], ['puls', 'uppspelning', 'buffring', 'hackar', 'problem', 'hälsa']) },
  { id: 'house-pulse', route: 'house/pulse', syn: syn(['playback health', 'stalls', 'buffering', 'stuttering', 'rough sessions', 'problems'], ['puls', 'uppspelning', 'buffring', 'hackar', 'problem', 'hälsa']) },
  { id: 'friends-feed', route: 'friends', syn: syn(['feed', 'friends activity', 'social', 'what friends watched', 'this week', 'leaderboard', 'friends picks'], ['flöde', 'vänners aktivitet', 'socialt', 'vad vänner sett', 'den här veckan', 'topplista', 'vänners tips']) },
  { id: 'friends', route: 'you/friends', syn: syn(['friend requests', 'add a friend', 'find someone'], ['vänner', 'vänförfrågningar', 'lägg till en vän']) },
  { id: 'together', route: 'you/together', syn: syn(['watch together', 'rooms', 'watch party', 'parties', 'join a friend'], ['titta tillsammans', 'rum', 'tittarfest']) },
  { id: 'moments', route: 'you/moments', syn: syn(['clips from films', 'shared with you'], ['ögonblick', 'delat med dig']) },
  { id: 'invite', route: 'you/invite', syn: syn(['invite link', 'invite someone'], ['bjud in', 'inbjudningslänk']) },
  { id: 'account', route: 'you/account', syn: syn(['sign out', 'log out', 'password', 'change password'], ['logga ut', 'lösenord', 'byt lösenord', 'konto']) },
  { id: 'privacy', route: 'you/privacy', syn: syn(['sharing', 'profile visibility', 'hidden titles', 'live activity', 'private rooms'], ['delning', 'profilsynlighet', 'dolda titlar', 'aktivitet', 'privata rum']) },
  { id: 'look', route: 'you/look', syn: syn(['language', 'theme', 'colours', 'colors', 'appearance', 'swedish', 'english'], ['språk', 'tema', 'färger', 'utseende', 'svenska', 'engelska']) },
  { id: 'watching', route: 'you/watching', syn: syn(['subtitles', 'intros', 'skip intro', 'theme music', 'start page', 'open lilin on', 'filler', 'skip filler', 'anime filler'], ['undertexter', 'intron', 'hoppa över intro', 'ledmotiv', 'startsida', 'öppna lilin på', 'filler', 'hoppa över filler']) },
  { id: 'taste', route: 'you/taste', syn: syn(['for you', 'recommendations', 'suggestions', 'genres', 'favourite genres', 'favorite genres', 'what i like', 'favourites', 'favorites'], ['för dig', 'rekommendationer', 'förslag', 'genrer', 'favoritgenrer', 'vad jag gillar', 'favoriter', 'din smak']) },
  { id: 'history-cleanup', route: 'you/history-cleanup', syn: syn(['remove from history', 'delete history', 'test clicks', 'clear history', 'watch history'], ['ta bort från historiken', 'radera historik', 'rensa historik', 'testklick']) },
  { id: 'devices', route: 'you/devices', syn: syn(['notifications', 'push', 'tv code', 'sign in on a tv', 'sign in a computer', 'qr code', 'scan', 'android tv', 'jellyfin'], ['aviseringar', 'notiser', 'tv-kod', 'logga in på en tv', 'logga in en dator', 'qr-kod', 'skanna']) },
  { id: 'download-settings', route: 'you/download-settings', syn: syn(['quality', 'download settings', 'download quality', 'largest download', 'audio language', '4k'], ['kvalitet', 'nedladdningar', 'största nedladdning', 'ljudspråk']) },
  { id: 'ideas', route: 'you/ideas', syn: syn(['idea box', 'bug', 'feedback', 'suggestion', 'something is off'], ['idélåda', 'bugg', 'förslag', 'något är fel']) },
  { id: 'house', route: 'house', syn: syn(['owner', 'admin', 'server', 'tools'], ['ägare', 'server', 'verktyg']) },
  { id: 'downloads', route: 'house/downloads', syn: syn(['transfers', 'downloading', 'copies for phones'], ['nedladdningar', 'laddar ner', 'kopior till telefonen']) },
  { id: 'machines', route: 'house/machines', syn: syn(['vpn', 'power', 'disks', 'status', 'sharing', 'overview', 'uptime', 'tvs', 'update the tvs', 'is everything okay', 'check'], ['maskiner', 'tv-apparater', 'uppdatera tv', 'är allt okej', 'kontrollera', 'ström', 'diskar', 'översikt', 'delning']) },
  { id: 'notes', route: 'house/notes', syn: syn(['note', 'notebook'], ['anteckningar', 'anteckning']) },
  { id: 'clips', route: 'house/clips', syn: syn(['clips', 'game clips', 'trim', 'share a clip'], ['klipp', 'spelklipp', 'trimma']) },
  { id: 'editor', route: 'house/editor', syn: syn(['editor', 'video editor', 'edit a video', 'montage', 'uploads'], ['redigerare', 'redigera video', 'montage', 'uppladdningar']) }, // editor
  { id: 'people', route: 'house/people', syn: syn(['who may sign in', 'users', 'members', 'permissions', 'restrict', 'can download', 'access'], ['personer', 'användare', 'behörigheter', 'begränsa', 'åtkomst']) },
  { id: 'storage', route: 'house/storage', syn: syn(['who downloaded what', 'disk space', 'space', 'files', 'delete downloads', 'server downloads'], ['lagring', 'vem laddade ner vad', 'diskutrymme', 'utrymme', 'filer', 'radera nedladdningar']) },
  { id: 'idea-inbox', route: 'house/ideas', syn: syn(['feedback', 'ideas', 'idea inbox', 'scout', 'suggestions', 'bugs'], ['feedback', 'idéer', 'förslag', 'buggar', 'inkorg']) },
  { id: 'rules', route: 'house/rules', syn: syn(['clean-up', 'cleanup', 'auto-delete', 'staying signed in', 'colours for new people'], ['serverregler', 'städning', 'radera automatiskt', 'förbli inloggad']) },
  { id: 'screen-time', route: 'house/screen-time', syn: syn(['screentime', 'usage', 'apps'], ['skärmtid', 'appar', 'användning']) },
  // actions: open something over the page
  { id: 'whats-new', action: 'whats-new', label: 'What’s new', who: (me, s) => Boolean(s?.whatsNew), syn: syn(['updates', 'release notes', 'changelog'], ['nyheter', 'uppdateringar']) },
  { id: 'wrapped', action: 'wrapped', label: 'Lilin Wrapped', who: (me) => Boolean(me), syn: syn(['wrapped', 'your year', 'year in review'], ['ditt år', 'året som gått']) },
  { id: 'pick', action: 'pick', label: 'Pick together', who: (me) => Boolean(me), syn: syn(['match', 'swipe', 'choose a film together'], ['välj tillsammans', 'matcha', 'swipa']) },
  { id: 'profile', action: 'profile', label: 'Your profile', who: (me) => Boolean(me?.email), syn: syn(['public page', 'my page', 'username', 'bio'], ['profil', 'din sida', 'användarnamn']) },
  { id: 'manage-downloads', action: 'manage-downloads', label: 'Manage downloads', who: (me, s) => Boolean(s?.admin), syn: syn(['server downloads', 'qbittorrent', 'transfers'], ['hantera nedladdningar', 'serverns nedladdningar']) },
  { id: 'channels', action: 'channels', label: 'Your channels', who: (me, s) => Boolean(s?.admin && s.liveTv !== false), syn: syn(['edit channels', 'seele tv channels'], ['dina kanaler', 'ändra kanaler']) },
  { id: 'torrents', action: 'torrents', label: 'Find torrents', who: (me, s) => Boolean(s?.admin && s.torrents && s.downloads), syn: syn(['torrent', 'search torrents'], ['sök torrents']) },
];

export const placeLabel = (p) => p.label || ROUTES[p.route]?.label || p.id;

// May this person see the place? Its route's rule, narrowed by who().
export const placeShown = (p, me, status) => (p.route ? allowedRoute(p.route, me, status) : true) && (!p.who || p.who(me, status));

const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

// Places matching what was typed, best first: the name (in the chosen language and English), then the extra words.
export function matchPlaces(query, { me, status, T = (s) => s, lang = 'en', limit = 4 } = {}) {
  const q = fold(query);
  if (!q) return [];
  const score = (p) => {
    const names = [fold(T(placeLabel(p))), fold(placeLabel(p))];
    if (names.some((n) => n.startsWith(q))) return 4;
    if (names.some((n) => n.split(/\s+/).some((w) => w.startsWith(q)))) return 3;
    const words = [...(p.syn?.[lang] || []), ...(lang === 'en' ? [] : p.syn?.en || [])].map(fold);
    if (words.some((w) => w.startsWith(q))) return 2;
    if (q.length >= 3 && [...names, ...words].some((w) => w.includes(q))) return 1;
    return 0;
  };
  return PLACES.filter((p) => placeShown(p, me, status))
    .map((p) => [p, score(p)]).filter(([, s]) => s > 0)
    .sort((a, b) => b[1] - a[1]).slice(0, limit).map(([p]) => p);
}

// Shortcuts shown under the empty search field: a few useful places for this person.
const DEFAULTS = ['instant', 'watching', 'devices', 'friends', 'pick', 'downloads', 'look', 'machines', 'people', 'account'];
export const defaultPlaces = (me, status, limit = 6) => DEFAULTS.map((id) => PLACES.find((p) => p.id === id))
  .filter((p) => p && placeShown(p, me, status)).slice(0, limit);
