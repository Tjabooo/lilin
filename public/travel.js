// Download to phone on the page: the words for each copy's state and the list summary.
// The server makes and keeps the copies (src/travel.js).
import { T } from './i18n.js';

const pad = (n) => String(n).padStart(2, '0');

// "Dune (2021)", "Severance S01 E03".
export function travelTitle(f) {
  const name = f.filmTitle || f.title || f.name || T('Video');
  if (f.season != null && f.episode != null) return `${name} S${pad(f.season)} E${pad(f.episode)}`;
  return f.year && f.season == null ? `${name} (${f.year})` : name;
}

// "About 450 MB" from the server's estimate; the real size once the copy exists.
export function sizeWords(item, fmtBytes) {
  if (item.state === 'ready' && item.size) return fmtBytes(item.size);
  return item.estimate ? T('About {0}', fmtBytes(item.estimate)) : '';
}

// "about 4 min left" while a copy is being made.
export function timeLeft(secs) {
  if (secs < 60) return T('under a minute left');
  return T('about {0} min left', Math.round(secs / 60));
}

// A download can take hours; a copy being made (timeLeft) never does.
export function etaWords(secs) {
  if (secs < 5400) return timeLeft(secs);
  return T('about {0} h left', Math.round(secs / 3600));
}

export function stateWords(item) {
  switch (item.state) {
    case 'ready': return T('Ready to download');
    case 'making': {
      const made = item.percent != null ? T('Making it… {0}%', item.percent) : T('Making it…');
      return item.eta ? `${made} · ${timeLeft(item.eta)}` : made;
    }
    case 'queued': return item.ahead > 0 ? (item.ahead === 1 ? T('Next in line') : T('Waiting its turn · {0} before it', item.ahead)) : T('Waiting its turn');
    // Not on the server yet: what its download is doing (src/travel-waits.js).
    case 'waiting':
      if (item.step === 'downloading') return [T('Downloading… {0}%', item.percent), item.eta ? etaWords(item.eta) : item.slow && T('slow right now')].filter(Boolean).join(' · ');
      if (item.step === 'finishing') return T('Downloaded. Your copy is next');
      if (item.step === 'searching') return T('Finding the best copy…');
      return T('Starts when the download finishes');
    case 'failed': if (item.kind === 'wait') return T('Couldn’t find a copy that downloads. Try again, now or a bit later.');
      return T('Couldn’t make it{0}', item.error ? `: ${item.error}` : '');
    default: return T('Not on the server right now');
  }
}

// "3 for your phone · 1 ready · 1 being made" (`count` replaces the first part, e.g. "3 copies" in the list itself)
export function travelSummary(items, count) {
  if (!items?.length) return '';
  const ready = items.filter((i) => i.state === 'ready').length;
  const busy = items.filter((i) => i.state === 'making' || i.state === 'queued' || i.state === 'waiting').length;
  const failed = items.filter((i) => i.state === 'failed').length;
  return [count || T('{0} for your phone', items.length), ready && T('{0} ready', ready), busy && T('{0} being made', busy), failed && T('{0} failed', failed)]
    .filter(Boolean).join(' · ');
}

// Newest request first, but what can be downloaded now on top.
export function travelOrder(items) {
  const rank = { ready: 0, making: 1, queued: 2, waiting: 3, failed: 4, none: 5 };
  return [...items].sort((a, b) => (rank[a.state] ?? 6) - (rank[b.state] ?? 6) || (b.requestedAt || 0) - (a.requestedAt || 0));
}
