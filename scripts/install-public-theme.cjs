const fs=require('node:fs');
const path=require('node:path');

const home=/^\/(?:fr|en|zh)\/$/;
const other=/^\/(?:(?:fr|en|zh)\/(?:proprietes(?:\/(?:\d{1,12}|hotels-motels))?|(?:ressources|resources)(?:\/(?:faq|methodologie))?|commercial(?:\/[a-z0-9-]+)?|taxe-de-bienvenue)|ressources\/[a-z0-9-]+\/(?:fr|en|zh))\/$/;
const asset=/^(?:[a-z0-9_][a-z0-9_.-]*\/)*[a-z0-9_][a-z0-9_.-]*\.(?:css|js|mjs|json|svg|webp|avif|jpg|png|woff2?|glb|mp4|webm|txt)$/i;

function installPublicTheme(root,publicDir,release){
 const source=path.join(root,'public-theme');
 const {routes,assets,baseline,version:themeVersion}=JSON.parse(fs.readFileSync(path.join(source,'theme-manifest.json'),'utf8'));
 if(!/^[a-f0-9]{16}$/.test(themeVersion)||Object.keys(routes).length>220||assets.length>550)throw Error('Invalid public theme manifest');
 const crypto=require('node:crypto');
 const version=crypto.createHash('sha256').update(themeVersion).update(fs.readFileSync(path.join(root,'browser-compatibility.css'))).digest('hex').slice(0,16);
 function copy(name,target){
  const dest=path.join(publicDir,target);
  fs.mkdirSync(path.dirname(dest),{recursive:true});
  fs.copyFileSync(path.join(source,name),dest);
 }
 for(const [route,metadata] of Object.entries(routes)){
  if(route!=='/'&&!home.test(route)&&!other.test(route))throw Error('Invalid public theme route '+route);
  if(!Array.isArray(metadata.hashes)||metadata.hashes.length>12||metadata.hashes.some(hash=>!/^[A-Za-z0-9+/]{43}=$/.test(hash)))throw Error('Invalid theme CSP metadata');
  const filename=route.slice(1)+'index.html';
  const destination=path.join(publicDir,'_theme'+route+'index.html');
  const markup=fs.readFileSync(path.join(source,filename),'utf8');
  const stylesheet='<link rel="stylesheet" href="/browser-compatibility.css?v=20261221">';
  fs.mkdirSync(path.dirname(destination),{recursive:true});
  const bundled=[...markup.matchAll(/<link\b[^>]*href="\/(assets\/[a-zA-Z0-9_-]+\.css)"[^>]*>/g)].some(match=>{
   const cssPath=path.join(source,match[1]);
   return fs.existsSync(cssPath)&&fs.readFileSync(cssPath,'utf8').includes('--compat-viewport-height');
  });
  fs.writeFileSync(destination,bundled||markup.includes('/browser-compatibility.css')?markup:markup.replace('</head>',stylesheet+'</head>'));
 }
 for(const file of assets){
  if(!asset.test(file)||file.split('/').some(segment=>segment==='..')||/^(?:admin|data|api|_theme|assets\/(?:main|covers|listings))\//.test(file))throw Error('Invalid public theme asset '+file);
  copy(file,file);
 }
 fs.writeFileSync(path.join(release,'public-theme-inputs.mjs'),'export const theme='+JSON.stringify({routes,baseline,version})+';\n');
 const immutableAssets=assets.filter(file=>/^assets\/[\w-]+-[\w-]{8}\.(?:css|js)$/.test(file));
 return {routes:Object.keys(routes).length,version,immutableAssets};
}
module.exports={installPublicTheme};
