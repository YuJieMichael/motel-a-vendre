import test from 'node:test';import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {catalogueFromListings,loadCatalogue,invalidateCatalogue} from '../release/live-catalogue.mjs';
import {fallback,site,template,translations} from '../release/runtime-inputs.mjs';
import createRenderer from '../lib/page-renderer.cjs';
import Core from '../lib/catalogue-core.js';
import {openLocalD1} from '../deployment/local-d1.mjs';
const seeded=()=>openLocalD1(':memory:',fileURLToPath(new URL('../d1/migrations',import.meta.url)));
test('listings come from this site\'s D1: the six migrated listings are published with their approved images',async()=>{invalidateCatalogue();const db=seeded();const {catalogue,status}=await loadCatalogue(site,fallback,{db});assert.equal(status,'live');assert.deepEqual(catalogue.items.map(p=>p.reference).sort(),['100013','100021','100024','100028','100030','100045']);const laurier=catalogue.items.find(p=>p.reference==='100021');assert.equal(laurier.photos.length,13);assert.ok(laurier.photos.every(x=>x.startsWith('assets/main/100021-')));for(const p of catalogue.items.filter(p=>p.illustrative))assert.equal(p.image,site.coverOverrides[p.reference]);assert.equal(catalogue.source,'motelavendre.ca');});
test('drafts and expired listings stay off the public catalogue; an invalid stored item is skipped, never half-shown',async()=>{const db=seeded();await db.prepare("UPDATE listings SET status='draft' WHERE reference='100013'").run();await db.prepare("UPDATE listings SET status='expired' WHERE reference='100024'").run();await db.prepare("UPDATE listings SET item='{\"id\":\"x\"}' WHERE reference='100030'").run();invalidateCatalogue();const {catalogue}=await loadCatalogue(site,fallback,{db});assert.deepEqual(catalogue.items.map(p=>p.reference).sort(),['100021','100028','100045']);assert.equal(catalogueFromListings([]).items.length,0);});
test('a database failure keeps the last good catalogue, then the bundled fallback, and marks the status',async()=>{invalidateCatalogue();let t=Date.parse('2026-11-09T12:00:00Z');const now=()=>new Date(t);const db=seeded();assert.equal((await loadCatalogue(site,fallback,{db,now})).status,'live');t+=120000;const broken={prepare:()=>{throw Error('offline');}};const stale=await loadCatalogue(site,fallback,{db:broken,now});assert.equal(stale.status,'stale');assert.equal(stale.catalogue.items.length,6);invalidateCatalogue();const memoryless=await import('../release/live-catalogue.mjs?fresh='+Date.now());const fb=await memoryless.loadCatalogue(site,fallback,{db:broken,now});assert.equal(fb.status,'fallback');assert.deepEqual(fb.catalogue,Core.publicCatalogue(fallback));});
test('an empty live catalogue never shows an old fictional spotlight',()=>{const renderer=createRenderer({template,translations,catalogue:catalogueFromListings([]),site,indexable:true});const html=renderer.make('fr').html;assert.doesNotMatch(html,/Motel du Lac|nord-001|assets\/lakeside/);assert.match(html,/Aucune|Aucun|recherche/i);});
test('all three guides have visible FAQ content matching structured data',()=>{const renderer=createRenderer({template,translations,catalogue:fallback,site,indexable:true});for(const lang of ['fr','en','zh']){const html=renderer.make(lang,'guide').html;const json=JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])['@graph'][0];assert.equal(json['@type'],'FAQPage');assert.equal(json.mainEntity.length,4);for(const q of json.mainEntity)assert.ok(html.includes(q.name.replaceAll('&','&amp;')));assert.match(html,/guide-achat|buying-guide/);}});

test('public catalogue excludes financial details from live and fallback records while retaining staff source data',()=>{
 const source=structuredClone(fallback);const p=source.items[0];
 p.facts.push({label:{fr:'Taxes annuelles',en:'Annual taxes',zh:'年度税费'},value:{fr:'14 638 $',en:'$14,638',zh:'14638加元'}});
 p.copy.en.description+=' Annual taxes: $14,638.';
 const result=Core.publicCatalogue(source);
 assert.equal(result.items[0].price,p.price);assert.equal(result.items[0].photos.length,p.photos.length);
 assert.ok(!JSON.stringify(result).includes('14,638'));assert.ok(!JSON.stringify(result).includes('年度税费'));
 assert.ok(p.copy.en.description.includes('14,638'));assert.ok(p.facts.some(f=>f.label.en==='Annual taxes'));
});
