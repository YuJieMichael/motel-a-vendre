import {deliverMail, staffTokenHash} from './account-api.mjs';

const LANGS = ['fr','en','zh'];
const EMAIL = /^[^\s@<>(),;:"]{1,64}@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]{2,}$/;
const TOKEN = /^[a-f0-9]{64}$/;
const nowSeconds = () => Math.floor(Date.now()/1000);
const token = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), b=>b.toString(16).padStart(2,'0')).join('');
const initialized = new WeakSet();
const schema = "CREATE TABLE IF NOT EXISTS newsletter_subscribers (email TEXT PRIMARY KEY COLLATE NOCASE, language TEXT NOT NULL CHECK(language IN ('fr','en','zh')), requested_at INTEGER NOT NULL, confirmation_hash TEXT UNIQUE, expires_at INTEGER NOT NULL, unsubscribe_token TEXT NOT NULL UNIQUE, confirmed_at INTEGER, withdrawn_at INTEGER, seen_prices TEXT CHECK(seen_prices IS NULL OR json_valid(seen_prices)), checked_at INTEGER)";
const FOOTER = 'Motel à vendre Québec | 1850 avenue Panama, Brossard (Québec) J4W 3C6, Canada | info@motelavendre.ca';

async function ensureTable(db) {
  if(initialized.has(db)) return;
  await db.prepare(schema).run();
  initialized.add(db);
}

const copy = {
  fr:{subject:'Confirmez vos alertes Motel à vendre',intro:'Vous avez demandé les nouvelles annonces et les baisses de prix de Motel à vendre. Confirmez votre abonnement pour recevoir les alertes.',confirm:'Confirmer mon abonnement',unsubscribe:'Se désabonner',confirmed:'Votre abonnement est confirmé.',withdrawn:'Vous êtes désabonné.',invalid:'Ce lien est invalide ou expiré.',updates:'Nouvelles annonces et baisses de prix',newListing:'Nouvelle annonce',reduced:'Baisse de prix',back:'Retour aux annonces',price:'Prix sur demande'},
  en:{subject:'Confirm your Motel à vendre alerts',intro:'You requested new Motel à vendre listings and price-drop alerts. Confirm your subscription to receive them.',confirm:'Confirm subscription',unsubscribe:'Unsubscribe',confirmed:'Your subscription is confirmed.',withdrawn:'You have unsubscribed.',invalid:'This link is invalid or expired.',updates:'New listings and price drops',newListing:'New listing',reduced:'Price drop',back:'Return to listings',price:'Price on request'},
  zh:{subject:'确认您的 Motel à vendre 房产提醒',intro:'您已申请接收 Motel à vendre 的新项目和降价提醒。请确认订阅。',confirm:'确认订阅',unsubscribe:'取消订阅',confirmed:'您的订阅已确认。',withdrawn:'您已取消订阅。',invalid:'链接无效或已过期。',updates:'新项目与降价提醒',newListing:'新项目',reduced:'降价',back:'返回项目列表',price:'价格面议'}
};

const langFor = value => LANGS.includes(value) ? value : 'fr';
const headers = {'Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer'};
const reply = (status, body) => Response.json(body,{status,headers});
const pathFor = (site, action, secret, lang) => site.siteOrigin+'/api/newsletter/'+action+'?token='+secret+'&lang='+lang;
const mailReady = env => typeof env.ACCOUNT_MAIL_LOG==='function' || Boolean(env.RESEND_API_KEY && env.MAIL_FROM);

async function limit(db, key, max, time) {
  const bucket = await staffTokenHash('newsletter:'+key);
  const window = time-time%3600;
  const row = await db.prepare('INSERT INTO rate_limits(bucket,window_start,count) VALUES(?1,?2,1) ON CONFLICT(bucket) DO UPDATE SET count=CASE WHEN window_start=?2 THEN count+1 ELSE 1 END,window_start=?2 RETURNING count').bind(bucket,window).first();
  return row.count<=max;
}

function preferencePage(site, lang, title, action='', secret='', status=200) {
  const c=copy[lang];
  const form=action ? '<form method="post" action="/api/newsletter/'+action+'"><input type="hidden" name="token" value="'+secret+'"><input type="hidden" name="language" value="'+lang+'"><button type="submit">'+title+'</button></form>' : '';
  const html='<!doctype html><html lang="'+(lang==='zh'?'zh-Hans':lang)+'"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><meta name="robots" content="noindex,nofollow"><title>'+title+' | Motel à vendre</title><link rel="stylesheet" href="/styles.css"></head><body><main class="section"><h1>'+title+'</h1>'+form+'<p><a rel="noreferrer" href="/'+lang+'/">'+c.back+'</a></p></main></body></html>';
  return new Response(html,{status,headers:{...headers,'Content-Type':'text/html; charset=utf-8'}});
}

export function createNewsletterApi({site, now=nowSeconds}) {
  return async(request,env)=>{
    const url=new URL(request.url),action=url.pathname.split('/').at(-1),db=env?.ACCOUNTS;
    const origin=request.headers.get('origin');
    if(!db) return reply(503,{status:'unavailable'});
    if(!['signup','confirm','unsubscribe','status'].includes(action)) return reply(404,{status:'error'});
    if(action==='status' && request.method==='GET') {
      try { await ensureTable(db); return reply(200,{available:mailReady(env)}); }
      catch { return reply(503,{available:false}); }
    }
    if(['confirm','unsubscribe'].includes(action)&&request.method==='GET') {
      const secret=url.searchParams.get('token')||'',lang=langFor(url.searchParams.get('lang'));
      return TOKEN.test(secret)?preferencePage(site,lang,copy[lang][action],action,secret):preferencePage(site,lang,copy[lang].invalid,'','',400);
    }
    if(request.method!=='POST') return reply(405,{status:'error'});
    const oneClick=action==='unsubscribe' && !origin && TOKEN.test(url.searchParams.get('token')||'');
    if(origin!==site.siteOrigin&&!oneClick) return reply(403,{status:'error'});
    try {
      if(Number(request.headers.get('content-length'))>2048) return reply(400,{status:'error'});
      const text=await request.text();
      if(text.length>2048) return reply(400,{status:'error'});
      const form=request.headers.get('content-type')?.includes('application/x-www-form-urlencoded');
      const body=form?Object.fromEntries(new URLSearchParams(text)):JSON.parse(text);
      if(!body||typeof body!=='object'||Array.isArray(body)) return reply(400,{status:'error'});
      await ensureTable(db);
      const t=now();
      if(action==='confirm'||action==='unsubscribe') {
        const secret=oneClick?url.searchParams.get('token'):body.token,lang=langFor(body.language),c=copy[lang];
        if(!TOKEN.test(secret||'') || (oneClick&&body['List-Unsubscribe']!=='One-Click')) return reply(400,{status:'error'});
        let row;
        if(action==='confirm') row=await db.prepare('UPDATE newsletter_subscribers SET confirmed_at=?1,confirmation_hash=NULL,seen_prices=NULL,checked_at=NULL WHERE confirmation_hash=?2 AND expires_at>=?1 AND withdrawn_at IS NULL RETURNING email').bind(t,await staffTokenHash(secret)).first();
        else row=await db.prepare('UPDATE newsletter_subscribers SET withdrawn_at=coalesce(withdrawn_at,?1),confirmation_hash=NULL WHERE unsubscribe_token=?2 RETURNING email').bind(t,secret).first();
        if(oneClick) return reply(row?200:400,{status:row?'unsubscribed':'invalid'});
        const status=row?(action==='confirm'?'confirmed':'unsubscribed'):'invalid';
        return form?preferencePage(site,lang,row?(action==='confirm'?c.confirmed:c.withdrawn):c.invalid,'','',row?200:400):reply(row?200:400,{status});
      }
      if(action!=='signup'||!mailReady(env)) return reply(503,{status:'unavailable'});
      const email=typeof body.email==='string'?body.email.trim().toLowerCase():'',language=body.language;
      if(Object.keys(body).length!==3||body.consent!==true||!LANGS.includes(language)||email.length>254||!EMAIL.test(email)) return reply(400,{status:'error'});
      const ip=request.headers.get('cf-connecting-ip')||'local';
      if(!await limit(db,'ip:'+ip,8,t)||!await limit(db,'email:'+email,3,t)) return reply(429,{status:'rate_limited'});
      const confirmation=token(),unsubscribe=token();
      const row=await db.prepare("INSERT INTO newsletter_subscribers(email,language,requested_at,confirmation_hash,expires_at,unsubscribe_token) VALUES(?1,?2,?3,?4,?5,?6) ON CONFLICT(email) DO UPDATE SET language=excluded.language,requested_at=excluded.requested_at,confirmation_hash=excluded.confirmation_hash,expires_at=excluded.expires_at,unsubscribe_token=excluded.unsubscribe_token,confirmed_at=NULL,withdrawn_at=NULL,seen_prices=NULL,checked_at=NULL WHERE newsletter_subscribers.confirmed_at IS NULL OR newsletter_subscribers.withdrawn_at IS NOT NULL RETURNING email").bind(email,language,t,await staffTokenHash(confirmation),t+172800,unsubscribe).first();
      if(row) {
        const c=copy[language];
        await deliverMail(env,{to:email,subject:c.subject,text:[c.intro,c.confirm+': '+pathFor(site,'confirm',confirmation,language),c.unsubscribe+': '+pathFor(site,'unsubscribe',unsubscribe,language),FOOTER].join('\n\n')});
      }
      return reply(200,{status:'pending'});
    } catch { return reply(503,{status:'unavailable'}); }
  };
}

export async function runNewsletterAlerts(env,{site,catalogue,now=nowSeconds,maxEmails=80}) {
  const db=env?.ACCOUNTS;
  if(!db||!mailReady(env)||!catalogue?.items?.length) return {sent:0};
  await ensureTable(db);
  const listings=catalogue.items.filter(p=>/^\d{1,12}$/.test(p.reference));
  const current=Object.fromEntries(listings.map(p=>[p.reference,Number.isFinite(p.price)?p.price:null]));
  const snapshot=JSON.stringify(current);
  const {results}=await db.prepare('SELECT email,language,confirmed_at,unsubscribe_token,seen_prices FROM newsletter_subscribers WHERE confirmed_at IS NOT NULL AND withdrawn_at IS NULL ORDER BY checked_at IS NOT NULL,checked_at').all();
  let sent=0,failed=0,deferred=0;
  for(const recipient of results) {
    const previous=recipient.seen_prices===null?null:JSON.parse(recipient.seen_prices);
    const changes=previous?listings.filter(p=>!Object.hasOwn(previous,p.reference)||(Number.isFinite(previous[p.reference])&&Number.isFinite(p.price)&&p.price<previous[p.reference])):[];
    if(changes.length) {
      if(sent>=maxEmails){deferred++;continue;}
      const active=await db.prepare('SELECT 1 AS active FROM newsletter_subscribers WHERE email=?1 AND confirmed_at=?2 AND withdrawn_at IS NULL').bind(recipient.email,recipient.confirmed_at).first();
      if(!active) continue;
      const lang=langFor(recipient.language),c=copy[lang],money=new Intl.NumberFormat({fr:'fr-CA',en:'en-CA',zh:'zh-CN'}[lang],{style:'currency',currency:'CAD',maximumFractionDigits:0});
      const lines=[c.updates,''];
      for(const p of changes) lines.push((Object.hasOwn(previous,p.reference)?c.reduced:c.newListing)+' — '+p.city+' — '+(Number.isFinite(p.price)?money.format(p.price):c.price),site.siteOrigin+'/'+lang+'/proprietes/'+p.reference+'/','');
      const stop=pathFor(site,'unsubscribe',recipient.unsubscribe_token,lang);
      lines.push(c.unsubscribe+': '+stop,'',FOOTER);
      try {
        await deliverMail(env,{to:recipient.email,subject:c.updates,text:lines.join('\n'),headers:{'List-Unsubscribe':'<'+stop+'>','List-Unsubscribe-Post':'List-Unsubscribe=One-Click'},idempotencyKey:'motel-newsletter-'+await staffTokenHash(recipient.email+':'+recipient.confirmed_at+':'+recipient.seen_prices+':'+snapshot)});
        sent++;
      } catch { failed++;continue; }
    }
    await db.prepare('UPDATE newsletter_subscribers SET seen_prices=?1,checked_at=?2 WHERE email=?3 AND confirmed_at=?4 AND withdrawn_at IS NULL').bind(snapshot,now(),recipient.email,recipient.confirmed_at).run();
  }
  return {sent,failed,deferred};
}
