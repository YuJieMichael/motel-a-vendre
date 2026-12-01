import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import fs from 'node:fs';
import {createAccountApi,hashPassword,verifyPassword} from '../deployment/account-api.mjs';
import {createAdminApi,protectAdminPage} from '../deployment/admin-api.mjs';
import {handleLiveRequest} from '../release/live-worker.mjs';
import {openLocalD1} from '../deployment/local-d1.mjs';

const origin='https://motelavendre.ca',owner='achat.vente.garderie@gmail.com';
const staffPassword='existing-staff-password-26',buyerPassword='normal-account-password-26';
async function setup(){
 const mails=[],db=openLocalD1(':memory:',fileURLToPath(new URL('../d1/migrations',import.meta.url)));
 await db.prepare('UPDATE staff_members SET password_hash=?1,password_set_at=1 WHERE email=?2').bind(await hashPassword(staffPassword),owner).run();
 let served=0;
 const env={ACCOUNTS:db,ACCOUNT_MAIL_LOG:m=>mails.push(m),ASSETS:{fetch:async()=>{served++;return new Response('private workspace');}}};
 const account=createAccountApi({siteOrigin:origin}),admin=createAdminApi({site:{siteOrigin:origin}});
 function client(){
  const jar=new Map();
  const request=(area,method,route,body,extra={})=>new Request(origin+'/api/'+area+'/'+route,{
   method,headers:{origin,'content-type':'application/json',['x-mav-'+(area==='admin'?'admin':'account')]:'1',cookie:[...jar].map(([k,v])=>k+'='+v).join('; '),...extra},
   body:body===undefined?undefined:JSON.stringify(body)
  });
  const call=async(area,method,route,body)=>{
   const response=await (area==='admin'?admin:account)(request(area,method,route,body),env);
   for(const cookie of response.headers.getSetCookie()){
    const pair=cookie.split(';')[0],at=pair.indexOf('='),name=pair.slice(0,at),value=pair.slice(at+1);
    value?jar.set(name,value):jar.delete(name);
   }
   return {status:response.status,body:await response.json(),headers:response.headers};
  };
  return {jar,request,call,a:(method,route,body)=>call('account',method,route,body),s:(method,route,body)=>call('admin',method,route,body)};
 }
 const token=kind=>mails.at(-1).text.match(new RegExp('#'+kind+'=([\\w-]+)'))[1];
 const register=async(c,email,password=buyerPassword)=>{
  assert.equal((await c.a('POST','signup',{email,password,language:'fr',consent:true})).status,200);
  assert.equal((await c.a('POST','verify',{token:token('verify')})).status,200);
 };
 return {env,db,mails,account,admin,client,token,register,served:()=>served};
}

test('an existing staff member signs in through the normal website form and immediately uses management',async()=>{
 const t=await setup(),c=t.client();
 const login=await c.a('POST','login',{email:owner,password:staffPassword});
 assert.equal(login.status,200);assert.equal(login.body.user.email,owner);
 assert.deepEqual([...c.jar.keys()],['__Host-mav_session']);
 assert.deepEqual((await c.s('GET','me')).body,{email:owner,role:'owner'});
 assert.equal((await c.s('GET','accounts')).status,200);
 assert.equal((await c.a('GET','me')).body.profile.preferred_language,'zh');
 assert.equal((await c.a('GET','saved')).status,200);
 assert.equal(t.db.raw.prepare('SELECT count(*) n FROM staff_sessions').get().n,0);
 assert.equal(t.mails.length,0,'normal staff sign-in needs no separate invitation or email');
});

test('an already verified website account keeps its normal password and profile when it is staff',async()=>{
 const t=await setup(),c=t.client();await t.register(c,owner);
 await c.a('PUT','profile',{full_name:'Existing profile'});await c.a('POST','logout',{});
 assert.equal((await c.a('POST','login',{email:owner,password:buyerPassword})).status,200);
 assert.equal((await c.s('GET','me')).body.role,'owner');
 assert.equal((await c.a('GET','me')).body.profile.full_name,'Existing profile');
 const member=t.db.raw.prepare('SELECT password_hash FROM staff_members WHERE email=?').get(owner);
 assert.equal(await verifyPassword(buyerPassword,member.password_hash),true);
 assert.equal((await t.client().a('POST','login',{email:owner,password:staffPassword})).status,401,'the previous staff password is no longer a second credential');
});

test('the seeded owner can finish first-time setup through the normal verified account flow',async()=>{
 const t=await setup(),c=t.client();
 await t.db.prepare('UPDATE staff_members SET password_hash=NULL,password_set_at=NULL WHERE email=?1').bind(owner).run();
 await t.register(c,owner);
 assert.equal((await c.s('GET','me')).body.role,'owner');
 await c.a('POST','logout',{});
 assert.equal((await c.a('POST','login',{email:owner,password:buyerPassword})).status,200);
 assert.equal((await c.s('GET','me')).body.role,'owner');
});

test('pre-registering a staff email cannot activate an attacker-chosen password',async()=>{
 const t=await setup(),c=t.client();
 await c.a('POST','signup',{email:owner,password:buyerPassword,consent:true});const oldToken=t.token('verify');
 assert.equal((await c.a('POST','login',{email:owner,password:buyerPassword})).status,401);
 assert.equal((await c.a('POST','login',{email:owner,password:staffPassword})).status,200);
 assert.equal((await c.a('POST','verify',{token:oldToken})).body.error,'link_invalid');
 assert.equal((await t.client().a('POST','login',{email:owner,password:buyerPassword})).status,401);
 assert.equal((await c.s('GET','me')).body.role,'owner');
});

test('ordinary accounts and revoked staff cannot enter management through a URL or API',async()=>{
 const t=await setup(),buyer=t.client();await t.register(buyer,'buyer@example.com');
 assert.equal((await buyer.s('GET','me')).status,401);
 const denied=await protectAdminPage(new Request(origin+'/admin/?lang=zh',{headers:{cookie:[...buyer.jar].map(([k,v])=>k+'='+v).join('; ')}}),t.env,t.admin);
 assert.equal(denied.status,303);assert.equal(denied.headers.get('location'),origin+'/zh/account/');
 const c=t.client();await c.a('POST','login',{email:owner,password:staffPassword});
 await t.db.prepare('UPDATE staff_members SET active=0 WHERE email=?1').bind(owner).run();
 assert.equal((await c.s('GET','me')).status,401);assert.equal((await c.a('GET','me')).status,200);
});

test('signing out from either surface revokes both browser sessions, including copied pre-logout cookies',async()=>{
 for(const surface of ['account','admin']){
  const t=await setup(),c=t.client();await c.a('POST','login',{email:owner,password:staffPassword});
  await c.s('POST','login',{email:owner,password:staffPassword});assert.equal(c.jar.size,2);
  const accountRequest=c.request('account','GET','me'),adminRequest=c.request('admin','GET','me');
  const logout=await c.call(surface,'POST','logout',{});
  assert.equal(logout.status,200);assert.equal(logout.headers.getSetCookie().length,2);assert.equal(c.jar.size,0);
  assert.equal((await t.account(accountRequest,t.env)).status,401);
  assert.equal((await t.admin(adminRequest,t.env)).status,401);
  assert.equal(t.db.raw.prepare('SELECT count(*) n FROM sessions').get().n,0);
  assert.equal(t.db.raw.prepare('SELECT count(*) n FROM staff_sessions').get().n,0);
 }
});

test('normal sign-out also revokes a legacy staff session when no website session exists',async()=>{
 const t=await setup(),c=t.client();await c.s('POST','login',{email:owner,password:staffPassword});
 const previous=c.request('admin','GET','me');
 assert.equal((await c.a('POST','logout',{})).status,200);
 assert.equal((await t.admin(previous,t.env)).status,401);
});

test('staff password recovery works from the normal account page and its link works only once',async()=>{
 const t=await setup(),c=t.client();
 await c.a('POST','recover',{email:owner,language:'zh'});
 assert.match(t.mails.at(-1).text,/\/zh\/account\/#staff=/);const token=t.token('staff');
 assert.equal((await c.a('POST','activate-staff',{token,password:'short'})).body.error,'weak_password');
 assert.equal((await c.a('POST','activate-staff',{token,password:buyerPassword})).status,200);
 assert.equal((await c.s('GET','me')).body.role,'owner');
 assert.equal((await c.a('POST','activate-staff',{token,password:staffPassword})).body.error,'link_invalid');
 await c.a('POST','logout',{});
 assert.equal((await c.a('POST','login',{email:owner,password:buyerPassword})).status,200);
});

test('normal password reset revokes old management sessions and replaces the legacy staff password',async()=>{
 const t=await setup(),c=t.client();await c.a('POST','login',{email:owner,password:staffPassword});
 await c.s('POST','login',{email:owner,password:staffPassword});const previous=c.request('admin','GET','me');
 await c.a('POST','recover',{email:owner});
 assert.equal((await c.a('POST','reset',{token:t.token('reset'),password:buyerPassword})).status,200);
 assert.equal((await t.admin(previous,t.env)).status,401);
 assert.equal((await c.s('GET','me')).body.role,'owner');
 assert.equal((await t.client().s('POST','login',{email:owner,password:staffPassword})).status,401);
});

test('pending staff invitations require their email token and open through the normal account page',async()=>{
 const t=await setup(),o=t.client();await o.a('POST','login',{email:owner,password:staffPassword});
 await o.s('POST','invite',{email:'ops@example.com',language:'zh'});const token=t.token('staff');
 const c=t.client();await t.register(c,'ops@example.com');
 await c.a('POST','login',{email:'ops@example.com',password:buyerPassword});
 assert.equal((await c.s('GET','me')).status,401,'a pending invitation alone does not grant access');
 assert.equal((await c.a('POST','activate-staff',{token,password:staffPassword})).status,200);
 assert.equal((await c.s('GET','me')).body.role,'operator');
 assert.equal((await c.s('GET','team')).status,403,'operators do not gain owner privileges');
});

test('production guards management HTML before assets, including stale links, HEAD and post-logout visits',async()=>{
 const t=await setup(),c=t.client();
 for(const path of ['/admin','/admin/','/admin/index.html'])for(const method of ['GET','HEAD']){
  const response=await handleLiveRequest(new Request(origin+path,{method}),t.env);
  assert.equal(response.status,303);assert.match(response.headers.get('cache-control'),/no-store/);assert.equal(await response.text(),'');
 }
 assert.equal(t.served(),0);
 await c.a('POST','login',{email:owner,password:staffPassword});
 const cookie=[...c.jar].map(([k,v])=>k+'='+v).join('; ');
 const request=new Request(origin+'/admin/',{headers:{cookie}});
 const allowed=await handleLiveRequest(request,t.env);assert.equal(allowed.status,200);assert.equal(await allowed.text(),'private workspace');assert.match(allowed.headers.get('cache-control'),/no-store/);
 await c.a('POST','logout',{});
 assert.equal((await handleLiveRequest(request,t.env)).status,303,'a copied old request cannot reopen management');
 assert.equal((await handleLiveRequest(new Request(origin+'/admin/'),{ASSETS:t.env.ASSETS})).status,503,'database errors fail closed');
 const config=JSON.parse(fs.readFileSync(new URL('../release/wrangler.jsonc',import.meta.url),'utf8'));
 assert.ok(config.assets.run_worker_first.includes('/admin*'),'Cloudflare must execute the guard before serving admin HTML');
});
