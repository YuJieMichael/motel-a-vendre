import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {openLocalD1} from '../deployment/local-d1.mjs';
import {handleLiveRequest} from '../release/live-worker.mjs';
import {invalidateCatalogue} from '../release/live-catalogue.mjs';
import {theme} from '../release/public-theme-inputs.mjs';

const origin='https://motelavendre.ca';
const db=openLocalD1(':memory:',fileURLToPath(new URL('../d1/migrations',import.meta.url)));
const env={ACCOUNTS:db,ASSETS:{async fetch(request){
 const path=new URL(request.url).pathname.slice(1);
 try{
  const contents=await readFile(new URL(path+(path.endsWith('/')?'index.html':''),new URL('../release/public/',import.meta.url)));
  return new Response(contents);
 }catch{return new Response('Not found',{status:404});}
}}};
const request=(path,method='GET')=>handleLiveRequest(new Request(origin+path,{method}),env);

test('public frontend replaces the old theme without moving account or listing routes',async()=>{
 await db.prepare("UPDATE listings SET status='draft'").run();
 for(const [reference,item] of Object.entries(theme.baseline)){
  await db.prepare("INSERT INTO listings(reference,status,item,published_at,created_at,updated_at,updated_by) VALUES(?1,'published',?2,1,1,1,'test') ON CONFLICT(reference) DO UPDATE SET status='published',item=excluded.item").bind(reference,item).run();
 }
 invalidateCatalogue();
 for(const path of ['/fr/','/en/','/zh/','/fr/proprietes/100021/','/fr/ressources/faq/','/ressources/motel-nuitees/fr/']){
  const page=await request(path);
  assert.equal(page.status,200,path);
  assert.equal(page.headers.get('X-MAV-Frontend-Version'),theme.version,path);
  assert.match(await page.text(),/\/assets\/index-[\w-]+\.js/,path);
 }
 const account=await request('/fr/compte/');
 assert.equal(account.headers.get('X-MAV-Frontend-Version'),null);
 assert.equal(account.headers.get('Cache-Control'),'no-store');
 assert.match(await account.text(),/id="account-page"/);
 assert.equal((await request('/admin/')).status,303);
 assert.equal((await request('/_theme/fr/')).status,404);
 await db.prepare("UPDATE listings SET status='draft' WHERE reference='100021'").run();
 invalidateCatalogue();
 assert.equal((await request('/fr/proprietes/100021/')).status,404);
 const homepage=await request('/fr/');
 assert.equal(homepage.headers.get('X-MAV-Frontend-Version'),theme.version);
 assert.doesNotMatch(await homepage.text(),/\/fr\/proprietes\/100021\//);
});

test('localized HTML and seller bundle preserve UTF-8 and the analytics policy stays public',async()=>{
 const manifest=JSON.parse(await readFile(new URL('../public-theme/theme-manifest.json',import.meta.url),'utf8'));
 const text=async file=>new TextDecoder('utf-8',{fatal:true}).decode(await readFile(new URL('../public-theme/'+file,import.meta.url)));
 for(const route of Object.keys(manifest.routes)){
  const html=await text(route.slice(1)+'index.html');
  assert.doesNotMatch(html,/[\ufffd]|["'>]\?{2,}(?=["'<])/u,route);
 }
 for(const file of manifest.assets.filter(name=>/\/(?:publish-property|newsletter-banner)-[^/]+\.js$/.test(name))){
  const js=await text(file);
  assert.doesNotMatch(js,/[\ufffd]|["']\?{3,}["']/u,file);
 }
 const seller=manifest.assets.find(name=>/\/publish-property-[^/]+\.js$/.test(name));
 assert.match(await text(seller),/Envoyez les d\u00e9tails/);
 assert.match(await text(seller),/\u5df2\u6536\u5230\u53d1\u5e03\u7533\u8bf7/);
 const zh=await request('/zh/resources/faq/');
 assert.match(await zh.text(),/aria-label="\u4e3b\u5bfc\u822a"/);
 assert.match(zh.headers.get('content-security-policy'),/https:\/\/static\.cloudflareinsights\.com\/beacon\.min\.js\//);
 const account=await request('/fr/compte/');
 assert.doesNotMatch(account.headers.get('content-security-policy'),/cloudflareinsights/);
});

test('approved new articles are served with localized sitemap entries',async()=>{
 const paths=['fr','en','zh'].map(lang=>'/ressources/test-manual-editorial/'+lang+'/');
 try{
  for(const path of paths)theme.routes[path]={hashes:[],noindex:false};
  const fixture={...env,ASSETS:{async fetch(req){
   const path=new URL(req.url).pathname.replace(/^\/_theme/,'');
   if(paths.includes(path))return new Response('<html><h1>Editorial fixture</h1></html>');
   return env.ASSETS.fetch(req);
  }}};
  const page=await handleLiveRequest(new Request(origin+paths[0]),fixture);
  assert.equal(page.status,200);
  assert.equal(page.headers.get('x-mav-frontend-version'),theme.version);
  const sitemap=await (await handleLiveRequest(new Request(origin+'/sitemap.xml'),fixture)).text();
  for(const path of paths)assert.ok(sitemap.includes('<loc>'+origin+path+'</loc>'));
  assert.ok(sitemap.includes('hreflang="x-default" href="'+origin+paths[0]+'"'));
 }finally{for(const path of paths)delete theme.routes[path];}
});
test('hotel calculators keep their published units and reject out-of-range or empty ratios',async()=>{
 const {lodgingMetrics,operatingMargin,weeklyCashProjection}=await import('../public-theme/commercial-calculators.mjs');
 const hotel=lodgingMetrics(600,300,42000);
 assert.equal(hotel.occupancy,0.5);
 assert.equal(hotel.adr,140);
 assert.equal(hotel.revpar,70);
 assert.equal(lodgingMetrics(1,2,1),null);
 assert.equal(lodgingMetrics(0,0,0),null);
 assert.equal(operatingMargin(100,65).ratio,0.35);
 assert.equal(operatingMargin(0,65),null);
 assert.deepEqual(weeklyCashProjection(100,50,110,45),{scheduled:40,delayed:-5,shortfall:5});
 assert.equal(weeklyCashProjection(100,50,110,60),null);
});

test('legacy welcome-tax URL keeps its noindex HTML and cannot hydrate into the marketplace',async()=>{
 for(const lang of ['fr','en','zh']){
  const page=await request('/'+lang+'/taxe-de-bienvenue/');
  assert.equal(page.status,200);
  assert.match(page.headers.get('x-robots-tag'),/noindex/);
  const body=await page.text();
  assert.match(body,/<meta name="robots" content="noindex,follow">/);
  assert.doesNotMatch(body,/<script type="module"/);
  assert.match(body,new RegExp('href="/'+lang+'/commercial/"'));
 }
});
