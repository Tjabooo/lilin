import test from 'node:test';
import assert from 'node:assert/strict';
import { providerGuard } from '../src/provider-health.js';
import { listing } from '../src/manga.js';
import { searchTorrents } from '../src/torrents.js';

for (const reason of ['key','login','quota','limited','incompatible','unreachable']) {
  test(reason+' is isolated, redacted, verified by a single half-open call', async () => {
    let clock = 100, requests = 0;
    const reports = [];
    const guard = providerGuard({ now: () => clock, report: (...args) => reports.push(args) });
    const fail = async () => { requests++; throw Object.assign(Error('PRIVATE'),{providerReason:reason}); };
    for(let i=0;i<20;i++) await assert.rejects(guard('one',fail));
    assert.equal(requests,reason==='unreachable'?3:1);
    assert.deepEqual(reports,[['[provider]','one',reason]]);
    assert.equal(await guard('other',async()=>42),42);
    clock+=3601000;
    let done;
    const probe=guard('one',()=>new Promise(resolve=>{done=resolve;}));
    await assert.rejects(guard('one',fail),{cooling:true});
    done('ok');
    assert.equal(await probe,'ok');
    assert.equal(reports.at(-1)[2],'recovered');
    assert.equal(await guard('one',async()=>43),43);
  });
}
test('missing titles never quarantine metadata search',async()=>{
  const guard=providerGuard();
  for(let i=0;i<8;i++) await assert.rejects(guard('tmdb',()=>{throw Object.assign(Error(),{resourceMissing:true});}),{resourceMissing:true});
});
test('incompatible comic extension stops requests across different pages, leaves other sources up',async t=>{
  let calls=0;
  t.mock.method(globalThis,'fetch',async(_,opts)=>{
    calls++;
    const bad=JSON.parse(opts.body).variables.s==='101';
    return Response.json(bad?{errors:[{message:'java/util/Object'}]}:{data:{fetchSourceManga:{mangas:[]}}});
  });
  for(let i=1;i<=12;i++) await assert.rejects(listing('101','POPULAR',i));
  assert.equal(calls,1);
  assert.deepEqual((await listing('102','POPULAR')).items,[]);
});
test('unreachable indexers stop after three failures per provider',async t=>{
  let calls=0;
  t.mock.method(globalThis,'fetch',async()=>{calls++;throw Error('offline');});
  for(let i=1;i<=3;i++) await assert.rejects(searchTorrents('fixture '+i,'movie'));
  const early=calls;
  for(let i=4;i<=9;i++) await assert.rejects(searchTorrents('fixture '+i,'movie'));
  assert.ok(early>0);
  assert.equal(calls,early);
});
test('a rejected OpenSubtitles key blocks further calls across titles',async t=>{
  const previous=process.env.OPENSUBTITLES_API_KEY;
  process.env.OPENSUBTITLES_API_KEY='fixture';
  t.after(()=>{ if(previous===undefined) delete process.env.OPENSUBTITLES_API_KEY; else process.env.OPENSUBTITLES_API_KEY=previous; });
  const {languagesForTitle}=await import('../src/subtitles.js?provider-test');
  let calls=0;
  t.mock.method(globalThis,'fetch',async()=>{calls++;return Response.json({},{status:401});});
  await assert.rejects(languagesForTitle({title:'one'}),/API key/);
  await assert.rejects(languagesForTitle({title:'two'}),{cooling:true});
  assert.equal(calls,1);
});
test('a replacement worker confirms a repaired credential exactly once on real traffic',async()=>{
  const events=[];
  const worker=()=>providerGuard({report:(_prefix,key,status)=>events.push([key,status])});
  await assert.rejects(worker()('tmdb',async()=>{throw Object.assign(Error(),{providerReason:'key'});}));
  const next=worker();
  for(let i=0;i<5;i++) await next('tmdb',async()=>42);
  assert.deepEqual(events,[['tmdb','key'],['tmdb','recovered']]);
});
