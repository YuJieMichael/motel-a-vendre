const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require('node:path').join(__dirname,'../app.js'),'utf8');
const controls=source.slice(source.indexOf('(function staffControls(){'));
const tick=()=>new Promise(resolve=>setImmediate(resolve));

function page(fetchImpl){
 const account={className:'nav-account'},children=[account],events={},calls=[],authEvents=new EventTarget();
 const actions={
  querySelector:selector=>children.find(node=>'.'+node.className===selector)||null,
  insertBefore(node,before){children.splice(before?children.indexOf(before):children.length,0,node);node.remove=()=>children.splice(children.indexOf(node),1);}
 };
 const document={
  visibilityState:'visible',
  querySelector:selector=>selector==='.header-actions'?actions:null,
  createElement:tag=>({tag,dataset:{}}),
  addEventListener:(name,fn)=>{events[name]=fn;}
 };
 vm.runInNewContext(controls,{
  document,window:{addEventListener:(name,fn)=>{events[name]=fn;}},AbortSignal,account:{events:authEvents},language:'fr',
  fetch:async(...args)=>{calls.push(args);return fetchImpl(...args);},
  t:key=>key==='staffManage'?'Gestion':key
 });
 return {children,events,calls,authChanged:()=>authEvents.dispatchEvent(new Event('auth'))};
}
const response=(status,body)=>({ok:status===200,json:async()=>body});

test('active staff get a management button without any browser storage hint',async()=>{
 for(const role of ['owner','operator']){
  const p=page(async()=>response(200,{email:'staff@example.com',role}));
  assert.equal(p.children.length,1,'hidden until the server confirms the role');
  await tick();
  assert.deepEqual(p.children.map(n=>n.className),['nav-admin','nav-account']);
  assert.equal(p.children[0].href,'/admin/?lang=fr');assert.equal(p.children[0].textContent,'Gestion');
  const [url,options]=p.calls[0];assert.equal(url,'/api/admin/me');
  assert.equal(options.credentials,'same-origin');assert.equal(options.cache,'no-store');
  p.events.focus();await tick();assert.equal(p.children.length,2,'never duplicates the button');
 }
});

test('normal sign-in shows the button immediately and normal sign-out removes it in the same page',async()=>{
 let active=false;
 const p=page(async()=>active?response(200,{email:'staff@example.com',role:'owner'}):response(401,{}));
 await tick();assert.equal(p.children.length,1);
 active=true;p.authChanged();await tick();assert.equal(p.children.length,2);
 active=false;p.authChanged();assert.equal(p.children.length,1);await tick();assert.equal(p.children.length,1);
});

test('a staff lookup started before sign-out cannot restore a stale management button',async()=>{
 let resolve,number=0;
 const p=page(async()=>++number===1?new Promise(r=>{resolve=r;}):response(401,{}));
 p.authChanged();resolve(response(200,{email:'staff@example.com',role:'owner'}));
 await tick();assert.equal(p.children.length,1);assert.equal(number,2);
});

test('visitors, buyer roles, unknown roles and service failures never get a management button',async()=>{
 for(const reply of [response(401,{}),response(503,{}),response(200,{email:'buyer@example.com',role:'buyer'}),response(200,{email:'x@example.com',role:'admin'}),response(200,{role:'owner'}),response(200,null)]){
  const p=page(async()=>reply);await tick();assert.equal(p.children.length,1);
 }
 const p=page(async()=>{throw Error('offline');});await tick();assert.equal(p.children.length,1);
});

test('returning from another page rechecks expired or revoked sessions',async()=>{
 let active=true;
 const p=page(async()=>active?response(200,{email:'staff@example.com',role:'owner'}):response(401,{}));
 await tick();assert.equal(p.children.length,2);
 active=false;p.events.pageshow({persisted:true});await tick();assert.equal(p.children.length,1);
 active=true;p.events.visibilitychange();await tick();assert.equal(p.children.length,2);
 active=false;p.events.focus();await tick();assert.equal(p.children.length,1);
});
