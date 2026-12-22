// Connection-based choice (public/connection.js): which version and stream fit a viewer's measured speed.
import assert from 'node:assert/strict';
const c = await import('../public/connection.js');
const v = [{ id: '4k', kbps: 24000 }, { id: 'hd', kbps: 8700 }];
assert.equal(c.versionForSpeed(v, 100).id, '4k');
assert.equal(c.versionForSpeed(v, 20).id, 'hd');
assert.equal(c.versionForSpeed(v, 5).id, 'hd');
assert.equal(c.streamFor(8700, 20, 1080), null);
assert.equal(c.streamFor(8700, 5, 1080), '720');
assert.equal(c.streamFor(24000, 12, 2160), '1080');
assert.equal(c.streamFor(24000, 6, 2160), '720');
assert.equal(c.streamFor(8182, 1.8, 1080), '480'); // dave 12-13: 720p froze on 1.8 Mbps
assert.equal(c.streamFor(24000, 3, 2160), '480');
assert.equal(c.slowForUhd(20), true); assert.equal(c.slowForUhd(80), false);
// A live "hd" stream weighs more than the HEVC it is made from (True Detective S01 in Firefox, 2026-12-22).
const td = { kbps: 5460, height: 1080, live: 'hd' };
assert.equal(c.rateOf(td), 12000);
assert.equal(c.rateOf({ ...td, live: null }), 5460);
assert.equal(c.rateOf({ kbps: 5460 }), 5460); // a server that doesn't say
assert.equal(c.rateOf({ kbps: 2000, live: 'hd' }), 4400);
assert.equal(c.rateOf({ kbps: 40000, live: 'hd' }), 12000); // 4K comes down as 1080p
assert.equal(c.rateOf(null), 0);
assert.equal(c.streamFor(c.rateOf(td), 12, 1080), '1080'); // used to count as fitting, and froze
assert.equal(c.streamFor(c.rateOf(td), 30, 1080), null);
assert.equal(c.streamFor(c.rateOf(td), 10.29, 1080), '1080'); // one step down after freezes, not straight to 720p
