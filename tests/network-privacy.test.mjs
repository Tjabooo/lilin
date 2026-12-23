import test from 'node:test';
import assert from 'node:assert/strict';

// The home's internet address is what Cloudflare Tunnel hides: /api/network gave it to every account, anywhere.
test('/api/network: the home’s internet address only for the owner and people at home', async (t) => {
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  globalThis.fetch = async (url) => ({ text: async () => (/ipv6|2606|api6/.test(String(url)) ? '2001:db8:1:2::5' : '198.51.100.7') });
  const { describeRequest } = await import('../src/network.js');
  const from = (ip) => ({ headers: ip ? { 'cf-connecting-ip': ip } : {}, socket: { remoteAddress: ip ? '127.0.0.1' : '192.168.1.20' } });

  const away = await describeRequest(from('203.0.113.9'));
  assert.deepEqual(away, { atHome: false, visitor: '203.0.113.9' });
  assert.doesNotMatch(JSON.stringify(away), /198\.51\.100\.7|2001:db8|127\.0\.0\.1/);

  const owner = await describeRequest(from('203.0.113.9'), { full: true });
  assert.equal(owner.homeIPv4, '198.51.100.7');
  assert.equal(owner.atHome, false);
  assert.equal((await describeRequest(from('198.51.100.7'))).homeIPv4, '198.51.100.7', 'at home through Cloudflare: it is their own address');
  assert.equal((await describeRequest(from(null))).atHome, true, 'straight from the home network');
});

test('a drawing from a comic source can draw but not run as a page of Lilin’s', async () => {
  const { imageGuard } = await import('../src/manga.js');
  for (const type of ['image/jpeg', 'image/png', 'image/webp', 'image/avif; q=1']) assert.deepEqual(imageGuard(type), {});
  for (const type of ['image/svg+xml', 'image/svg+xml; charset=utf-8', '', undefined]) assert.match(imageGuard(type)['Content-Security-Policy'], /default-src 'none'.*sandbox/);
});
