// Sends a file (or a byte range of one) as a response body, counted for House → Sharing.
import fs from 'node:fs';
import { pipeline } from 'node:stream';

// `track()` starts the count and returns { add(bytes), done() } (load.trackStream); it is only called while there
// is still someone to send to. A player that left while its piece was being made (a seek, a closed tab) used to
// be counted first, and piping into its closed response then threw ERR_STREAM_UNABLE_TO_PIPE before the count
// could end: the stream stayed "open" for good, so House → Sharing kept showing it and "someone is watching"
// never ended (downloads stayed on qBittorrent's slow limits until the next restart).
// Returns whether anything is being sent.
export function sendFileBody(res, file, { start, end, highWaterMark, track, patch }) {
  if (res.destroyed || res.writableEnded) return false;
  const meter = track();
  const read = fs.createReadStream(file, { start, end, highWaterMark });
  // This listener runs before the pipe writes the chunk. A range or read can split the replacement.
  let at = start ?? 0;
  read.on('data', (chunk) => {
    if (patch && at < patch.at + patch.bytes.length && at + chunk.length > patch.at) {
      patch.bytes.copy(chunk, Math.max(0, patch.at - at), Math.max(0, at - patch.at));
    }
    at += chunk.length;
    meter.add(chunk.length);
  });
  try {
    pipeline(read, res, () => meter.done()); // also ends the count when the player stops mid-way (a seek)
  } catch {
    read.destroy();
    meter.done();
    return false;
  }
  return true;
}

// A picture from somewhere else (a comic source, a cover host), sent as it came: opened on its own, an SVG would
// run as a page of this site, so never with scripts. In a page's <img> nothing changes.
export const PICTURE_HEADERS = { 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox" };

// A small file from the cache as the response body. The file can go in between (the cache is cleaned): that ends
// this one response, where an error nobody listens for would end the server.
export const pipeFile = (res, file) => { fs.createReadStream(file).on('error', () => res.destroy()).pipe(res); };

// Aborts once the player has dropped this request, also when it already had by the time this is asked: the
// lines before it wait (probing, qBittorrent), and 'close' is not sent a second time. A Play now piece waits
// for the download for as long as the player asks, so a request dropped in that window waited for ever on a
// download that never came: its ffmpeg stayed up and the torrent stayed in Play now's download mode.
export function goneSignal(res) {
  const stop = new AbortController();
  if (res.destroyed) stop.abort();
  else res.once('close', () => stop.abort());
  return stop;
}
