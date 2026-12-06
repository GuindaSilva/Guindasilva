import { SQL } from "bun";
import {isDeepStrictEqual} from "node:util";
import {createHmac,timingSafeEqual,randomBytes,createHash,scryptSync} from "node:crypto";
const accountEmail=(Bun.env.TWCO_ADMIN_EMAIL||"").trim().toLowerCase();
const accountUsername=(Bun.env.TWCO_ADMIN_USERNAME||"").trim().toLowerCase();
const passwordHash=Bun.env.TWCO_ADMIN_PASSWORD_HASH||"";
const sessionSecret=Bun.env.TWCO_SESSION_SECRET||"";
const authConfigured=()=>!!(accountEmail&&accountUsername&&/^[a-f0-9]{32}:[a-f0-9]{64}$/.test(passwordHash)&&/^[a-f0-9]{64}$/.test(sessionSecret));
function verifyLogin(identifier,password){
 if(!authConfigured()||typeof identifier!=="string"||typeof password!=="string"||identifier.length>254||password.length>256)return false;
 const login=identifier.trim().toLowerCase(),[salt,digest]=passwordHash.split(":");
 const candidate=scryptSync(password,Buffer.from(salt,"hex"),32,{N:16384,r:8,p:1});
 const matches=timingSafeEqual(candidate,Buffer.from(digest,"hex"));
 return matches&&(equal(login,accountEmail)||equal(login,accountUsername));
}
const sql=new SQL(Bun.env.TWCO_DATABASE_URL||"postgres://invalid:invalid@localhost:5432/invalid",{max:3,connectionTimeout:5});
const initial={clients:[],vehicles:[],orders:[],catalog:[],messages:[],appointments:[]};
const reply=(x,status=200,headers={})=>Response.json(x,{status,headers:{"Cache-Control":"no-store",...headers}});
let init;
async function initialize(){
 if(!Bun.env.TWCO_DATABASE_URL||!authConfigured())throw Error("Configuração indisponível");
 if(!init)init=(async()=>{await sql`CREATE TABLE IF NOT EXISTS twco_app_state (id integer PRIMARY KEY CHECK(id=1),revision integer NOT NULL DEFAULT 0,state jsonb NOT NULL,updated_at timestamptz NOT NULL DEFAULT now())`;await sql`INSERT INTO twco_app_state(id,state) VALUES(1,${JSON.stringify(initial)}::jsonb) ON CONFLICT DO NOTHING`})().catch(e=>{init=undefined;throw e});
 await init;
}
const sha=x=>createHash("sha256").update(x).digest();
const sig=x=>createHmac("sha256",sessionSecret).update("twco-session-v2:"+x).digest("hex");
const equal=(a,b)=>timingSafeEqual(sha(a),sha(b));
const cookie=x=>"twco_session="+x+"; Path=/twco; HttpOnly; Secure; SameSite=Strict; Max-Age="+(x?"28800":"0");
function authenticated(req){const t=req.headers.get("cookie")?.match(/(?:^|; *)twco_session=([^;]+)/)?.[1]||"";const [exp,nonce,signature]=t.split(".");return !!(authConfigured()&&signature&&nonce&&Number(exp)>Date.now()&&equal(sig(exp+"."+nonce),signature))}
let failures=0,windowEnd=0;
const plain=x=>x&&typeof x==="object"&&!Array.isArray(x);
function validQuoteSettings(x){return plain(x)&&["company","cnpj","phone","email","address","website","payment","validity","terms","start","end"].every(k=>typeof (x[k]??"")==="string"&&(x[k]??"").length<=2000)&&(!x.logo||typeof x.logo==="string"&&x.logo.length<=500000&&/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(x.logo)&&Number.isInteger(x.logoWidth)&&x.logoWidth>0&&x.logoWidth<=1000&&Number.isInteger(x.logoHeight)&&x.logoHeight>0&&x.logoHeight<=1000)}
function valid(state){
 if(!plain(state)||!["clients","vehicles","orders","catalog","messages"].every(k=>Array.isArray(state[k])&&state[k].length<=3000))return false;
 if(!state.clients.every(c=>plain(c)&&typeof c.id==="string"&&typeof c.name==="string"&&c.name.trim()&&c.name.length<=200))return false;
 if(!state.vehicles.every(v=>plain(v)&&typeof v.id==="string"&&state.clients.some(c=>c.id===v.client)&&typeof v.model==="string"&&/^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/.test(v.plate)))return false;
 if(!state.orders.every(o=>plain(o)&&typeof o.id==="string"&&state.vehicles.some(v=>v.id===o.vehicle)&&Number.isInteger(o.stage)&&o.stage>=0&&o.stage<=6&&Array.isArray(o.items)&&Array.isArray(o.findings)&&Array.isArray(o.events)&&o.items.every(x=>plain(x)&&typeof x.description==="string"&&Number.isSafeInteger(x.cents)&&x.cents>=0&&x.cents<=1e10)&&o.findings.every(f=>plain(f)&&typeof f.description==="string"&&(!f.photo||typeof f.photo==="string"&&f.photo.length<=1400000&&/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(f.photo)))&&(o.stage!==6||o.paid===o.items.reduce((n,x)=>n+x.cents,0))))return false;
 for(const k of ["clients","vehicles","orders"])if(new Set(state[k].map(x=>x.id)).size!==state[k].length)return false;
 if(new Set(state.vehicles.map(x=>x.plate)).size!==state.vehicles.length)return false;
 if(!state.vehicles.every(v=>(v.photo===undefined||v.photo===""||typeof v.photo==="string"&&v.photo.length<=1000000&&/^data:image\/(jpeg|png|webp);base64,[a-z0-9+/=]+$/i.test(v.photo))&&(v.kmUpdatedAt===undefined||typeof v.kmUpdatedAt==="string"&&!isNaN(Date.parse(v.kmUpdatedAt)))))return false;
 if(!state.vehicles.every(v=>v.referencePhoto===undefined||typeof v.referencePhoto==="string"&&v.referencePhoto.length<=700000&&/^data:image\/(jpeg|png|webp);base64,[a-z0-9+/=]+$/i.test(v.referencePhoto)))return false;
 if(state.quoteSettings!==undefined&&!validQuoteSettings(state.quoteSettings))return false;
 if(state.quotes!==undefined){
  if(!Array.isArray(state.quotes)||state.quotes.length>3000)return false;
  const ids=new Set();
  for(const q of state.quotes){
   if(!plain(q)||typeof q.id!=="string"||ids.has(q.id)||!state.vehicles.some(v=>v.id===q.vehicle)||!Number.isSafeInteger(q.number)||q.number<1||typeof q.complaint!=="string"||!q.complaint.trim()||q.complaint.length>500||typeof q.createdAt!=="string"||isNaN(Date.parse(q.createdAt))||!Array.isArray(q.items)||q.items.length<1||q.items.length>100||!q.items.every(x=>plain(x)&&typeof x.description==="string"&&x.description.trim()&&x.description.length<=500&&Number.isInteger(x.quantity)&&x.quantity>=1&&x.quantity<=1000&&Number.isSafeInteger(x.unitCents)&&x.unitCents>=0&&x.unitCents<=1e8&&x.cents===x.quantity*x.unitCents&&["Peça","Serviço","Outro"].includes(x.kind))||!Array.isArray(q.findings)||q.findings.length>1||!q.findings.every(x=>plain(x)&&typeof x.description==="string"&&x.description.length<=5000)||!validQuoteSettings(q.commercial)||typeof q.clientId!=="string"||!state.vehicles.some(v=>v.id===q.vehicle&&v.client===q.clientId)||typeof q.customerName!=="string"||q.customerName.length>200||typeof q.customerPhone!=="string"||q.customerPhone.length>30||typeof q.customerCpf!=="string"||q.customerCpf.length>30||typeof q.vehicleName!=="string"||q.vehicleName.length>500||typeof q.vehiclePlate!=="string"||q.vehiclePlate.length>10||typeof q.vehicleMileage!=="string"||q.vehicleMileage.length>100)return false;
   ids.add(q.id)
  }
 }
 if(state.appointments!==undefined){
  if(!Array.isArray(state.appointments)||state.appointments.length>3000)return false;
  const ids=new Set(),linked=new Set(),active=new Set();
  for(const a of state.appointments){
   if(!plain(a)||typeof a.id!=="string"||ids.has(a.id)||!state.vehicles.some(v=>v.id===a.vehicle)||typeof a.date!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(a.date)||isNaN(Date.parse(a.date))||new Date(a.date).toISOString().slice(0,10)!==a.date||typeof a.time!=="string"||!/^([01]\d|2[0-3]):[0-5]\d$/.test(a.time)||typeof a.reason!=="string"||!a.reason.trim()||a.reason.length>500||!["waiting","confirmed","arrived","cancelled"].includes(a.status))return false;
   ids.add(a.id);
   if(a.status==="waiting"||a.status==="confirmed"){const k=a.vehicle+"|"+a.date+"|"+a.time;if(active.has(k))return false;active.add(k)}
   if(a.status==="arrived"){if(typeof a.orderId!=="string"||linked.has(a.orderId)||!state.orders.some(o=>o.id===a.orderId&&o.vehicle===a.vehicle))return false;linked.add(a.orderId)}
   else if(a.orderId)return false;
  }
 }
 return true;
}
function decodeState(value){
 for(let i=0;i<3&&typeof value==="string";i++)value=JSON.parse(value);
 if(!valid(value))throw Error("Invalid workshop state");
 return value;
}
function stateResponse(row){
 if(!row)throw Error("Missing workshop state");
 const revision=Number(row.revision);
 if(!Number.isSafeInteger(revision)||revision<0)throw Error("Invalid revision");
 return {revision,state:decodeState(row.state)};
}
const modelPhotoFiles=new Map(Object.entries({"Volkswagen Polo 2022":"Volkswagen Polo VI 1.0 TSI (2022) (52721947891).jpg","Honda HR-V 2020":"2020 Honda HR-V EX 1.8L AWD, 1.4.20.jpg","Toyota Corolla 2021":"2021 Toyota Corolla LE, front right, 07-13-2024.jpg","Hyundai HB20 2023":"2023 Hyundai HB20 1.0 T-GDi Platinum Plus (Brazil) front view 02.png","Jeep Renegade 2020":"Jeep Renegade.jpg","Chevrolet Onix 2022":"Chevrolet Onix II front Brazil.jpg","Fiat Argo 2021":"Frente Fiat Argo 1.0 2022.jpg","Nissan Kicks 2023":"Nissan Kicks 1.6 Exclusive 2022.jpg","Ford Ka 2019":"2020 Ford Ka 1.5 SEL, front view (Brazil).jpg","Honda Civic 2020":"2019-2021HondaCivicSedan.jpg","Volkswagen T-Cross 2022":"Volkswagen T-Cross 170 TSi Trendline 2022.jpg","Renault Duster 2021":"Renault Duster (51658579574).jpg","Fiat Toro 2022":"Fiat Toro 2022 1.8 Freedom in Punta del Este (front).jpg"}));
const modelPhotoCache=new Map();
async function modelPhoto(model){
 const file=modelPhotoFiles.get(model);
 if(!file)return new Response("Foto não encontrada",{status:404});
 let cached=modelPhotoCache.get(model);
 if(!cached){
  const name=file.replaceAll(" ","_"),hash=createHash("md5").update(name).digest("hex"),encoded=encodeURIComponent(name),base="https://upload.wikimedia.org/wikipedia/commons/thumb/"+hash[0]+"/"+hash.slice(0,2)+"/"+encoded+"/";
  cached=(async()=>{
   const response=await fetch(base+"640px-"+encoded,{headers:{"User-Agent":"TWCoVehicleReference/1.0 (contact: https://tweco.com.br)"},signal:AbortSignal.timeout(12000)});
   const type=(response.headers.get("content-type")||"").split(";")[0];
   if(!response.ok||!["image/jpeg","image/png","image/webp"].includes(type))throw Error("Image unavailable "+response.status);
   const bytes=await response.arrayBuffer();if(bytes.byteLength>3000000||bytes.byteLength===0)throw Error("Invalid image size");
   return {bytes,type};
  })();modelPhotoCache.set(model,cached);
 }
 try{const x=await cached;return new Response(x.bytes,{headers:{"Content-Type":x.type,"Cache-Control":"private, max-age=86400","X-Content-Type-Options":"nosniff"}})}
 catch(err){modelPhotoCache.delete(model);console.error("TWCO model photo unavailable",model,err?.message);return new Response("Foto indisponível",{status:502})}
}
const fipeCatalogCache=new Map();
async function fipeCatalog(path){
 const old=fipeCatalogCache.get(path);
 if(old&&old.until>Date.now())return old.data;
 const r=await fetch("https://fipe.parallelum.com.br/api/v2/cars/"+path,{signal:AbortSignal.timeout(6500),headers:{"Accept":"application/json"}});
 if(!r.ok)throw Error("Catalog unavailable");
 const data=await r.json();
 if(!Array.isArray(data)||data.length>10000||!data.every(x=>typeof x.name==="string"&&/^\d+$/.test(String(x.code))))throw Error("Invalid catalog");
 const list=data.map(x=>({code:String(x.code),name:x.name}));
 fipeCatalogCache.set(path,{until:Date.now()+86400000,data:list});return list;
}
export async function twcoApi(req:Request){
 const path=new URL(req.url).pathname.slice("/twco/api/".length);
 if(req.method==="POST"&&req.headers.get("origin")!=="https://guindasilva-testes-production.up.railway.app")return reply({error:"Origem inválida"},403);
 try{
 if(path==="login"&&req.method==="POST"){
  if(!authConfigured())return reply({error:"Acesso ainda não configurado"},503);
  if(Date.now()>windowEnd){windowEnd=Date.now()+60000;failures=0}
  if(failures>=10)return reply({error:"Tente novamente em um minuto"},429);
  const raw=await req.text();if(raw.length>2048)return reply({error:"Solicitação inválida"},400);
  const x=JSON.parse(raw);if(!verifyLogin(x?.identifier,x?.password)){failures++;return reply({error:"Usuário, e-mail ou senha inválidos"},401)}
  await initialize();failures=0;const t=(Date.now()+28800000)+"."+randomBytes(16).toString("hex");return reply({ok:true},200,{"Set-Cookie":cookie(t+"."+sig(t))});
 }
 if(path==="logout"&&req.method==="POST")return reply({ok:true},200,{"Set-Cookie":cookie("")});
 if(!authenticated(req))return reply({error:"Acesso necessário"},401);
 if(req.method==="GET"&&(path==="car-brands"||path==="car-models")){
  const brand=new URL(req.url).searchParams.get("brand")||"";
  if(path==="car-models"&&!/^\d{1,5}$/.test(brand))return reply({error:"Marca inválida"},400);
  try{return reply({items:await fipeCatalog(path==="car-brands"?"brands":"brands/"+brand+"/models")})}
  catch{return reply({error:"Catálogo externo temporariamente indisponível"},503)}
 }
 if(path==="model-photo"&&req.method==="GET")return await modelPhoto(new URL(req.url).searchParams.get("model")||"");
 await initialize();
 if(path==="state"&&req.method==="GET"){const [row]=await sql`SELECT revision,state::text AS state FROM twco_app_state WHERE id=1`;return reply(stateResponse(row))}
 if(path==="state"&&req.method==="POST"){
  if(Number(req.headers.get("content-length")||0)>15000000)return reply({error:"Limite de armazenamento excedido"},413);
  const raw=await req.text();if(raw.length>15000000)return reply({error:"Limite de armazenamento excedido"},413);
  const {revision,state}=JSON.parse(raw);if(!Number.isInteger(revision)||!valid(state))return reply({error:"Cadastro inválido"},400);
  return await sql.begin(async tx=>{
   const [old]=await tx`SELECT revision,state::text AS state FROM twco_app_state WHERE id=1 FOR UPDATE`;
   const previous=stateResponse(old);
   if(previous.revision!==revision)return reply({error:"Os dados foram alterados em outra sessão. Atualize e tente novamente."},409);
   for(const a of previous.state.appointments||[]){const n=(state.appointments||[]).find(x=>x.id===a.id);if(!n||a.vehicle!==n.vehicle||((a.status==="arrived"||a.status==="cancelled")&&!isDeepStrictEqual(a,n)))return reply({error:"Agendamento finalizado ou cancelado não pode ser alterado."},409)}

   for(const o of previous.state.orders){const n=state.orders.find(x=>x.id===o.id);if(!n||n.stage<o.stage||n.stage>o.stage+1||(o.stage===6&&!isDeepStrictEqual(n,o)))return reply({error:"Alteração de ordem finalizada ou etapa inválida"},409)}
   const [row]=await tx`UPDATE twco_app_state SET state=${JSON.stringify(state)}::jsonb,revision=revision+1,updated_at=now() WHERE id=1 RETURNING revision,state::text AS state`;return reply(stateResponse(row));
  });
 }
 return reply({error:"Rota inválida"},404);
 }catch(err){console.error("TWCO API failure",err?.code||err?.name);return reply({error:"Não foi possível concluir a operação no servidor."},503)}
}
