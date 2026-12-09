// Sends a file (or a byte range of one) as a response body, counted for House → Sharing.
import fs from 'node:fs';
import { pipeline } from 'node:stream';

// `track()` starts the count and returns { add(bytes), done() } (load.trackStream); it is only called while there
// is still someone to send to. A player that left while its piece was being made (a seek, a closed tab) used to
// be counted first, and piping into its closed response then threw ERR_STREAM_UNABLE_TO_PIPE before the count
// could end: the stream stayed "open" for good, so House → Sharing kept showing it and "someone is watching"
// never ended (downloads stayed on qBittorrent's slow limits until the next restart).
// Returns whether anything is being sent.
export function sendFileBody(res, file, { start, end, highWaterMark, track }) {
  if (res.destroyed || res.writableEnded) return false;
  const meter = track();
  const read = fs.createReadStream(file, { start, end, highWaterMark });
  read.on('data', (chunk) => meter.add(chunk.length));
  try {
    pipeline(read, res, () => meter.done()); // also ends the count when the player stops mid-way (a seek)
  } catch {
    read.destroy();
    meter.done();
    return false;
  }
  return true;
}
