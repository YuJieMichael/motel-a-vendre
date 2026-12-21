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
