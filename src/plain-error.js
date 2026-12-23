// Error text on its way to a browser. ffmpeg, the file system and helper programs put the full path of what they were
// working on in their messages ("Error opening input file /srv/media/Films/…"), which tells everyone who sees the
// message how the server's disks and folders are laid out. The file's own name stays: it says which video it was about.
import os from 'node:os';

// A path starting at one of the machine's top folders (or a drive letter, or a UNC share), up to its last separator.
// Folder names may hold spaces, so a path runs until something a message puts after one: a quote, a colon or a line end.
const POSIX = /(^|[\s'"“”‘’(=:[])\/(?:home|srv|mnt|media|tmp|var|usr|opt|etc|root|run|data|app|dev|proc|Users|Volumes|private|volume\d+)\/(?:[^/\n'"“”‘’:]*\/)*/g;
const WINDOWS = /(^|[\s'"“”‘’(=[])(?:[A-Za-z]:\\|\\\\[^\\\s]+\\)(?:[^\\\n'"“”‘’:]*\\)*/g;

export function withoutPaths(text) {
  if (typeof text !== 'string' || !/[\\/]/.test(text)) return text;
  const home = os.homedir();
  let s = text;
  if (home && home.length > 1) s = s.split(`${home}/`).join('/home/~/'); // an account's folder outside /home
  return s.replace(POSIX, '$1').replace(WINDOWS, '$1');
}
