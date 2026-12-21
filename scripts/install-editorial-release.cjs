
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{gunzipSync}=require('node:zlib');
const routePattern=/^\/(?:(?:fr|en|zh)\/(?:(?:ressources|resources|commercial|proprietes)(?:\/[a-z0-9-]+)?)|ressources\/[a-z0-9-]+\/(?:fr|en|zh))\/$/;
const assetPattern=/^(?:(?:fr|en|zh)\/(?:(?:ressources|resources|commercial|proprietes)(?:\/[a-z0-9-]+)?)\/index\.html|ressources\/[a-z0-9-]+\/(?:(?:fr|en|zh)\/(?:index\.html|[a-z0-9-]+\.svg)|cover(?:-480)?\.jpg)|editorial\/(?:site\.css|calculators\.mjs))$/;
function installEditorial(root,publicDir,release){
 const source=path.join(root,'editorial');
 const manifest=JSON.parse(fs.readFileSync(path.join(source,'pack.json'),'utf8'));
 if(manifest.format!==1||!Array.isArray(manifest.chunks)||!manifest.chunks.length||manifest.chunks.length>240)throw Error('Invalid editorial pack');
 const chunks=manifest.chunks.map(name=>{
  if(!/^(?:pack-\d\d\/)?content-\d{3}\.b64$/.test(name))throw Error('Unexpected editorial pack shard');
  const raw=fs.readFileSync(path.join(source,name),'utf8').trim();
  if(raw.length>35000||!/^[A-Za-z0-9+/]+={0,2}$/.test(raw))throw Error('Invalid editorial pack shard');
  return Buffer.from(raw,'base64');
 });
 const compressed=Buffer.concat(chunks);
 const hash=crypto.createHash('sha256').update(compressed).digest('hex');
 if(hash!==manifest.sha256)throw Error('Editorial pack checksum mismatch');
 const {routes,assets}=JSON.parse(gunzipSync(compressed,{maxOutputLength:16*1024*1024}).toString('utf8'));
 if(Object.keys(routes).length>180||Object.keys(assets).length>400)throw Error('Editorial pack is too large');
 for(const [route,entry] of Object.entries(routes)){
  const file=route.slice(1)+'index.html';
  if(!routePattern.test(route)||!Object.hasOwn(assets,file)||!['fr','en','zh'].includes(entry.lang)||!['editorial','inventory'].includes(entry.kind)||!/^(?:index|noindex),follow$/.test(entry.robots))throw Error('Invalid editorial route '+route);
  if(entry.kind==='inventory'&&!['all','hotel','motel','laurentides'].includes(entry.selection))throw Error('Invalid inventory selector');
  if(entry.hash&&!/^[A-Za-z0-9+/]{43}=$/.test(entry.hash))throw Error('Invalid editorial schema hash');
  for(const locale of ['fr','en','zh','x-default'])if(!Object.hasOwn(routes,entry.links?.[locale]))throw Error('Invalid editorial alternate for '+route);
 }
 for(const [file,base64] of Object.entries(assets)){
  if(!assetPattern.test(file)||typeof base64!=='string'||base64.length>800000)throw Error('Unsafe editorial asset '+file);
  const dest=path.join(publicDir,file);
  if(fs.existsSync(dest))throw Error('Editorial asset would overwrite '+file);
  fs.mkdirSync(path.dirname(dest),{recursive:true});
  const content=Buffer.from(base64,'base64');
  if(file.endsWith('/index.html')){
   const markup=content.toString('utf8');
   const stylesheet='<link rel="stylesheet" href="/browser-compatibility.css?v=20261221">';
   fs.writeFileSync(dest,markup.includes('/browser-compatibility.css')?markup:markup.replace('</head>',stylesheet+'</head>'));
  }else fs.writeFileSync(dest,content);
 }
 fs.writeFileSync(path.join(release,'editorial-inputs.mjs'),'export const editorial='+JSON.stringify(routes)+';\nexport const editorialVersion='+JSON.stringify(hash.slice(0,16))+';\n');
 return {routes:Object.keys(routes).length,version:hash.slice(0,16)};
}
module.exports={installEditorial};
