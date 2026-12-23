// Error text on its way to a page: node's and ffmpeg's messages hold whole paths ("EACCES: permission denied, open
// '/srv/media/Films/Dune.mkv'"). People see the file's name only; the log keeps the full line.
// A path is two folders deep or more, so "and/or", "24/7" and web addresses stay as they are.
const PATH = /(?<![\w:/\\.])(?:[A-Za-z]:)?(?:[\\/](?!\s)[^\\/:*?"<>|'\n]+)+[\\/]([^\\/:*?"<>|'\n]*)/g;
export const withoutPaths = (text) => String(text ?? '').replace(PATH, (whole, name) => name || 'the folder');
