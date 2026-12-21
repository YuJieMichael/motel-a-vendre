// Production-artifact browser compatibility regression. No form submissions or backend writes.
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {webkit} from 'playwright';

const root=path.resolve(fileURLToPath(new URL('../',import.meta.url)));
const dist=path.join(root,'release/public');
const site="motel";
const languages=['fr','en','zh'];
const stylesheetCache=new Map();
const mime={'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.mjs':'text/javascript','.json':'application/json','.svg':'image/svg+xml','.webp':'image/webp','.jpg':'image/jpeg','.png':'image/png','.woff2':'font/woff2','.xml':'application/xml'};
const files=fs.readdirSync(dist,{recursive:true}).filter(name=>name.endsWith('.html'));
const normalize=name=>name.split(path.sep).join('/');
const pages=files.map(normalize);
const article=pages.find(name=>/^(?:_theme\/)?ressources\/[^/]+\/fr\/index\.html$/.test(name));
assert(article,'Compiled article missing');
const slug=article.split('/').at(-3);
const property=pages.find(name=>/^(?:_theme\/)?fr\/proprietes\/\d+\/index\.html$/.test(name));
assert(property,'Compiled property missing');
const reference=property.split('/').at(-2);
for(const name of pages){
 const html=fs.readFileSync(path.join(dist,name),'utf8');
 assert.doesNotMatch(html,/<meta[^>]*name="viewport"[^>]*(?:user-scalable\s*=\s*no|maximum-scale\s*=\s*1(?:[,\s"]|$))/i,name);
 if(/<meta\b[^>]*name="viewport"/i.test(html)){
  const route=new URL('/'+normalize(name).replace(/^_theme\//,''),'https://preview.invalid');
  const sheets=[...html.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*>/g)].map(match=>/href="([^"]+)"/.exec(match[0])?.[1]).filter(Boolean);
  const compatible=sheets.some(href=>{
   const url=new URL(href,route);
   if(url.origin!==route.origin)return false;
   const file=path.resolve(dist,url.pathname.slice(1));
   if(!file.startsWith(dist+path.sep)||!fs.existsSync(file))return false;
   if(!stylesheetCache.has(file))stylesheetCache.set(file,fs.readFileSync(file,'utf8'));
   const css=stylesheetCache.get(file);
   return css.includes('--compat-viewport-height')&&/-webkit-text-size-adjust:\s*100%/.test(css)&&/text-size-adjust:\s*100%/.test(css);
  });
  assert.ok(compatible,name+' missing compatibility layer');
 }
}
let catalogue;
if(site==='motel')catalogue=JSON.parse(fs.readFileSync(path.join(root,'data/catalogue.json'),'utf8'));
const server=http.createServer((req,res)=>{
 const url=new URL(req.url,'http://127.0.0.1');
 if(req.method!=='GET'&&req.method!=='HEAD'){res.writeHead(405);return res.end();}
 if(site==='motel'&&url.pathname==='/api/catalogue'){
  res.writeHead(200,{'content-type':'application/json'});return res.end(JSON.stringify({status:'live',catalogue}));
 }
 let name=decodeURIComponent(url.pathname).replace(/^\/+/,'');
 if(!name||name.endsWith('/'))name+='index.html';
 const candidates=site==='motel'&&name.endsWith('.html')&&!url.searchParams.has('legacy-preview')?['_theme/'+name,name]:[name];
 for(const relative of candidates){
  const file=path.resolve(dist,relative);
  if(!file.startsWith(dist+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile())continue;
  res.writeHead(200,{'content-type':mime[path.extname(file)]||'application/octet-stream'});
  return res.end(req.method==='HEAD'?undefined:fs.readFileSync(file));
 }
 res.writeHead(404);res.end();
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
const browser=await webkit.launch();
let visits=0;
try{
 for(const lang of languages){
  const hub=lang==='fr'?'ressources':'resources';
  const routes=[
   '/'+lang+'/',
   '/'+lang+'/proprietes/',
   '/'+lang+'/proprietes/'+reference+'/',
   '/'+lang+'/'+hub+'/',
   '/'+lang+'/'+hub+'/faq/',
   '/ressources/'+slug+'/'+lang+'/',
   site==='motel'?'/'+lang+'/'+(lang==='fr'?'compte':'account')+'/':'/'+lang+'/#login',
   '/'+lang+'/#acheter',
   '/'+lang+'/#publier'
  ];
  if(site==='motel')routes.push('/'+lang+'/proprietes/'+reference+'/?legacy-preview=1','/'+lang+'/commercial/?legacy-preview=1','/'+lang+'/'+hub+'/?legacy-preview=1','/ressources/motel-nuitees/'+lang+'/?legacy-preview=1');
  for(const width of [320,390,1440]){
   const context=await browser.newContext({viewport:{width,height:850},hasTouch:width<600,isMobile:width<600,reducedMotion:'reduce',colorScheme:'dark'});
   await context.addInitScript(()=>{try{localStorage.setItem('buyer-newsletter-suppression:v1',JSON.stringify({until:Date.now()+3600000}));}catch{}});
   const page=await context.newPage();
   try{
    for(const route of routes){
     const response=await page.goto(origin+route,{waitUntil:'domcontentloaded'});
     if(response)assert.equal(response.status(),200,route);
     else assert.equal(new URL(page.url()).pathname,new URL(origin+route).pathname,route);
     await page.locator('h1').first().waitFor({state:'attached',timeout:8000}).catch(()=>{});
     if(!route.includes('legacy-preview')&&(route.includes('/ressources/'+slug+'/')||route==='/'+lang+'/'))await page.locator('.public-site-header').waitFor({state:'visible',timeout:10000});
     if(width!==1440)await page.evaluate(scale=>document.documentElement.style.setProperty('font-size',scale+'%','important'),width===320?150:200);
     await page.evaluate(()=>document.fonts.ready);
     await page.waitForTimeout(150);
     const metrics=await page.evaluate(()=>{
      const header=document.querySelector('.public-site-header,header.site-header.wrap'),brand=header?.querySelector('.nav-home,.brand');
      const outer=header?.getBoundingClientRect(),inner=brand?.getBoundingClientRect();
      const style=getComputedStyle(document.documentElement);
      return {adjust:style.getPropertyValue('-webkit-text-size-adjust')||style.getPropertyValue('text-size-adjust'),viewport:document.querySelector('meta[name="viewport"]')?.content,
       brandFits:!outer||!inner||inner.top>=outer.top-2&&inner.bottom<=outer.bottom+2,
       width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth,
       app:!!header||!!document.querySelector('.static-public-header,.site-header,.account-page')};
     });
     if(metrics.adjust)assert.equal(metrics.adjust,'100%',site+' '+route+' '+width+' text inflation');
     assert.ok(metrics.brandFits,site+' '+route+' '+width+' clipped wordmark');
     assert.ok(metrics.scroll<=metrics.width+3,site+' '+route+' '+width+' horizontal overflow '+metrics.scroll+'/'+metrics.width);
     assert.ok(!/user-scalable\s*=\s*no|maximum-scale\s*=\s*1(?:[,\s]|$)/i.test(metrics.viewport||''),route+' zoom restricted');
     visits++;
    }
   }finally{await context.close();}
  }
 }
 console.log('WebKit compatibility: '+visits+' localized template visits and '+pages.length+' generated documents verified.');
}finally{await browser.close();server.close();}
