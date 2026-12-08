// Comments on profiles (src/profile-comments.js): who can delete, the length limit, newest first, paging, the burst limit.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as accounts from '../src/accounts.js';
import * as friends from '../src/friends.js';
import * as profiles from '../src/profiles.js';
import * as comments from '../src/profile-comments.js';

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-comments-'));
  accounts.initAccounts({ dataDir: dir, adminEmails: [], mediaDir: null });
  friends.initFriends();
  profiles.initProfiles();
  const make = (email, name) => accounts.updateMe(accounts.userFor({ headers: { 'cf-access-authenticated-user-email': email } }), { name });
  return { anna: make('anna@example.test', 'Anna'), ben: make('ben@example.test', 'Ben'), cleo: make('cleo@example.test', 'Cleo') };
}

test('Comments is a profile section, on by default and last for old profiles', () => {
  assert.ok(profiles.SECTIONS.includes('comments'));
  const s = profiles.cleanSections([{ id: 'favorites', on: true }]);
  assert.deepEqual(s.at(-1), { id: 'comments', on: true });
});

test('comments list newest first, with author and who may delete', () => {
  const { anna, ben, cleo } = setup();
  comments.add(ben, anna.id, 'first', 1000);
  comments.add(cleo, anna.id, '  second\r\n\n\n\nline  ', 2000);
  const asAnna = comments.list(anna, anna.id);
  assert.equal(asAnna.total, 2);
  assert.deepEqual(asAnna.comments.map((c) => c.text), ['second\n\nline', 'first']);
  assert.equal(asAnna.comments[0].author.name, 'Cleo');
  assert.ok(asAnna.comments.every((c) => c.canDelete)); // her own page
  const asBen = comments.list(ben, anna.id);
  assert.deepEqual(asBen.comments.map((c) => c.canDelete), [false, true]); // only his own
});

test('delete: author and profile owner yes, others no', () => {
  const { anna, ben, cleo } = setup();
  const a = comments.add(ben, anna.id, 'hi', 1000);
  const b = comments.add(ben, anna.id, 'again', 2000);
  assert.throws(() => comments.remove(cleo, a.id), { status: 403 });
  assert.equal(comments.remove(anna, a.id), anna.id);
  assert.equal(comments.remove(ben, b.id), anna.id);
  assert.throws(() => comments.remove(ben, b.id), { status: 404 });
  assert.equal(comments.list(anna, anna.id).total, 0);
});

test('empty and too long comments are refused; a burst is limited', () => {
  const { anna, ben } = setup();
  assert.throws(() => comments.add(ben, anna.id, '   \n '), { status: 400 });
  assert.throws(() => comments.add(ben, anna.id, 'x'.repeat(comments.MAX_COMMENT + 1)), { status: 400 });
  for (let i = 0; i < 5; i++) comments.add(ben, anna.id, `n${i}`, 500_000 + i);
  assert.throws(() => comments.add(ben, anna.id, 'one too many', 500_010), { status: 429 });
  assert.ok(comments.add(ben, anna.id, 'a minute later', 561_000));
});

test('paging: 20 at a time', () => {
  const { anna, cleo } = setup();
  for (let i = 0; i < 23; i++) comments.add(cleo, anna.id, `c${i}`, 1_000_000 + i * 61_000);
  const first = comments.list(anna, anna.id);
  assert.equal(first.comments.length, 20);
  assert.equal(first.more, true);
  const rest = comments.list(anna, anna.id, { offset: 20 });
  assert.deepEqual(rest.comments.map((c) => c.text), ['c2', 'c1', 'c0']);
  assert.equal(rest.more, false);
});

test('replies: one level, oldest first, a reply to a reply joins the thread, deleting the comment takes them', () => {
  const { anna, ben, cleo } = setup();
  const top = comments.add(ben, anna.id, 'hello', 2_000_000);
  const r1 = comments.add(anna, anna.id, 'hi ben', 2_100_000, top.id);
  const r2 = comments.add(cleo, anna.id, 'me too', 2_200_000, r1.id);
  assert.deepEqual(r2.replyingTo, { id: r1.id, authorId: anna.id });
  assert.equal(r2.parent, top.id);
  const l = comments.list(ben, anna.id);
  assert.equal(l.total, 3);
  assert.equal(l.comments.length, 1);
  assert.deepEqual(l.comments[0].replies.map((x) => x.text), ['hi ben', 'me too']);
  assert.throws(() => comments.add(ben, cleo.id, 'wrong page', 2_300_000, top.id), { status: 404 });
  comments.like(cleo, anna.id, r1.id, true);
  comments.remove(anna, top.id);
  assert.equal(comments.list(anna, anna.id).total, 0);
});

test('likes: count and own mark, idempotent, only on that page', () => {
  const { anna, ben, cleo } = setup();
  const c = comments.add(ben, anna.id, 'like me', 3_000_000);
  assert.deepEqual(comments.like(anna, anna.id, c.id, true), { likes: 1, liked: true });
  assert.deepEqual(comments.like(anna, anna.id, c.id, true), { likes: 1, liked: true });
  assert.deepEqual(comments.like(cleo, anna.id, c.id, true), { likes: 2, liked: true });
  assert.deepEqual(comments.like(anna, anna.id, c.id, false), { likes: 1, liked: false });
  assert.equal(comments.list(cleo, anna.id).comments[0].liked, true);
  assert.equal(comments.list(ben, anna.id).comments[0].liked, false);
  assert.throws(() => comments.like(anna, ben.id, c.id, true), { status: 404 });
});

test('reports: not your own, only on that page', () => {
  const { anna, ben } = setup();
  const c = comments.add(ben, anna.id, 'rude', 4_000_000);
  assert.deepEqual(comments.reportable(anna, anna.id, c.id), { id: c.id, text: 'rude', author: 'Ben' });
  assert.throws(() => comments.reportable(ben, anna.id, c.id), { status: 400 });
  assert.throws(() => comments.reportable(anna, ben.id, c.id), { status: 404 });
});

// A real PNG (solid colour) built here, so the picture tests need nothing but ffmpeg.
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import * as pictures from '../src/comment-images.js';
function realPng(w, h) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const t = Buffer.from(type, 'ascii'); const out = Buffer.alloc(12 + data.length); out.writeUInt32BE(data.length, 0); t.copy(out, 4); data.copy(out, 8); out.writeUInt32BE(crc(Buffer.concat([t, data])), 8 + data.length); return out; };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const rows = Buffer.alloc((w * 3 + 1) * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rows.set([200, 60, 30], y * (w * 3 + 1) + 1 + x * 3);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}
const hasFfmpeg = spawnSync(process.env.FFMPEG || 'ffmpeg', ['-version'], { windowsHide: true }).status === 0;

test('pictures: checked by their bytes, fitted size, limited per hour', () => {
  assert.throws(() => pictures.checkPicture(Buffer.from('<svg></svg>')), (e) => e.status === 415);
  assert.throws(() => pictures.checkPicture(Buffer.alloc(0)), (e) => e.status === 400);
  assert.equal(pictures.checkPicture(realPng(40, 30)).width, 40);
  assert.deepEqual(pictures.fitted(3200, 1600), { width: 1600, height: 800 });
  assert.deepEqual(pictures.fitted(300, 200), { width: 300, height: 200 });
  pictures.resetPictureLimits();
  for (let i = 0; i < pictures.IMAGES_PER_HOUR; i++) assert.ok(pictures.allowPicture(7, 1000));
  assert.equal(pictures.allowPicture(7, 1000), false);
  assert.ok(pictures.allowPicture(7, 1000 + 3600_001));
});

test('a comment with only a picture: posted, served, gone with the comment', { skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const { anna, ben } = setup();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-comment-pics-'));
  pictures.initCommentImages({ dataDir: dir });
  assert.throws(() => comments.add(ben, anna.id, '   ', 5000), (e) => e.status === 400); // no text, no picture
  const pic = await pictures.preparePicture(realPng(64, 48));
  const c = comments.add(ben, anna.id, '', 5000, null, pic);
  assert.equal(c.text, '');
  assert.deepEqual(c.image, { url: `/api/profiles/${anna.id}/comments/${c.id}/image`, width: 64, height: 48 });
  assert.equal(comments.pictureOf(anna.id, c.id), c.id);
  assert.equal(comments.pictureOf(ben.id, c.id), null); // not on that page
  const file = pictures.pictureFile(c.id);
  assert.ok(file && fs.statSync(file.file).size > 0);
  assert.match(comments.reportable(anna, anna.id, c.id).text, /picture/);
  const reply = comments.add(anna, anna.id, 'nice', 5001, c.id, await pictures.preparePicture(realPng(20, 20)));
  assert.ok(pictures.pictureFile(reply.id));
  comments.remove(anna, c.id); // the comment and its reply, pictures too
  assert.equal(pictures.pictureFile(c.id), null);
  assert.equal(pictures.pictureFile(reply.id), null);
  // a comment that fails takes its waiting picture with it
  const lost = await pictures.preparePicture(realPng(20, 20));
  assert.throws(() => comments.add(ben, anna.id, 'x'.repeat(comments.MAX_COMMENT + 1), 5002, null, lost), (e) => e.status === 400);
  assert.equal(fs.existsSync(lost.file), false);
});

test('a GIF keeps moving: animated WebP, fitted in ANIM_BOX', { skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-comment-gif-'));
  pictures.initCommentImages({ dataDir: dir });
  const gifFile = path.join(dir, 'in.gif');
  spawnSync(process.env.FFMPEG || 'ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=800x400:rate=10', '-t', '1', '-y', gifFile], { windowsHide: true });
  const gif = fs.readFileSync(gifFile);
  assert.deepEqual(pictures.gifSize(gif), { kind: 'gif', width: 800, height: 400, animated: true });
  assert.equal(pictures.checkPicture(gif).kind, 'gif');
  const pic = await pictures.preparePicture(gif);
  assert.equal(pic.ext, 'webp');
  assert.deepEqual([pic.width, pic.height], [pictures.ANIM_BOX, pictures.ANIM_BOX / 2]);
  const out = fs.readFileSync(pic.file);
  assert.equal(out.toString('ascii', 12, 16), 'VP8X');
  assert.ok(out[20] & 0x02, 'animated');
  pictures.dropPicture(pic);
});
