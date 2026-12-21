'use strict';
const el = id => document.getElementById(id);
function add(parent, tag, text='', cls='') {
  const child=document.createElement(tag);
  child.textContent=text;
  child.className=cls;
  parent.append(child);
  return child;
}
function age(at) {
  const m=Math.floor((Date.now()/1000-at)/60);
  return !at?'Never':m<0?'Check clock':m<1?'Just now':m<60?m+'m ago':m<1440?Math.floor(m/60)+'h ago':Math.floor(m/1440)+'d ago';
}
function render(data) {
  const stale=!data.at || Math.abs(Date.now()/1000-data.at)>900;
  const items=[...data.items];
  if (data.delivery===false) items.unshift({text:'The last notification failed. Check SEELE and the updates channel.'});
  el('title').textContent=stale?'Report overdue':items.length?items.length+' to review':'All checks clear';
  el('title').className=stale||items.length?'alert':'good';
  el('stamp').textContent='Last check · '+age(data.at)+(stale?' · Actions paused':'');
  el('checks').textContent=[...data.checks,...(data.fleet||[])].join(' · ');
  for(const id of ['issues','risk','copies','history','actions']) el(id).replaceChildren();
  if (!items.length) el('issues').textContent=stale?'Current state unknown.':'Nothing outstanding.';
  const ci=items.filter(item=>item.text.includes('maintainers have failing checks'));
  let more;
  for(const item of items) {
    if(ci.includes(item)) continue;
    const row=add(el('issues'),'article');
    const link=item.text.match(/https:\/\/github\.com\/\S+$/)?.[0];
    add(row,'p',link?item.text.slice(0,-link.length):item.text);
    if(link) add(row,'a','Open on GitHub ↗').href=link;
    if(item.first) add(row,'small','First seen · '+age(item.first));
  }
  if(ci.length) {
    more=add(el('issues'),'details');
    add(more,'summary','Failing project checks · '+ci.length);
    for(const item of ci) {
      const row=add(more,'article');
      const [name,link]=item.text.split(' at https://github.com/');
      add(row,'p',name);
      if(link) add(row,'a','Open checks ↗').href='https://github.com/'+link;
    }
  }
  for(const text of data.risk||[]) add(el('risk'),'p',text,'muted');
  for(const copy of data.backups) {
    const row=add(el('copies'),'article');
    const pair=add(row,'div','','pair');
    add(pair,'strong',copy.label);
    add(pair,'span',age(copy.at),!copy.at||/Unverified/.test(copy.detail)||Date.now()/1000-copy.at>(copy.label.includes('restore')?35:2)*86400?'alert':'');
    add(row,'small',copy.detail+(copy.at?' · '+new Date(copy.at*1000).toLocaleString():''));
  }
  for(const item of data.history.slice(0,20)) {
    const row=add(el('history'),'article');
    add(row,'small',age(item.at));
    add(row,'p',item.text);
  }
  if(!data.history.length) el('history').textContent='No interventions recorded.';
  const names={copy:'Back up server settings',drill:'Test restore',recheck:'Retry one failed service'};
  for(const action of stale?[]:data.actions) {
    if(!Object.hasOwn(names,action)) continue;
    const b=add(el('actions'),'button',names[action]);
    b.onclick=async()=>{
      b.disabled=true;
      try {
        const r=await fetch('/api/admin/watch',{method:'POST',headers:{'Content-Type':'application/json','X-Watch-Action':'1'},body:JSON.stringify({action})});
        el('reply').textContent=r.status===202?'Queued for the next check. Look under Repairs in a few minutes.':(await r.json()).error;
      } catch { el('reply').textContent='Could not confirm. Refresh to check.'; }
    };
  }
}
async function refresh() {
  try {
    const r=await fetch('/api/admin/watch',{cache:'no-store'});
    if(!r.ok) throw Error();
    render(await r.json());
  } catch {
    el('title').textContent='Report unavailable';
    el('title').className='alert';
    el('stamp').textContent='Check your sign-in and the Watch timer.';
    for(const id of ['issues','risk','copies','checks','history','actions']) el(id).replaceChildren();
  }
}
el('refresh').onclick=refresh;
window.addEventListener('pageshow',refresh);
window.addEventListener('pagehide',()=>{ for(const id of ['issues','risk','copies','checks','history','actions']) el(id).replaceChildren(); });
setInterval(()=>{if(!document.hidden) refresh();},60000);
