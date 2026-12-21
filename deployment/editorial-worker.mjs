
import Views from '../lib/property-view.js';
import {serveTheme,snapshotMatches} from './public-theme.mjs';
import {editorial,editorialVersion} from './editorial-inputs.mjs';

const html=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const provinceCities=new Set(['sainte-adele','saint-sauveur','mont-tremblant']);
const city=value=>value.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/\s+/g,'-');
const locale={fr:'fr-CA',en:'en-CA',zh:'zh-Hans'};
export function canonicalEditorial(pathname){
 const path=pathname.replace(/\/index\.html$/,'/').replace(/\/?$/,'/');
 return Object.hasOwn(editorial,path)?path:null;
}
function selected(entry,catalogue){
 if(entry.selection==='all')return catalogue.items;
 if(entry.selection==='hotel')return catalogue.items.filter(item=>['hotel','hotel-motel','inn'].includes(item.type));
 if(entry.selection==='motel')return catalogue.items.filter(item=>['motel','hotel-motel'].includes(item.type));
 if(entry.selection==='laurentides')return catalogue.items.filter(item=>provinceCities.has(city(item.city)));
 return [];
}
function eligible(path,entry,catalogue,status){
 if(entry.robots!=='index,follow')return false;
 if(entry.kind!=='inventory')return true;
 if(status!=='live')return false;
 if(/^\/(?:fr|en|zh)\/proprietes\/$/.test(path))return false;
 return selected(entry,catalogue).length>=(entry.selection==='laurentides'?3:1);
}
function qualifiedSearch(params){
 return [...params].some(([key,value])=>value&&!/^(utm_|gclid$|gbraid$|wbraid$|fbclid$|msclkid$)/i.test(key));
}
export function editorialSitemap(site,catalogue,status){
 return Object.entries(editorial).filter(([path,entry])=>eligible(path,entry,catalogue,status)).map(([path,entry])=>
  '<url><loc>'+html(site.siteOrigin+path)+'</loc>'+
  (entry.lastmod&&/^\d{4}-\d{2}-\d{2}$/.test(entry.lastmod)?'<lastmod>'+entry.lastmod+'</lastmod>':'')+
  [...Object.keys(locale),'x-default'].filter(lang=>eligible(entry.links[lang],editorial[entry.links[lang]],catalogue,status)).map(lang=>'<xhtml:link rel="alternate" hreflang="'+(locale[lang]||lang)+'" href="'+html(site.siteOrigin+entry.links[lang])+'"/>').join('')+'</url>');
}
export async function serveEditorial(request,env,{catalogue,status,translations,wrap}){
 const url=new URL(request.url),path=canonicalEditorial(url.pathname);
 if(!path)return null;
 if(url.pathname!==path)return wrap(Response.redirect(new URL(path+url.search,url).href,308));
 const entry=editorial[path],lang=entry.lang;
 const indexable=eligible(path,entry,catalogue,status)&&!(entry.kind==='inventory'&&qualifiedSearch(url.searchParams));
 if(entry.kind!=='inventory'||snapshotMatches(catalogue)){
  const themed=await serveTheme(request,env,path,{editorialVersion,noindex:!indexable});
  if(themed)return wrap(themed.reply,themed.csp);
 }
 const asset=await env.ASSETS.fetch(new Request(new URL(path,url),{method:'GET'}));
 if(asset.status!==200)return wrap(new Response('Editorial page unavailable',{status:asset.status===404?503:asset.status,headers:{'Cache-Control':'no-store'}}));
 let markup=await asset.text();
 if(entry.kind==='inventory'){
  const inventory=selected(entry,catalogue);
  const cards=inventory.map((item,index)=>Views.card(item,{lang,copy:translations[lang],asset:asset=>'/'+asset,href:'/'+lang+'/proprietes/'+item.reference+'/',index:index+1})).join('');
  const text={fr:'Voir le catalogue en direct',en:'Browse the live catalogue',zh:'浏览实时房源'}[lang];
  markup=markup.replace('<!-- MAV_EDITORIAL_LIVE_INVENTORY -->',()=>'<div class="listing-grid">'+cards+'</div><p><a href="/'+lang+'/#listings">'+text+'</a></p>');
 }
 if(!indexable)markup=markup.replace(/<meta name="robots" content="(?:index|noindex),follow">/,'<meta name="robots" content="noindex,follow">');
 const h=new Headers({'Content-Type':'text/html; charset=utf-8','X-MAV-Editorial-Version':editorialVersion});
 if(!indexable)h.set('X-Robots-Tag','noindex, follow');
 return wrap(new Response(request.method==='HEAD'?null:markup,{headers:h}),
  "default-src 'self'; script-src 'self'"+(entry.hash?" 'sha256-"+entry.hash+"'":"")+"; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
}
