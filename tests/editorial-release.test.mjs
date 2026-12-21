
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import crypto from 'node:crypto';
import {openLocalD1} from '../deployment/local-d1.mjs';
import {handleLiveRequest} from '../release/live-worker.mjs';
import {invalidateCatalogue} from '../release/live-catalogue.mjs';
import {editorial,editorialVersion} from '../release/editorial-inputs.mjs';

const origin='https://motelavendre.ca';
const db=openLocalD1(':memory:',fileURLToPath(new URL('../d1/migrations',import.meta.url)));
const publicRoot=new URL('../release/public/',import.meta.url);
const types={html:'text/html',css:'text/css',js:'text/javascript',mjs:'text/javascript',jpg:'image/jpeg',webp:'image/webp',svg:'image/svg+xml'};
const env={ACCOUNTS:db,ASSETS:{async fetch(request){
 const url=new URL(request.url);
 const name=url.pathname.replace(/^\//,'')+(url.pathname.endsWith('/')?'index.html':'');
 try{
  const file=await fs.readFile(new URL(name,publicRoot));
  return new Response(request.method==='HEAD'?null:file,{headers:{'Content-Type':types[name.split('.').at(-1)]??'application/octet-stream'}});
 }catch{return new Response('Not found',{status:404});}
}}};
const request=(url,init)=>handleLiveRequest(new Request(origin+url,init),env);
test('approved content and photos are served from the release manifest',async()=>{
 assert.equal(Object.keys(editorial).length,114);
 for(const [path,entry] of Object.entries(editorial)){
  const result=await request(path),body=await result.text();
  assert.equal(result.status,200,path);
  assert.equal(result.headers.get('x-mav-editorial-version'),editorialVersion);
  assert.match(body,/<h1\b/,path);
  assert.match(body,new RegExp('rel="canonical" href="'+origin+path+'"'));
  assert.doesNotMatch(body,/MAV_EDITORIAL_LIVE_INVENTORY|\/src\/main\.tsx|supabase\.co/);
  const json=/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(body)?.[1];
  if(json){
   assert.doesNotThrow(()=>JSON.parse(json));
   assert.ok(result.headers.get('content-security-policy').includes(crypto.createHash('sha256').update(json).digest('base64')));
  }
  if(entry.robots.startsWith('noindex'))assert.match(result.headers.get('x-robots-tag'),/noindex/);
 }
 const photo=await request('/ressources/motel-nuitees/cover.jpg');
 assert.equal(photo.status,200);assert.equal(photo.headers.get('content-type'),'image/jpeg');
 assert.ok((await photo.arrayBuffer()).byteLength>1000);
 const calc=await request('/editorial/calculators.mjs');assert.equal(calc.status,200);
});
test('editorial catalogue uses D1 inventory and sitemap does not revive withdrawn properties',async()=>{
 invalidateCatalogue();
 const original=await request('/fr/proprietes/hotels-motels/');
 assert.match(await original.text(),/\/fr\/proprietes\/100021\//);
 await db.prepare("UPDATE listings SET status='draft' WHERE reference='100021'").run();
 invalidateCatalogue();
 const contents=await request('/fr/proprietes/hotels-motels/');
 assert.doesNotMatch(await contents.text(),/\/fr\/proprietes\/100021\//);
 const sitemap=await (await request('/sitemap.xml')).text();
 assert.match(sitemap,/\/ressources\/motel-nuitees\/fr\//);
 assert.match(sitemap,/\/fr\/proprietes\/hotels-motels\//);
 assert.match(sitemap,/\/fr\/proprietes\/<\/loc>/);
 assert.doesNotMatch(sitemap,/\/fr\/proprietes\/100021\/|\/fr\/compte\//);
 assert.equal((await request('/fr/proprietes/100021/')).status,404);
 const tracked=await request('/fr/proprietes/hotels-motels/?utm_source=test');
 assert.equal(tracked.headers.get('x-robots-tag'),null);
 const filter=await request('/fr/proprietes/hotels-motels/?q=motel');
 assert.match(filter.headers.get('x-robots-tag'),/noindex/);
});
test('private routes, canonical redirects, and HEAD behavior remain intact',async()=>{
 const page=await request('/fr/compte/');
 assert.match(page.headers.get('cache-control'),/no-store/);
 assert.match(page.headers.get('x-robots-tag'),/noindex/);
 assert.equal((await request('/admin/')).status,303);
 const redirect=await request('/ressources/motel-nuitees/fr/index.html');
 assert.equal(redirect.status,308);
 assert.equal(new URL(redirect.headers.get('location')).pathname,'/ressources/motel-nuitees/fr/');
 const head=await request('/ressources/motel-nuitees/fr/',{method:'HEAD'});
 assert.equal(head.status,200);assert.equal(await head.text(),'');
});
