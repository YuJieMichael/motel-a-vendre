import {theme} from './public-theme-inputs.mjs';

export const knownThemeRoute=path=>Object.hasOwn(theme.routes,path);
const article=/^\/ressources\/[a-z0-9-]+\/(?:fr|en|zh)\/$/;
export function generatedArticlePath(pathname){
 const path=pathname.replace(/\/index\.html$/,'/').replace(/\/?$/,'/');
 return article.test(path)&&knownThemeRoute(path)?path:null;
}

export function generatedArticleSitemap(site,existing){
 return Object.keys(theme.routes).filter(path=>article.test(path)&&!Object.hasOwn(existing,path)&&!theme.routes[path].noindex).map(path=>{
  const base=path.replace(/(?:fr|en|zh)\/$/,'');
  const alternates=[['fr','fr-CA'],['en','en-CA'],['zh','zh-Hans'],['fr','x-default']].filter(([lang])=>{
   const entry=theme.routes[base+lang+'/'];
   return entry&&!entry.noindex;
  });
  return '<url><loc>'+site.siteOrigin+path+'</loc>'+alternates.map(([lang,tag])=>'<xhtml:link rel="alternate" hreflang="'+tag+'" href="'+site.siteOrigin+base+lang+'/"/>').join('')+'</url>';
 });
}
export const snapshotItemMatches=item=>theme.baseline[item.reference]===JSON.stringify(item);
export const snapshotMatches=catalogue=>catalogue.items.length===Object.keys(theme.baseline).length&&catalogue.items.every(snapshotItemMatches);

const replaceMeta=(markup,live)=>{
 const tags=[...live.matchAll(/<title>[^<]*<\/title>|<meta[^>]+(?:name="description"|(?:property|name)="(?:og|twitter):[^"]+")[^>]*>|<link[^>]+(?:rel="canonical"|hreflang="[^"]+")[^>]*>|<script type="application\/ld\+json">[\s\S]*?<\/script>/g)].map(match=>match[0]);
 const main=live.match(/<main\b[^>]*>[\s\S]*?<\/main>/)?.[0]||'';
 const lang=live.match(/<html lang="([^"]+)"/)?.[1]||'fr-CA';
 return markup.replace(/<html lang="[^"]*"/,()=>'<html lang="'+lang+'"').replace(/<title>[^<]*<\/title>|<meta[^>]+(?:name="description"|(?:property|name)="(?:og|twitter):[^"]+")[^>]*>|<link[^>]+(?:rel="canonical"|hreflang="[^"]+")[^>]*>/g,'').replace('</head>',()=>tags.join('\n')+'</head>').replace('<div id="root"></div>',()=>'<div id="root">'+main+'</div>');
};

export async function serveTheme(request,env,path,{status,editorialVersion,noindex=false,liveHtml}={}){
 const entry=theme.routes[path];
 if(!entry)return null;
 const asset=await env.ASSETS.fetch(new Request(new URL('/_theme'+path,request.url)));
 if(asset.status!==200)return null;
 let markup=await asset.text();
 if(liveHtml)markup=replaceMeta(markup,liveHtml);
 const hashes=[...entry.hashes];
 if(liveHtml){
  for(const match of markup.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)){
   hashes.push(btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(match[1]))))));
  }
 }
 const headers=new Headers({'Content-Type':'text/html; charset=utf-8','X-MAV-Frontend-Version':theme.version});
 if(status)headers.set('X-Catalogue-Status',status);
 if(editorialVersion)headers.set('X-MAV-Editorial-Version',editorialVersion);
 if(noindex||entry.noindex){
  headers.set('X-Robots-Tag','noindex, follow');
  markup=markup.replace(/<meta name="robots" content="[^"]*">/,'<meta name="robots" content="noindex,follow">');
 }
 const scripts=hashes.map(hash=>" 'sha256-"+hash+"'").join('');
 const csp="default-src 'self'; script-src 'self'"+scripts+" https://static.cloudflareinsights.com/beacon.min.js https://static.cloudflareinsights.com/beacon.min.js/; style-src 'self'; style-src-attr 'unsafe-inline'; img-src 'self' data: blob: https://tile.openstreetmap.org https://*.tile.openstreetmap.org; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";
 return {reply:new Response(request.method==='HEAD'?null:markup,{headers}),csp};
}
