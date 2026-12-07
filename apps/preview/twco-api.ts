import {normalizeWorkflow as normalizeTWWorkflow,advanceWorkflow as advanceTWWorkflow,mainWorkflow as defaultTWWorkflow,summarizeWorkflow as summarizeTWWorkflow} from "./twco-workflow-engine.mjs";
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
const units={twco:1,twi:2};
function resolveUnit(actor,requested){if(actor.role==="master")return requested===null?"twco":Object.hasOwn(units,requested)?requested:null;return Object.hasOwn(units,actor.unit)&&(requested===null||requested===actor.unit)?actor.unit:null}
const stateId=actor=>{if(!Object.hasOwn(units,actor.unit))throw Error("Invalid unit");return units[actor.unit]};
const reply=(x,status=200,headers={})=>Response.json(x,{status,headers:{"Cache-Control":"no-store",...headers}});
let init;
async function initialize(){
 if(!Bun.env.TWCO_DATABASE_URL||!authConfigured())throw Error("Configuração indisponível");
 if(!init)init=(async()=>{await sql`CREATE TABLE IF NOT EXISTS twco_app_state (id integer PRIMARY KEY CHECK(id=1),revision integer NOT NULL DEFAULT 0,state jsonb NOT NULL,updated_at timestamptz NOT NULL DEFAULT now())`;await sql`INSERT INTO twco_app_state(id,state) VALUES(1,${JSON.stringify(initial)}::jsonb) ON CONFLICT DO NOTHING`;await sql`CREATE TABLE IF NOT EXISTS twco_team_users (id text PRIMARY KEY,name text NOT NULL,username text UNIQUE NOT NULL,email text UNIQUE NOT NULL,password_hash text NOT NULL,role text NOT NULL CHECK(role IN ('attendant','mechanic')),active boolean NOT NULL DEFAULT true,version integer NOT NULL DEFAULT 1,created_at timestamptz NOT NULL DEFAULT now())`;await sql.begin(async tx=>{await tx`ALTER TABLE twco_app_state DROP CONSTRAINT IF EXISTS twco_app_state_id_check`;await tx`ALTER TABLE twco_app_state ADD CONSTRAINT twco_app_state_id_check CHECK(id IN (1,2))`;await tx`ALTER TABLE twco_team_users ADD COLUMN IF NOT EXISTS unit text NOT NULL DEFAULT 'twco' CHECK(unit IN ('twco','twi'))`;await tx`INSERT INTO twco_app_state(id,state) VALUES(2,${JSON.stringify(initial)}::jsonb) ON CONFLICT DO NOTHING`})})().catch(e=>{init=undefined;throw e});
 await init;
}
const sha=x=>createHash("sha256").update(x).digest();
const sig=x=>createHmac("sha256",sessionSecret).update("twco-session-v2:"+x).digest("hex");
const equal=(a,b)=>timingSafeEqual(sha(a),sha(b));
const SESSION_SECONDS=30*24*60*60,SESSION_MS=SESSION_SECONDS*1000,RENEW_AFTER_MS=24*60*60*1000;
const cookie=x=>"twco_session="+x+"; Path=/twco; HttpOnly; Secure; SameSite=Strict; Max-Age="+(x?String(SESSION_SECONDS):"0");
function passwordMatches(password,hash){if(typeof password!=="string"||password.length>256||!/^([a-f0-9]{32}):([a-f0-9]{64})$/.test(hash))return false;const [salt,digest]=hash.split(":");return timingSafeEqual(scryptSync(password,Buffer.from(salt,"hex"),32,{N:16384,r:8,p:1}),Buffer.from(digest,"hex"))}
function makePassword(password){const salt=randomBytes(16);return salt.toString("hex")+":"+scryptSync(password,salt,32,{N:16384,r:8,p:1}).toString("hex")}
const masterAccount=()=>({id:"master",name:"Master",username:Bun.env.TWCO_ADMIN_USERNAME,email:Bun.env.TWCO_ADMIN_EMAIL,role:"master",unit:"all",active:true,version:1});
function publicAccount(a){return {id:a.id,name:a.name,username:a.username,email:a.email,role:a.role,unit:a.unit,active:a.active,version:Number(a.version)}}
function token(a){const payload=Buffer.from(JSON.stringify({id:a.id,version:Number(a.version),exp:Date.now()+SESSION_MS,nonce:randomBytes(16).toString("hex")})).toString("base64url");return payload+"."+sig("team:"+payload)}
async function authenticated(req){if(!authConfigured())return null;const t=req.headers.get("cookie")?.match(/(?:^|; *)twco_session=([^;]+)/)?.[1]||"",[payload,signature,extra]=t.split(".");if(!payload||!signature||extra||!equal(sig("team:"+payload),signature))return null;let x;try{x=JSON.parse(Buffer.from(payload,"base64url").toString("utf8"))}catch{return null}if(!x||typeof x.id!=="string"||!Number.isInteger(x.version)||!Number.isFinite(x.exp)||x.exp<=Date.now())return null;if(x.id==="master")return x.version===1?{...masterAccount(),sessionExp:x.exp}:null;await initialize();const [a]=await sql`SELECT id,name,username,email,role,unit,active,version FROM twco_team_users WHERE id=${x.id}`;return a&&a.active&&Number(a.version)===x.version?{...a,sessionExp:x.exp}:null}
let failures=0,windowEnd=0;
const plain=x=>x&&typeof x==="object"&&!Array.isArray(x);
function quoteDiscount(sum,p){const value=Number(p?.discountValue)||0;return p?.discountType==="percent"?Math.min(sum,Math.round(sum*Math.min(100,Math.max(0,value))/100)):p?.discountType==="fixed"?Math.min(sum,Math.round(Math.max(0,value)*100)):0}
function validQuotePricing(p){return plain(p)&&["","pix","card","boleto"].includes(p.paymentMethod)&&Number.isInteger(p.installments)&&p.installments>=1&&p.installments<=12&&["","percent","fixed"].includes(p.discountType)&&typeof p.discountValue==="number"&&Number.isFinite(p.discountValue)&&p.discountValue>=0&&p.discountValue<=(p.discountType==="percent"?100:100000000)&&["description","validUntil","deliveryText","discountLabel","notes"].every(k=>typeof p[k]==="string"&&p[k].length<=(k==="description"?5000:k==="notes"?2000:200))&&(!p.validUntil||/^\d{4}-\d{2}-\d{2}$/.test(p.validUntil))}
function validQuoteSettings(x){return plain(x)&&["company","cnpj","phone","email","address","website","payment","validity","terms","start","end"].every(k=>typeof (x[k]??"")==="string"&&(x[k]??"").length<=2000)&&(!x.logo||typeof x.logo==="string"&&x.logo.length<=500000&&/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(x.logo)&&Number.isInteger(x.logoWidth)&&x.logoWidth>0&&x.logoWidth<=1000&&Number.isInteger(x.logoHeight)&&x.logoHeight>0&&x.logoHeight<=1000)}
const intakeCategories=["Revisão preventiva","Óleo e filtros","Freios","Suspensão e direção","Motor e câmbio","Elétrica e eletrônica","Ar-condicionado","Outros"];
const intakeConditions=["Veículo funcionando normalmente","Veículo funcionando com dificuldade","Veículo chegou de guincho"];
function validIntake(t){return plain(t)&&Array.isArray(t.categories)&&t.categories.length>=1&&t.categories.length<=intakeCategories.length&&new Set(t.categories).size===t.categories.length&&t.categories.every(c=>intakeCategories.includes(c))&&(t.other===undefined||t.categories.includes("Outros")&&typeof t.other==="string"&&t.other.trim().length>0&&t.other.length<=200)&&typeof t.report==="string"&&t.report.trim().length>0&&t.report.length<=5000&&Number.isSafeInteger(t.km)&&t.km>=0&&t.km<=9999999&&intakeConditions.includes(t.condition)&&Array.isArray(t.photos)&&t.photos.length<=3&&t.photos.every(p=>typeof p==="string"&&p.length<=1000000&&/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(p))}
function valid(state){
 if(!plain(state)||!["clients","vehicles","orders","catalog","messages"].every(k=>Array.isArray(state[k])&&state[k].length<=3000))return false;
 if(!state.clients.every(c=>plain(c)&&typeof c.id==="string"&&typeof c.name==="string"&&c.name.trim()&&c.name.length<=200))return false;
 if(!state.vehicles.every(v=>plain(v)&&typeof v.id==="string"&&state.clients.some(c=>c.id===v.client)&&typeof v.model==="string"&&/^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/.test(v.plate)))return false;
 if(!state.orders.every(o=>plain(o)&&typeof o.id==="string"&&state.vehicles.some(v=>v.id===o.vehicle)&&Number.isInteger(o.stage)&&o.stage>=0&&o.stage<=6&&Array.isArray(o.items)&&Array.isArray(o.findings)&&Array.isArray(o.events)&&o.items.every(x=>plain(x)&&typeof x.description==="string"&&Number.isSafeInteger(x.cents)&&x.cents>=0&&x.cents<=1e10)&&o.findings.every(f=>plain(f)&&typeof f.description==="string"&&(!f.photo||typeof f.photo==="string"&&f.photo.length<=1400000&&/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(f.photo)))&&(o.stage!==6||o.paid===o.items.reduce((n,x)=>n+x.cents,0))))return false;
 if(!state.orders.every(o=>o.intake===undefined||validIntake(o.intake)))return false;
 if(!state.orders.every(validPayment))return false;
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
   if(q.quotePricing!==undefined&&!validQuotePricing(q.quotePricing))return false;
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

async function teamRoute(req){
 await initialize();
 if(req.method==="GET"){const rows=await sql`SELECT id,name,username,email,role,unit,active,version FROM twco_team_users ORDER BY name`;return reply({users:[masterAccount(),...rows].map(publicAccount)})}
 if(req.method!=="POST")return reply({error:"Método inválido"},405);
 const raw=await req.text();if(raw.length>8192)return reply({error:"Dados inválidos"},400);
 const x=JSON.parse(raw),name=String(x.name||"").trim(),username=String(x.username||"").trim().toLowerCase(),email=String(x.email||"").trim().toLowerCase(),role=x.role,unit=x.unit;
 if(!name||name.length>200||!/^[a-z0-9._-]{3,60}$/.test(username)||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254||!["attendant","mechanic"].includes(role)||!Object.hasOwn(units,unit)||typeof x.active!=="boolean"||username===accountUsername||email===accountEmail)return reply({error:"Confira nome, usuário, e-mail e perfil."},400);
 const password=x.password||"";if(typeof password!=="string"||password.length>128||(!x.id||password)&&password.length<10)return reply({error:"A senha deve ter entre 10 e 128 caracteres."},400);
 try{
 if(x.id){if(typeof x.id!=="string"||x.id==="master")return reply({error:"Conta Master protegida."},403);
 const hash=password?makePassword(password):null;const [u]=await sql`UPDATE twco_team_users SET name=${name},username=${username},email=${email},role=${role},unit=${unit},active=${x.active},password_hash=COALESCE(${hash}::text,password_hash),version=version+1 WHERE id=${x.id} RETURNING id,name,username,email,role,unit,active,version`;if(!u)return reply({error:"Usuário não encontrado."},404);return reply({user:publicAccount(u)})
 }
 const id=randomBytes(16).toString("hex"),hash=makePassword(password);const [u]=await sql`INSERT INTO twco_team_users(id,name,username,email,password_hash,role,unit,active) VALUES(${id},${name},${username},${email},${hash},${role},${unit},${x.active}) RETURNING id,name,username,email,role,unit,active,version`;return reply({user:publicAccount(u)},201)
 }catch(err){if(err?.code==="23505")return reply({error:"Usuário ou e-mail já cadastrado."},409);throw err}
}

const workflowMoney=n=>(Number(n)/100).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
const workflowTotal=o=>o.items.reduce((n,x)=>n+x.cents,0);
function queueTime(o){return Date.parse(o.stage===3?(o.approvedAt||o.createdAt):o.createdAt)||0}
function mechanicVisible(o,actor){return [0,1,3,4].includes(o.stage)&&(!o.mechanicId||o.mechanicId===actor.id)}
function mechanicJobs(state,actor){return state.orders.filter(o=>mechanicVisible(o,actor)||(o.stage>=5&&o.repairMechanicId===actor.id)||(o.stage===2&&o.evaluationMechanicId===actor.id)).map(o=>{const v=state.vehicles.find(v=>v.id===o.vehicle),c=state.clients.find(c=>c.id===v?.client);return {id:o.id,number:o.number,stage:o.stage,model:v?.model||"Veículo",customer:c?.name||"Cliente",plate:v?.plate||"",km:v?.km??null,complaint:o.complaint||"",intake:o.intake||null,createdAt:o.createdAt||"",approvedAt:o.approvedAt||"",startedAt:o.stage===4?o.repairStartedAt:o.evaluationStartedAt,assigned:o.mechanicId===actor.id,items:(o.items||[]).map(x=>({description:x.description,quantity:x.quantity||1})),recommendations:(o.recommendations||[]).map(x=>({description:x.description,kind:x.kind,quantity:x.quantity,unitCents:x.unitCents??null,cents:x.cents??null,findingId:x.findingId||null})),corrections:o.corrections||[],findings:(o.findings||[]).map(f=>({id:f.id||null,component:f.component,description:f.description,photo:f.photo||"",author:f.author||"",at:f.at||""}))}})}
const mechanicComponentSuggestions=[{"key":"suggest:0","name":"Jogo de pastilhas dianteiras","kind":"Peça","keywords":"freio pastilha dianteira","quantity":1,"pricePending":true},{"key":"suggest:1","name":"Par de pastilhas dianteiras","kind":"Peça","keywords":"freio pastilha dianteira","quantity":1,"pricePending":true},{"key":"suggest:2","name":"Pastilha dianteira esquerda","kind":"Peça","keywords":"freio pastilha dianteira esquerda","quantity":2,"pricePending":true},{"key":"suggest:3","name":"Pastilha dianteira direita","kind":"Peça","keywords":"freio pastilha dianteira direita","quantity":2,"pricePending":true},{"key":"suggest:4","name":"Jogo de pastilhas traseiras","kind":"Peça","keywords":"freio pastilha traseira","quantity":1,"pricePending":true},{"key":"suggest:5","name":"Par de pastilhas traseiras","kind":"Peça","keywords":"freio pastilha traseira","quantity":1,"pricePending":true},{"key":"suggest:6","name":"Pastilha traseira esquerda","kind":"Peça","keywords":"freio pastilha traseira esquerda","quantity":2,"pricePending":true},{"key":"suggest:7","name":"Pastilha traseira direita","kind":"Peça","keywords":"freio pastilha traseira direita","quantity":2,"pricePending":true},{"key":"suggest:8","name":"Disco de freio dianteiro","kind":"Peça","keywords":"freio disco","quantity":2,"pricePending":true},{"key":"suggest:9","name":"Disco de freio traseiro","kind":"Peça","keywords":"freio disco","quantity":2,"pricePending":true},{"key":"suggest:10","name":"Fluido de freio","kind":"Peça","keywords":"freio fluido óleo","quantity":1,"pricePending":true},{"key":"suggest:11","name":"Pinça de freio","kind":"Peça","keywords":"freio pinca","quantity":1,"pricePending":true},{"key":"suggest:12","name":"Vela de ignição","kind":"Peça","keywords":"vela ignicao motor","quantity":1,"pricePending":true},{"key":"suggest:13","name":"Bobina de ignição","kind":"Peça","keywords":"vela bobina motor","quantity":1,"pricePending":true},{"key":"suggest:14","name":"Cabo de vela","kind":"Peça","keywords":"vela cabo ignicao","quantity":1,"pricePending":true},{"key":"suggest:15","name":"Óleo do motor","kind":"Peça","keywords":"oleo lubrificante motor","quantity":1,"pricePending":true},{"key":"suggest:16","name":"Filtro de óleo","kind":"Peça","keywords":"oleo filtro motor","quantity":1,"pricePending":true},{"key":"suggest:17","name":"Filtro de ar","kind":"Peça","keywords":"filtro ar motor","quantity":1,"pricePending":true},{"key":"suggest:18","name":"Filtro de combustível","kind":"Peça","keywords":"filtro combustivel","quantity":1,"pricePending":true},{"key":"suggest:19","name":"Óleo de câmbio","kind":"Peça","keywords":"oleo fluido cambio","quantity":1,"pricePending":true},{"key":"suggest:20","name":"Amortecedor dianteiro","kind":"Peça","keywords":"suspensao amortecedor","quantity":1,"pricePending":true},{"key":"suggest:21","name":"Amortecedor traseiro","kind":"Peça","keywords":"suspensao amortecedor","quantity":1,"pricePending":true},{"key":"suggest:22","name":"Bucha de suspensão","kind":"Peça","keywords":"suspensao bucha","quantity":1,"pricePending":true},{"key":"suggest:23","name":"Pivô de suspensão","kind":"Peça","keywords":"suspensao pivo","quantity":1,"pricePending":true},{"key":"suggest:24","name":"Terminal de direção","kind":"Peça","keywords":"direcao terminal","quantity":1,"pricePending":true},{"key":"suggest:25","name":"Correia dentada","kind":"Peça","keywords":"correia motor","quantity":1,"pricePending":true},{"key":"suggest:26","name":"Correia de acessórios","kind":"Peça","keywords":"correia alternador","quantity":1,"pricePending":true},{"key":"suggest:27","name":"Bateria","kind":"Peça","keywords":"bateria eletrica","quantity":1,"pricePending":true},{"key":"suggest:28","name":"Radiador","kind":"Peça","keywords":"arrefecimento radiador","quantity":1,"pricePending":true},{"key":"suggest:29","name":"Bomba d'água","kind":"Peça","keywords":"arrefecimento bomba","quantity":1,"pricePending":true},{"key":"suggest:30","name":"Líquido de arrefecimento","kind":"Peça","keywords":"arrefecimento fluido agua","quantity":1,"pricePending":true},{"key":"suggest:31","name":"Embreagem","kind":"Peça","keywords":"embreagem cambio","quantity":1,"pricePending":true},{"key":"suggest:32","name":"Rolamento de roda","kind":"Peça","keywords":"roda rolamento","quantity":1,"pricePending":true},{"key":"suggest:33","name":"Reparo de chassi","kind":"Serviço","keywords":"chassi estrutura","quantity":1,"pricePending":true}];
function mechanicResponse(state,actor){const catalog=state.catalog.map((x,i)=>{const hint=mechanicComponentSuggestions.find(y=>priceItemKey(y.name,y.kind)===priceItemKey(x.name,x.kind));return {key:String(i),name:x.name,kind:x.kind,keywords:hint?.keywords||"",quantity:hint?.quantity||1,pricePending:!Number.isSafeInteger(x.cents)||x.cents<0}}).filter(x=>x.name);const existing=new Set(catalog.map(x=>priceItemKey(x.name,x.kind)));return {jobs:mechanicJobs(state,actor),catalog:[...catalog,...mechanicComponentSuggestions.filter(x=>!existing.has(priceItemKey(x.name,x.kind)))]}}
function confirmed(x){return String(x.confirmation||"").trim().toUpperCase()==="CONFIRMAR"}
function validPhoto(p){return typeof p==="string"&&p.length<=1000000&&(!p||/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(p))}
function enqueueNotice(state,o,kind,now,unit='twco'){const v=state.vehicles.find(v=>v.id===o.vehicle),c=state.clients.find(c=>c.id===v?.client);const name=c?.name?.split(" ")[0]||"cliente";const isQuote=kind==="quote";const link=isQuote?"https://guindasilva-testes-production.up.railway.app/twco?approval="+o.approvalToken:"";state.messages.push({id:randomBytes(16).toString("hex"),orderId:o.id,kind,clientId:c?.id,client:c?.name,vehicle:v?.model,direction:"outgoing",createdAt:now,text:isQuote?"Olá, "+name+"! Concluímos a avaliação do seu "+v?.model+". O orçamento total é de "+workflowMoney(workflowTotal(o))+". Consulte os serviços e aprove ou solicite atendimento pelo link: "+link:"Olá, "+name+"! A manutenção do seu "+v?.model+" foi concluída. Seu veículo está pronto para retirada na "+(unit==="twi"?"TWI":"TW & Co")+". Nossa equipe está à disposição para apresentar os serviços realizados.",status:"Pendente — WhatsApp não conectado",...(isQuote?{approvalUrl:link,actions:["Aprovar orçamento","Falar com atendente"]}:{})})}
function issueQuote(state,o,actor,now){o.stage=2;o.evaluationCompletedAt=now;o.evaluationMechanicId=actor.id;o.approvalToken=randomBytes(32).toString("hex");o.approvalExpiresAt=new Date(Date.parse(now)+30*86400000).toISOString();delete o.mechanicId;delete o.mechanicName;enqueueNotice(state,o,"quote",now,actor.unit)}
function approveOrder(o,now,source){o.stage=3;o.approvedAt=now;o.approvalSource=source;delete o.mechanicId;delete o.mechanicName;o.events.push({text:"Orçamento aprovado · "+source,at:now})}
const priceNorm=x=>String(x||"").trim().normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
function priceVehicleKey(v){return v?priceNorm(v.brand&&v.modelName&&v.year?[v.brand,v.modelName,v.year].join(" "):v.model):""}
function priceItemKey(name,kind){return priceNorm(kind)+"|"+priceNorm(name)}
function learnedPrice(state,o,name,kind){
 const key=priceVehicleKey(state.vehicles.find(v=>v.id===o.vehicle)),itemKey=priceItemKey(name,kind);if(!key)return null;
 let latest=null,stamp=-1;
 for(const old of state.orders){if(old.id===o.id||old.stage<2||!old.evaluationCompletedAt||old.demoEvaluation||old.priceVehicleKey!==key)continue;for(const item of old.items||[]){const at=Date.parse(item.priceConfirmedAt||"");if(item.priceConfirmedBy&&Number.isFinite(at)&&at>stamp&&priceItemKey(item.description,item.kind)===itemKey&&Number.isSafeInteger(item.unitCents)&&item.unitCents>=0&&item.unitCents<=100000000){latest=item;stamp=at}}}
 return latest?{unitCents:latest.unitCents,quantity:latest.quantity||1,source:"history"}:null
}
function priceSelection(state,x){
 if(typeof x.key==="string"&&x.key.startsWith("suggest:")){const p=mechanicComponentSuggestions.find(y=>y.key===x.key&&y.name===x.name&&y.kind===x.kind);return p?{name:p.name,kind:p.kind,cents:null,quantity:p.quantity}:null}
 if(x.key==="custom"){const name=String(x.name||"").trim(),kind=String(x.kind||"");return name&&name.length<=200&&["Peça","Serviço"].includes(kind)?{name,kind,cents:null}:null}
 if(typeof x.key!=="string"||!/^\d+$/.test(x.key))return null;const p=state.catalog[Number(x.key)];return p&&p.name===x.name&&p.kind===x.kind?{name:p.name,kind:p.kind,cents:p.cents,quantity:mechanicComponentSuggestions.find(y=>priceItemKey(y.name,y.kind)===priceItemKey(p.name,p.kind))?.quantity||1}:null
}
function priceSuggestion(state,o,x){const p=priceSelection(state,x);if(!p)return null;return learnedPrice(state,o,p.name,p.kind)||{unitCents:Number.isSafeInteger(p.cents)&&p.cents>=0?p.cents:null,quantity:p.quantity||1,source:Number.isSafeInteger(p.cents)&&p.cents>=0?"catalog":"none"}}

function mechanicChange(state,o,action,actor,x,now){
 if(!mechanicVisible(o,actor)||o.stage!==x.stage)return "Atendimento alterado ou indisponível. Atualize a fila.";
 const other=state.orders.some(n=>n.id!==o.id&&[1,4].includes(n.stage)&&n.mechanicId===actor.id);
 if(["claim","start","repair"].includes(action)&&other)return "Finalize seu atendimento atual antes de iniciar outro.";
 if(["start","repair"].includes(action)){const first=state.orders.filter(n=>n.stage===o.stage&&(!n.mechanicId||n.mechanicId===actor.id)).sort((a,b)=>queueTime(a)-queueTime(b)||a.number-b.number)[0];if(first?.id!==o.id)return "Respeite a ordem da fila."}
 if(action==="claim"&&[1,4].includes(o.stage)&&!o.mechanicId){o.mechanicId=actor.id;o.mechanicName=actor.name;if(o.stage===1)o.evaluationStartedAt ||=now;else o.repairStartedAt ||=now}
 else if(action==="start"&&o.stage===0){o.mechanicId=actor.id;o.mechanicName=actor.name;o.stage=1;o.evaluationStartedAt=now}
 else if(action==="repair"&&o.stage===3){o.mechanicId=actor.id;o.mechanicName=actor.name;o.stage=4;o.repairStartedAt=now}
 else if(action==="finding"&&o.stage===1&&o.mechanicId===actor.id){const component=String(x.component||"").trim(),description=String(x.description||"").trim(),photo=x.photo||"";if(!component||component.length>200||!description||description.length>5000||!validPhoto(photo)||o.findings.length>=100)return "Confira o diagnóstico e a foto.";const findingId=randomBytes(12).toString("hex");
  if(x.part){const p=priceSelection(state,x.part),q=x.part.quantity,provided=x.part.unitCents;const cents=provided===null?null:provided;if(!p||p.name!==component||!Number.isInteger(q)||q<1||q>100||cents!==null&&(!Number.isSafeInteger(cents)||cents<0||cents>100000000||cents*q>1e10))return "Confira o componente, a quantidade e o valor.";o.recommendations||=[];if(o.recommendations.length>=100)return "Limite de itens atingido.";o.recommendations.push({findingId,description:p.name,kind:p.kind,quantity:q,unitCents:cents,cents:cents===null?null:q*cents,...(cents!==null?{priceConfirmedBy:actor.id,priceConfirmedAt:now}:{})})}
  o.findings.push({id:findingId,component,description,photo,author:actor.name,authorId:actor.id,at:now})}
 else if(action==="recommend"&&o.stage===1&&o.mechanicId===actor.id){const p=priceSelection(state,x),q=x.quantity,cents=x.unitCents;if(!p||!Number.isInteger(q)||q<1||q>100||!Number.isSafeInteger(cents)||cents<0||cents>100000000||cents*q>1e10)return "Informe um serviço válido, quantidade e valor unitário.";o.recommendations||=[];const old=Number.isInteger(x.index)?x.index:o.recommendations.findIndex(y=>!y.findingId&&priceItemKey(y.description,y.kind)===priceItemKey(p.name,p.kind));if(Number.isInteger(x.index)&&(!o.recommendations[old]||priceItemKey(o.recommendations[old].description,o.recommendations[old].kind)!==priceItemKey(p.name,p.kind)))return "Item alterado. Atualize.";const item={...(old>=0&&o.recommendations[old]?.findingId?{findingId:o.recommendations[old].findingId}:{}),description:p.name,kind:p.kind,quantity:q,unitCents:cents,cents:q*cents,priceConfirmedBy:actor.id,priceConfirmedAt:now};if(old>=0)o.recommendations[old]=item;else{if(o.recommendations.length>=100)return "Limite de itens atingido.";o.recommendations.push(item)}}
 else if(action==="remove-recommendation"&&o.stage===1&&o.mechanicId===actor.id){if(!Number.isInteger(x.index)||!o.recommendations?.[x.index])return "Item não encontrado.";o.recommendations.splice(x.index,1)}
 else if(action==="finish-evaluation"&&o.stage===1&&o.mechanicId===actor.id){if(!confirmed(x))return "Digite CONFIRMAR.";if(!o.recommendations?.length&&!o.items?.length)return "Selecione as peças e serviços necessários.";if(o.recommendations?.some(y=>!Number.isSafeInteger(y.unitCents)||!Number.isSafeInteger(y.cents)))return "Confirme os valores pendentes antes de finalizar o check-up.";if(o.recommendations?.length)o.items=o.recommendations.map(y=>({...y}));o.priceVehicleKey=priceVehicleKey(state.vehicles.find(v=>v.id===o.vehicle));issueQuote(state,o,actor,now)}
 else if(action==="correction"&&o.stage===4&&o.mechanicId===actor.id){const index=Number(x.index),description=String(x.description||"").trim(),photo=x.photo||"";if(!Number.isInteger(index)||index<0||index>=o.findings.length||!description||description.length>5000||!validPhoto(photo))return "Informe o resultado e a foto, se houver.";o.corrections||=[];const record={findingIndex:index,description,photo,author:actor.name,at:now};const old=o.corrections.findIndex(y=>y.findingIndex===index);if(old>=0)o.corrections[old]=record;else o.corrections.push(record)}
 else if(action==="finish"&&o.stage===4&&o.mechanicId===actor.id){if(!confirmed(x))return "Digite CONFIRMAR.";if(o.findings.some((_,i)=>!o.corrections?.some(c=>c.findingIndex===i)))return "Registre o resultado de cada avaria antes de finalizar.";o.stage=5;o.repairCompletedAt=now;o.repairMechanicId=actor.id;enqueueNotice(state,o,"pickup",now,actor.unit)}
 else return "Ação indisponível nesta etapa.";
 const label={claim:"Mecânico assumiu atendimento",start:"Avaliação iniciada",repair:"Correção iniciada",finish:"Pronto para retirada",finding:"Avaria registrada",recommend:"Item recomendado", "remove-recommendation":"Item removido","finish-evaluation":"Avaliação concluída · orçamento gerado",correction:"Correção registrada"}[action];o.events.push({text:label+" · "+actor.name,at:now,actorId:actor.id});return null
}
function mechanicVehicleHistory(state,actor,jobId){
 const job=state.orders.find(o=>o.id===jobId&&(mechanicVisible(o,actor)||(o.stage>=5&&o.repairMechanicId===actor.id)||(o.stage===2&&o.evaluationMechanicId===actor.id)));
 if(!job)return null;
 const v=state.vehicles.find(v=>v.id===job.vehicle);
 const stamp=o=>{const a=o.completedAt||o.repairCompletedAt||o.createdAt||o.events?.[0]?.at||"";const m=String(a).match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[,\s]+(\d{1,2}):(\d{2}))?/);return m?new Date(+m[3],+m[2]-1,+m[1],+(m[4]||0),+(m[5]||0)).getTime():Date.parse(a)||0};
 const history=state.orders.filter(o=>o.vehicle===job.vehicle&&o.id!==job.id&&o.stage>=5).sort((a,b)=>stamp(b)-stamp(a)||b.number-a.number).slice(0,10).map(o=>({number:o.number,date:o.completedAt||o.repairCompletedAt||o.createdAt||"",stage:o.stage,complaint:o.complaint||"",km:o.intake?.km??null,items:(o.items||[]).map(x=>({description:x.description,quantity:x.quantity||1})),findings:(o.findings||[]).map((f,i)=>({component:f.component,description:f.description,photo:f.photo||"",correction:(o.corrections||[]).filter(c=>c.findingIndex===i).map(c=>({description:c.description,photo:c.photo||""}))[0]||null}))}));
 return {model:v?.model||"Veículo",plate:v?.plate||"",history}
}
async function mechanicRoute(req,path,actor){await initialize();
 if(path==="mechanic-price"&&req.method==="GET"){const u=new URL(req.url),id=u.searchParams.get("job")||"",x={key:u.searchParams.get("key")||"",name:u.searchParams.get("name")||"",kind:u.searchParams.get("kind")||""};if(id.length>200||x.name.length>200)return reply({error:"Consulta inválida."},400);const [row]=await sql`SELECT revision,state::text AS state FROM twco_app_state WHERE id=${stateId(actor)}`;const {state}=stateResponse(row),o=state.orders.find(o=>o.id===id&&o.stage===1&&o.mechanicId===actor.id);if(!o)return reply({error:"Avaliação indisponível."},404);const p=priceSuggestion(state,o,x);return p?reply(p):reply({error:"Item não encontrado."},404)}
 if(path==="mechanic-history"&&req.method==="GET"){const id=new URL(req.url).searchParams.get("job")||"";if(!id||id.length>200)return reply({error:"Atendimento inválido."},400);const [row]=await sql`SELECT revision,state::text AS state FROM twco_app_state WHERE id=${stateId(actor)}`;const result=mechanicVehicleHistory(stateResponse(row).state,actor,id);return result?reply(result):reply({error:"Atendimento indisponível."},404)}
 if(path==="mechanic-jobs"&&req.method==="GET"){const [row]=await sql`SELECT revision,state::text AS state FROM twco_app_state WHERE id=${stateId(actor)}`;return reply(mechanicResponse(stateResponse(row).state,actor))}
 if(path!=="mechanic-action"||req.method!=="POST")return reply({error:"Método inválido"},405);
 const raw=await req.text();if(raw.length>1100000)return reply({error:"Foto muito grande."},413);const x=JSON.parse(raw);
 return await sql.begin(async tx=>{const [row]=await tx`SELECT revision,state::text AS state FROM twco_app_state WHERE id=${stateId(actor)} FOR UPDATE`;const {state}=stateResponse(row),o=state.orders.find(o=>o.id===x.id);if(!o)return reply({error:"Atendimento não encontrado."},404);const error=mechanicChange(state,o,x.action,actor,x,new Date().toISOString());if(error)return reply({error},409);if(!valid(state))return reply({error:"Dados inválidos."},400);const json=JSON.stringify(state);if(json.length>15000000)return reply({error:"Limite de armazenamento excedido."},413);await tx`UPDATE twco_app_state SET state=${json}::jsonb,revision=revision+1,updated_at=now() WHERE id=${stateId(actor)}`;return reply({ok:true,...mechanicResponse(state,actor)})})
}
async function customerApproval(req){await initialize();const url=new URL(req.url),token=url.searchParams.get("token")||"";if(!/^[a-f0-9]{64}$/.test(token))return reply({error:"Link inválido."},404);
 const needle=JSON.stringify({orders:[{approvalToken:token}]});
 const find=state=>state.orders.find(o=>o.approvalToken===token&&Date.parse(o.approvalExpiresAt)>Date.now());
 const view=(state,o,unit)=>({unit,demo:!!o.demoEvaluation,model:state.vehicles.find(v=>v.id===o.vehicle)?.model||"Veículo",items:o.items.map(x=>({description:x.description,quantity:x.quantity||1,cents:x.cents})),total:workflowTotal(o),approved:o.stage>=3,available:o.stage===2,contactRequested:!!o.contactRequestedAt});
 if(req.method==="GET"){const rows=await sql`SELECT id,revision,state::text AS state FROM twco_app_state WHERE state @> ${needle}::jsonb`;if(rows.length!==1)return reply({error:"Link indisponível ou expirado."},404);const [row]=rows;const {state}=stateResponse(row),o=find(state);return o?reply(view(state,o,Number(row.id)===2?"twi":"twco")):reply({error:"Link indisponível ou expirado."},404)}
 if(req.method!=="POST")return reply({error:"Método inválido"},405);const raw=await req.text();if(raw.length>1024)return reply({error:"Dados inválidos"},400);const x=JSON.parse(raw);
 return await sql.begin(async tx=>{const rows=await tx`SELECT id,revision,state::text AS state FROM twco_app_state WHERE state @> ${needle}::jsonb FOR UPDATE`;if(rows.length!==1)return reply({error:"Link indisponível ou expirado."},404);const [row]=rows;const {state}=stateResponse(row),o=find(state);if(!o)return reply({error:"Link indisponível ou expirado."},404);if(o.stage!==2)return reply(view(state,o,Number(row.id)===2?"twi":"twco"));const now=new Date().toISOString();
 if(x.action==="approve"&&x.confirm===true)approveOrder(o,now,"Cliente — link de aprovação");
 else if(x.action==="contact"){if(!o.contactRequestedAt){o.contactRequestedAt=now;const v=state.vehicles.find(v=>v.id===o.vehicle),c=state.clients.find(c=>c.id===v?.client);state.messages.push({id:randomBytes(16).toString("hex"),orderId:o.id,clientId:c?.id,client:c?.name,direction:"incoming",createdAt:now,text:"Cliente solicitou conversar sobre o orçamento de "+v?.model+".",status:"Recebido pelo link de aprovação"});o.events.push({text:"Cliente solicitou atendimento",at:now})}}else return reply({error:"Ação inválida."},400);
 if(!valid(state))return reply({error:"Dados inválidos."},400);const json=JSON.stringify(state);if(json.length>15000000)return reply({error:"Limite de armazenamento excedido."},413);await tx`UPDATE twco_app_state SET state=${json}::jsonb,revision=revision+1,updated_at=now() WHERE id=${row.id}`;return reply(view(state,o,Number(row.id)===2?"twi":"twco"))})
}

async function androidRelease(req,path){
 if(req.method!=="GET")return reply({error:"Método inválido"},405);
 const [table]=await sql`SELECT to_regclass('public.twco_android_release') IS NOT NULL AS exists`;
 if(!table?.exists)return reply({error:"Aplicativo ainda indisponível."},404);
 if(path==="android-version"){const [r]=await sql`SELECT version_code,version_name,sha256,size FROM twco_android_release ORDER BY version_code DESC LIMIT 1`;return r?reply({versionCode:r.version_code,versionName:r.version_name,sha256:r.sha256,size:r.size,downloadUrl:"/twco/api/android-apk"}):reply({error:"Aplicativo ainda indisponível."},404)}
 const [r]=await sql`SELECT apk_b64,sha256,size,version_name FROM twco_android_release ORDER BY version_code DESC LIMIT 1`;if(!r)return reply({error:"Aplicativo ainda indisponível."},404);const bytes=Buffer.from(r.apk_b64,"base64");if(bytes.length!==r.size||createHash("sha256").update(bytes).digest("hex")!==r.sha256)return reply({error:"Arquivo indisponível."},503);
 return new Response(bytes,{headers:{"Content-Type":"application/vnd.android.package-archive","Content-Disposition":"attachment; filename=\"TWCO-Mecanico.apk\"","Content-Length":String(bytes.length),"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}})
}
async function changeOwnPassword(req,actor){
 if(req.method!=="POST")return reply({error:"Método inválido"},405);
 if(actor.role==="master")return reply({error:"A senha Master é gerenciada pela administração."},403);
 const raw=await req.text();if(raw.length>2048)return reply({error:"Dados inválidos."},400);const x=JSON.parse(raw);
 if(typeof x.current!=="string"||typeof x.password!=="string"||x.password.length<10||x.password.length>128)return reply({error:"A nova senha deve ter de 10 a 128 caracteres."},400);
 return await sql.begin(async tx=>{const [u]=await tx`SELECT * FROM twco_team_users WHERE id=${actor.id} FOR UPDATE`;if(!u?.active||Number(u.version)!==actor.version||!passwordMatches(x.current,u.password_hash))return reply({error:"Senha atual incorreta."},403);const [updated]=await tx`UPDATE twco_team_users SET password_hash=${makePassword(x.password)},version=version+1 WHERE id=${actor.id} RETURNING *`;return reply({ok:true,user:publicAccount(updated)},200,{"Set-Cookie":cookie(token(updated))})})
}


const paymentMethods={"pix":"Pix","cash":"Dinheiro","debit":"Cartão de débito","credit":"Cartão de crédito à vista","installments":"Cartão de crédito parcelado","free":"Sem cobrança"};
function paymentPlanValid(plan,amount){return Array.isArray(plan)&&plan.length>=1&&plan.length<=10&&plan.every(p=>plain(p)&&Object.hasOwn(paymentMethods,p.method)&&Number.isSafeInteger(p.cents)&&p.cents>=0&&(amount===0?p.method==="free"&&p.cents===0&&plan.length===1:p.method!=="free"&&p.cents>0)&&Number.isInteger(p.installments)&&(p.method==="installments"?p.installments>=2&&p.installments<=24:p.installments===1))&&plan.reduce((n,p)=>n+p.cents,0)===amount}
function validPayment(o){if(o.paymentPlan===undefined)return true;const p=o.paymentPlan,amount=workflowTotal(o);if(!plain(p)||typeof p.id!=="string"||!paymentPlanValid(p.parts,amount)||![5,6].includes(o.stage)||new Set(p.parts.map(x=>x.id)).size!==p.parts.length)return false;let paid=0,waiting=false;for(const part of p.parts){if(typeof part.id!=="string")return false;if(part.confirmedAt){if(waiting||!Number.isFinite(Date.parse(part.confirmedAt))||typeof part.confirmedBy!=="string")return false;paid+=part.cents}else waiting=true}return (o.paid||0)===paid&&(o.stage===6?!waiting&&paid===amount:waiting)}
function paymentChange(o,x,actor,now){
 const amount=workflowTotal(o),p=o.paymentPlan;
 if(x.action==="confirm"&&p?.id===x.planId&&p.parts.some(y=>y.id===x.partId&&y.confirmedAt))return null;
 if(o.stage!==5)return "O veículo não está disponível para pagamento.";
 if(x.action==="plan"){
  if(!paymentPlanValid(x.parts,amount))return "A soma dos pagamentos deve corresponder ao total do atendimento.";
  const clean=x.parts.map(y=>({method:y.method,cents:y.cents,installments:y.installments}));
  if(p){const current=p.parts.map(y=>({method:y.method,cents:y.cents,installments:y.installments}));return isDeepStrictEqual(clean,current)?null:"Já existe uma divisão de pagamento. Retome a confirmação ou altere antes de receber."}
  if(clean.length>5)return "Selecione no máximo cinco formas de pagamento.";
  if((o.paid||0)!==0)return "Há um pagamento anterior. Confira os registros.";
  o.paymentPlan={id:randomBytes(16).toString("hex"),createdAt:now,parts:clean.map(y=>({...y,id:randomBytes(12).toString("hex")}))};return null
 }
 if(!p||p.id!==x.planId)return "A divisão de pagamento foi alterada. Atualize e tente novamente.";
 if(x.action==="cancel-plan"){if(p.parts.some(y=>y.confirmedAt))return "Já existem pagamentos confirmados.";delete o.paymentPlan;return null}
 if(x.action!=="confirm"||x.confirm!==true)return "Confirme o recebimento.";
 const next=p.parts.find(y=>!y.confirmedAt);if(!next||next.id!==x.partId)return "Confirme os pagamentos na ordem apresentada.";
 next.confirmedAt=now;next.confirmedBy=actor.id;next.confirmedByName=actor.name;
 o.paid=p.parts.filter(y=>y.confirmedAt).reduce((n,y)=>n+y.cents,0);
 o.events.push({text:"Pagamento registrado · "+paymentMethods[next.method]+(next.installments>1?" ("+next.installments+"x)":"")+" · "+workflowMoney(next.cents),at:now,actorId:actor.id});
 o.method=p.parts.filter(y=>y.confirmedAt).map(y=>paymentMethods[y.method]+(y.installments>1?" ("+y.installments+"x)":"")).join(" + ");
 if(p.parts.every(y=>y.confirmedAt)){o.stage=6;o.paidAt=now;o.completedAt=now;o.events.push({text:"Atendimento finalizado · pagamento integral confirmado",at:now,actorId:actor.id})}
 return null
}

let fiscalInit;
async function initializeFiscal(){await initialize();if(!fiscalInit)fiscalInit=(async()=>{
 await sql`CREATE TABLE IF NOT EXISTS twco_fiscal_settings(unit_id integer PRIMARY KEY CHECK(unit_id IN (1,2)),data jsonb NOT NULL DEFAULT '{}'::jsonb,updated_at timestamptz NOT NULL DEFAULT now())`;
 await sql`CREATE TABLE IF NOT EXISTS twco_fiscal_documents(unit_id integer NOT NULL CHECK(unit_id IN (1,2)),id uuid NOT NULL,source_key text NOT NULL,kind text NOT NULL CHECK(kind IN ('nfse','nfe','review')),status text NOT NULL DEFAULT 'draft',payload jsonb NOT NULL,created_by text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(unit_id,id),UNIQUE(unit_id,source_key,kind))`;
 })().catch(e=>{fiscalInit=undefined;throw e});await fiscalInit}
const fiscalText=(x,max=200)=>typeof x==="string"?x.trim().slice(0,max):"";

const fiscalAddressKeys=["cep","street","neighborhood","city","uf","number","complement"];
function fiscalAddress(v={}){const limits={cep:9,street:200,neighborhood:120,city:120,uf:2,number:20,complement:200};const a=Object.fromEntries(fiscalAddressKeys.map(k=>[k,fiscalText(v[k],limits[k])]));const cep=a.cep.replace(/\D/g,"");if(cep.length===8)a.cep=cep.slice(0,5)+"-"+cep.slice(5);a.uf=a.uf.toUpperCase();const formatted=[[a.street,a.number].filter(Boolean).join(", "),a.neighborhood,[a.city,a.uf].filter(Boolean).join(" - "),a.cep?"CEP "+a.cep:"",a.complement].filter(Boolean).join(" · ");return {...a,address:formatted||fiscalText(v.address,1000)}}
function fiscalRecipient(client={}){return {name:fiscalText(client.name),document:fiscalText(client.cpf||client.cnpj,30).replace(/\D/g,""),phone:fiscalText(client.phone,30),email:fiscalText(client.email),...fiscalAddress(client)}}
async function lookupCustomerCep(req,fetcher=fetch){
 const cep=new URL(req.url).searchParams.get("cep")||"";
 if(!/^\d{8}$/.test(cep))return reply({error:"CEP inválido."},400);
 try{const res=await fetcher("https://viacep.com.br/ws/"+cep+"/json/",{signal:AbortSignal.timeout(8000),redirect:"error",headers:{Accept:"application/json"}});if(!res.ok)throw Error("CEP indisponível");const d=await res.json();if(d.erro)return reply({error:"CEP não encontrado."},404);if(typeof d.localidade!=="string"||!(/^[A-Z]{2}$/.test(d.uf||"")))throw Error("Resposta inválida");return reply({cep,street:fiscalText(d.logradouro,200),neighborhood:fiscalText(d.bairro,120),city:fiscalText(d.localidade,120),uf:d.uf})}catch{return reply({error:"Consulta de CEP indisponível. Preencha o endereço manualmente."},503)}
}

function fiscalItems(items){if(!Array.isArray(items)||!items.length||items.length>100)throw Error("Informe de 1 a 100 itens.");
 return items.map(x=>{const description=fiscalText(x?.description,500),kind=x?.kind,quantity=x?.quantity,unitCents=x?.unitCents;if(!description||!["Peça","Serviço","Outro"].includes(kind)||!Number.isInteger(quantity)||quantity<1||quantity>1000||!Number.isSafeInteger(unitCents)||unitCents<0||unitCents>100000000||!Number.isSafeInteger(quantity*unitCents))throw Error("Confira descrição, tipo, quantidade e valor dos itens.");return {description,kind,quantity,unitCents,cents:quantity*unitCents}})}
function fiscalGroups(items){const groups={nfse:[],nfe:[],review:[]};for(const x of items){groups[x.kind==="Serviço"?"nfse":x.kind==="Peça"?"nfe":"review"].push(x)}return Object.entries(groups).filter(([,rows])=>rows.length).map(([kind,rows])=>({kind,items:rows,total:rows.reduce((n,x)=>n+x.cents,0)}))}
async function fiscalInsert(tx,unit,source,actor,payload,items){
 const out=[];for(const group of fiscalGroups(items)){const data={...payload,items:group.items,totalCents:group.total};const [row]=await tx`INSERT INTO twco_fiscal_documents(unit_id,id,source_key,kind,payload,created_by) VALUES(${unit},${crypto.randomUUID()},${source},${group.kind},${JSON.stringify(data)}::jsonb,${actor.id}) ON CONFLICT(unit_id,source_key,kind) DO NOTHING RETURNING id`;if(row)out.push(row.id)}
 return out;
}
async function fiscalFromPayment(tx,actor,state,o){
 const v=state.vehicles.find(v=>v.id===o.vehicle),client=state.clients.find(c=>c.id===v?.client);
 const items=o.items.map(x=>{const quantity=Number.isInteger(x.quantity)&&x.quantity>0?x.quantity:1;const exact=Number.isSafeInteger(x.unitCents)&&x.unitCents*quantity===x.cents;return {description:x.description,kind:["Serviço","Peça"].includes(x.kind)?x.kind:"Outro",quantity:exact?quantity:1,unitCents:exact?x.unitCents:x.cents,cents:x.cents}});
 if(!items.length)return [];
 return fiscalInsert(tx,stateId(actor),"order:"+o.id,actor,{origin:"payment",orderId:o.id,orderNumber:o.number,clientId:client?.id||null,recipient:fiscalRecipient(client||{}),vehicle:{model:v?.model||"",plate:v?.plate||""},paymentConfirmedAt:o.paidAt||null,sendWhatsApp:true},items);
}
function fiscalPack(row){return {id:row.id,kind:row.kind,status:row.status,...triageJson(row.payload),createdAt:row.created_at,updatedAt:row.updated_at}}
async function fiscalRoute(req,path,actor){
 if(!["master","attendant"].includes(actor.role))return reply({error:"Acesso restrito."},403);
 await initializeFiscal();const unit=stateId(actor);
 if(path==="fiscal/receipts"&&req.method==="GET"){const rows=await sql`SELECT * FROM twco_fiscal_documents WHERE unit_id=${unit} AND payload->>'origin'='manual' AND (payload ? 'payment' OR payload->>'financialRequested'='true') ORDER BY created_at DESC LIMIT 1000`;return reply({documents:rows.map(fiscalPack)})}
 if(path==="fiscal"&&req.method==="GET"){const rows=await sql`SELECT * FROM twco_fiscal_documents WHERE unit_id=${unit} ORDER BY created_at DESC,id LIMIT 1000`;const [cfg]=await sql`SELECT data FROM twco_fiscal_settings WHERE unit_id=${unit}`;return reply({documents:rows.map(fiscalPack),settings:cfg?triageJson(cfg.data):{},issuerReady:false,environment:"homologacao"})}
 if(req.method!=="POST")return reply({error:"Método inválido."},405);
 const raw=await req.text();if(raw.length>100000)return reply({error:"Dados muito extensos."},413);let b;try{b=JSON.parse(raw)}catch{return reply({error:"Dados inválidos."},400)}
 if(path==="fiscal/settings"){
 if(actor.role!=="master")return reply({error:"Configuração exclusiva do Master."},403);
 const data={legalName:fiscalText(b.legalName),cnpj:fiscalText(b.cnpj).replace(/\D/g,""),ie:fiscalText(b.ie,30),im:fiscalText(b.im,30),regime:fiscalText(b.regime,80),city:fiscalText(b.city,100),cityCode:fiscalText(b.cityCode,7),address:fiscalText(b.address,300),serviceCode:fiscalText(b.serviceCode,30),email:fiscalText(b.email,200)};
 if(!data.legalName||!/^\d{14}$/.test(data.cnpj)||!data.city||!/^\d{7}$/.test(data.cityCode)||!data.regime)return reply({error:"Informe razão social, CNPJ, município, código IBGE e regime tributário."},400);
 await sql`INSERT INTO twco_fiscal_settings(unit_id,data) VALUES(${unit},${JSON.stringify(data)}::jsonb) ON CONFLICT(unit_id) DO UPDATE SET data=EXCLUDED.data,updated_at=now()`;return reply({ok:true});
 }
 if(path==="fiscal"){
 try{if(typeof b.requestId!=="string"||!(/^[0-9a-f-]{36}$/i.test(b.requestId)))throw Error("Solicitação inválida.");
 const recipient={name:fiscalText(b.recipient?.name),document:fiscalText(b.recipient?.document,30).replace(/\D/g,""),phone:fiscalText(b.recipient?.phone,30),email:fiscalText(b.recipient?.email),...fiscalAddress(b.recipient||{})};
 let clientId=null;if(b.clientId){const [row]=await sql`SELECT state::text AS state FROM twco_app_state WHERE id=${unit}`;const client=decodeState(row.state).clients.find(c=>c.id===b.clientId);if(!client)throw Error("Cliente não encontrado nesta unidade.");clientId=client.id;recipient.name=recipient.name||client.name;recipient.document=recipient.document||(client.cpf||"").replace(/\D/g,"");recipient.phone=recipient.phone||client.phone||"";recipient.email=recipient.email||fiscalText(client.email);if(!recipient.address)Object.assign(recipient,fiscalAddress(client))}
 if(!recipient.name||recipient.document&&!/^(?:\d{11}|\d{14})$/.test(recipient.document))throw Error("Confira o destinatário e o CPF/CNPJ.");
 const [catalogState]=await sql`SELECT state::text AS state FROM twco_app_state WHERE id=${unit}`;const catalog=decodeState(catalogState.state).catalog;const items=fiscalItems(Array.isArray(b.items)?b.items.map(x=>{const item=Number.isInteger(x?.catalogIndex)?catalog[x.catalogIndex]:null;if(!item||item.name!==x.description||!["Peça","Serviço"].includes(item.kind)||item.kind!==x.kind)throw Error("Item não encontrado no catálogo da unidade. Atualize a página e selecione novamente.");return {...x,description:item.name,kind:item.kind}}):b.items);
 const created=await sql.begin(tx=>fiscalInsert(tx,unit,"manual:"+b.requestId,actor,{origin:"manual",clientId,recipient,sendWhatsApp:b.sendWhatsApp===true,financialRequested:b.financialRequested===true,notes:fiscalText(b.notes,1000)},items));return reply({ok:true,created},201);
 }catch(e){return reply({error:e.message||"Dados inválidos."},400)}
 }
 const paymentMatch=path.match(/^fiscal\/([0-9a-f-]{36})\/payment$/i);
 if(paymentMatch){
 if(b?.confirm!==true||!["pix","cash","debit","credit","installments"].includes(b.method))return reply({error:"Confirme o recebimento e a forma de pagamento."},400);
 return await sql.begin(async tx=>{
 const [row]=await tx`SELECT * FROM twco_fiscal_documents WHERE unit_id=${unit} AND id=${paymentMatch[1]} FOR UPDATE`;
 if(!row)return reply({error:"Documento não encontrado."},404);
 const doc=triageJson(row.payload);
 if(doc.origin==="payment"||doc.paymentConfirmedAt||doc.payment?.confirmedAt)return reply({ok:true,document:fiscalPack(row),alreadyPaid:true});
 if(row.status==="cancelled"||doc.origin!=="manual"||!Number.isSafeInteger(doc.totalCents)||doc.totalCents<=0)return reply({error:"Documento indisponível para pagamento."},409);
 const installments=b.method==="installments"?Number(b.installments):1;
 if(!Number.isInteger(installments)||installments<1||installments>24||(b.method==="installments"&&installments<2))return reply({error:"Informe a quantidade de parcelas (2 a 24)."},400);
 const now=new Date().toISOString();
 const next={...doc,paymentConfirmedAt:now,payment:{confirmedAt:now,confirmedBy:actor.id,confirmedByName:actor.name,method:b.method,installments,cents:doc.totalCents,notes:fiscalText(b.notes,500)}};
 const [saved]=await tx`UPDATE twco_fiscal_documents SET payload=${JSON.stringify(next)}::jsonb,updated_at=now() WHERE unit_id=${unit} AND id=${row.id} RETURNING *`;
 return reply({ok:true,document:fiscalPack(saved)});
 });
 }
 const m=path.match(/^fiscal\/([0-9a-f-]{36})\/(validate|issue)$/i);
 if(m){const [row]=await sql`SELECT * FROM twco_fiscal_documents WHERE unit_id=${unit} AND id=${m[1]}`;if(!row)return reply({error:"Documento não encontrado."},404);if(m[2]==="issue")return reply({error:"Emissão oficial bloqueada: configure certificado A1, regras fiscais e valide a integração em homologação."},409);
 const doc=fiscalPack(row),[cfg]=await sql`SELECT data FROM twco_fiscal_settings WHERE unit_id=${unit}`;const settings=cfg?triageJson(cfg.data):{};const problems=[];if(!settings.cnpj)problems.push("Configurar emitente da unidade");if(!doc.recipient?.name)problems.push("Informar destinatário");if(!/^(?:\d{11}|\d{14})$/.test(String(doc.recipient?.document||"").replace(/\D/g,"")))problems.push("Conferir CPF/CNPJ do destinatário");if(doc.kind==="review")problems.push("Classificar itens como produto ou serviço");if(doc.kind==="nfe")problems.push("Validar NCM, CFOP, CST/CSOSN e tributos dos produtos");if(doc.kind==="nfse")problems.push("Validar código do serviço, município e incidência tributária");problems.push("Certificado A1 e autorização em homologação pendentes");return reply({ready:false,problems})}
 return reply({error:"Rota inválida."},404)
}

async function paymentRoute(req,actor){if(req.method!=="POST")return reply({error:"Método inválido"},405);const raw=await req.text();if(raw.length>12000)return reply({error:"Dados inválidos."},400);const x=JSON.parse(raw);if(!plain(x)||typeof x.id!=="string")return reply({error:"Atendimento inválido."},400);
 await initializeFiscal();return await sql.begin(async tx=>{const [row]=await tx`SELECT revision,state::text AS state FROM twco_app_state WHERE id=${stateId(actor)} FOR UPDATE`;const {state}=stateResponse(row),o=state.orders.find(o=>o.id===x.id);if(!o)return reply({error:"Atendimento não encontrado."},404);const priorStage=o.stage;const error=paymentChange(o,x,actor,new Date().toISOString());if(error)return reply({error},409);if(!valid(state))return reply({error:"Pagamento inválido."},400);const json=JSON.stringify(state);if(json.length>15000000)return reply({error:"Limite de armazenamento excedido."},413);const [saved]=await tx`UPDATE twco_app_state SET state=${json}::jsonb,revision=revision+1,updated_at=now() WHERE id=${stateId(actor)} RETURNING revision,state::text AS state`;const fiscalCreated=priorStage===5&&o.stage===6?await fiscalFromPayment(tx,actor,state,o):[];return reply({...stateResponse(saved),fiscalCreated})})
}


function unitDate(v){if(!v)return "";if(typeof v==="number")v=new Date(v<1e12?v*1000:v).toISOString();if(typeof v!=="string")return "";const br=v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\D|$)/);if(br)return br[3]+"-"+br[2].padStart(2,"0")+"-"+br[1].padStart(2,"0");if(/^\d{4}-\d{2}-\d{2}$/.test(v))return v;const d=new Date(v);return isNaN(d.getTime())?"":new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit"}).format(d)}
function unitMetrics(state,from,to){const within=d=>!!d&&d>=from&&d<=to;const orders=state.orders.filter(o=>within(unitDate(o.createdAt)||unitDate(o.events?.[0]?.at)));let revenue=0;for(const o of state.orders){const parts=o.paymentPlan?o.paymentPlan.parts.filter(p=>p.confirmedAt):o.stage===6?[{cents:o.paid||0,confirmedAt:o.paidAt||o.completedAt||o.events?.findLast(x=>/^pagamento registrado/i.test(x.text||""))?.at}]:[];for(const p of parts)if(within(unitDate(p.confirmedAt)))revenue+=p.cents}const customers=new Set(orders.map(o=>state.vehicles.find(v=>v.id===o.vehicle)?.client).filter(Boolean));for(const c of state.clients)if(within(unitDate(c.createdAt)))customers.add(c.id);return {revenue,vehicles:new Set(orders.map(o=>o.vehicle)).size,active:new Set(state.orders.filter(o=>o.stage<6).map(o=>o.vehicle)).size,approvals:state.orders.filter(o=>o.stage===2).length,ready:state.orders.filter(o=>o.stage===5).length,customers:customers.size,receivable:state.orders.filter(o=>[4,5].includes(o.stage)).reduce((n,o)=>n+Math.max(0,workflowTotal(o)-(o.paid||0)),0)}}
async function masterSummary(req,actor){await initialize();const p=new URL(req.url).searchParams,from=p.get("from")||"",to=p.get("to")||"";if(!/^\d{4}-\d{2}-\d{2}$/.test(from)||!/^\d{4}-\d{2}-\d{2}$/.test(to)||from>to)return reply({error:"Período inválido."},400);const rows=await sql`SELECT id,revision,state::text AS state FROM twco_app_state WHERE id=${stateId(actor)}`;if(rows.length!==1)throw Error("Missing unit");return reply({units:rows.map(row=>({unit:Number(row.id)===1?"twco":"twi",...unitMetrics(stateResponse(row).state,from,to)}))})}



let triageInit;
async function initializeTriage(){
 await initialize();
 if(!triageInit)triageInit=(async()=>{
 await sql`CREATE TABLE IF NOT EXISTS twco_workflows (unit_id integer NOT NULL CHECK(unit_id IN (1,2)), id uuid NOT NULL, name text NOT NULL, definition jsonb NOT NULL, active boolean NOT NULL DEFAULT false, revision integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(unit_id,id))`;
 await sql`CREATE TABLE IF NOT EXISTS twco_workflow_catalog (unit_id integer PRIMARY KEY CHECK(unit_id IN (1,2)))`;
 await sql`CREATE TABLE IF NOT EXISTS twco_triage_upgrade (unit_id integer PRIMARY KEY CHECK(unit_id IN (1,2)))`;
 await sql`CREATE TABLE IF NOT EXISTS twco_triage_quote_upgrade (unit_id integer PRIMARY KEY CHECK(unit_id IN (1,2)))`;
 await sql`CREATE TABLE IF NOT EXISTS twco_triage_sessions (unit_id integer NOT NULL CHECK(unit_id IN (1,2)), client_id text NOT NULL, workflow_id uuid NOT NULL, workflow_revision integer NOT NULL, state jsonb NOT NULL, summary jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(unit_id,client_id))`;
 await sql`CREATE TABLE IF NOT EXISTS twco_triage_events (unit_id integer NOT NULL CHECK(unit_id IN (1,2)), event_id text NOT NULL, client_id text NOT NULL, result jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(unit_id,event_id))`;
 })().catch(e=>{triageInit=undefined;throw e});
 await triageInit;
}
const triageJson=v=>typeof v==="string"?JSON.parse(v):v;
const triagePhone=v=>{let p=String(v||"").replace(/\D/g,"");if(p.length===10||p.length===11)p="55"+p;return /^55[1-9]\d{9,10}$/.test(p)?p:""};
function triageBridgeReady(unit){
 const prefix=unit==="twi"?"TWI":"TWCO";
 return Bun.env[prefix+"_TRIAGE_BRIDGE_READY"]==="true"&&String(Bun.env[prefix+"_TRIAGE_WEBHOOK_SECRET"]||"").length>=32;
}
async function readTriage(req,actor){
 if(!["master","attendant"].includes(actor.role))return reply({error:"Acesso restrito."},403);
 if(req.method!=="GET")return reply({error:"Método inválido."},405);
 const client=new URL(req.url).searchParams.get("client")||"";
 if(!client||client.length>200)return reply({error:"Cliente inválido."},400);
 await initializeTriage();
 const unit=stateId(actor);
 const [current]=await sql`SELECT state::text AS state FROM twco_app_state WHERE id=${unit}`;
 if(!current||!decodeState(current.state).clients.some(c=>c.id===client))return reply({error:"Cliente não encontrado."},404);
 const [row]=await sql`SELECT summary,updated_at FROM twco_triage_sessions WHERE unit_id=${unit} AND client_id=${client}`;
 return reply({summary:row?triageJson(row.summary):null,updatedAt:row?.updated_at||null});
}
// Contract for the future unit-specific WhatsApp bridge. The bridge sends only
// authentic inbound customer messages and is responsible for sending the returned reply.
async function triageInbound(req,unit){
 if(!Object.hasOwn(units,unit)||req.method!=="POST")return reply({error:"Rota inválida."},404);
 const prefix=unit==="twi"?"TWI":"TWCO";
 const secret=String(Bun.env[prefix+"_TRIAGE_WEBHOOK_SECRET"]||"");
 if(!triageBridgeReady(unit))return reply({error:"Integração não habilitada."},503);
 if(!equal(req.headers.get("authorization")||"","Bearer "+secret))return reply({error:"Acesso necessário."},401);
 if(Number(req.headers.get("content-length")||0)>20000)return reply({error:"Evento muito grande."},413);
 const raw=await req.text();if(raw.length>20000)return reply({error:"Evento muito grande."},413);
 let body;try{body=JSON.parse(raw)}catch{return reply({error:"Evento inválido."},400)}
 if(!plain(body)||body.direction!=="incoming"||typeof body.eventId!=="string"||!body.eventId.trim()||body.eventId.length>250||typeof body.input!=="string"||!body.input.trim()||body.input.length>1000)return reply({error:"Evento inválido."},400);
 const phone=triagePhone(body.phone);if(!phone)return reply({error:"Telefone inválido."},400);
 await initializeTriage();const id=units[unit],now=new Date().toISOString();
 return await sql.begin(async tx=>{
  const [locked]=await tx`SELECT revision,state::text AS state FROM twco_app_state WHERE id=${id} FOR UPDATE`;
  const [duplicate]=await tx`SELECT result FROM twco_triage_events WHERE unit_id=${id} AND event_id=${body.eventId}`;
  if(duplicate)return reply({...triageJson(duplicate.result),duplicate:true,reply:null});
  const [active]=await tx`SELECT * FROM twco_workflows WHERE unit_id=${id} AND active=true ORDER BY created_at LIMIT 1`;
  if(!active)return reply({error:"Nenhuma automação ativa nesta unidade."},409);
  const state=decodeState(locked.state);
  let client=state.clients.find(c=>triagePhone(c.phone)===phone);
  if(!client){if(state.clients.length>=3000)return reply({error:"Limite de contatos atingido."},409);client={id:crypto.randomUUID(),name:(typeof body.name==="string"?body.name.trim().slice(0,200):"")||phone,phone,cpf:"",createdAt:now};state.clients.push(client)}
  const [prev]=await tx`SELECT * FROM twco_triage_sessions WHERE unit_id=${id} AND client_id=${client.id} FOR UPDATE`;
  const old=prev?triageJson(prev.state):null;
  const def=triageJson(active.definition);
  let result;
  // Handoff is sticky: ordinary customer replies never restart a completed automation.
  if(old?.step==="human")result={state:old,handoff:true};
  else result=await advanceTWWorkflow(def,prev?.workflow_id===active.id&&Number(prev.workflow_revision)===Number(active.revision)?old:null,body.input,async()=>({confirmed:false,count:0,equipment_ids:[]}),undefined,unit);
  const summary=old?.step==="human"?triageJson(prev.summary):summarizeTWWorkflow(def,result.state);
  if(state.messages.length>=3000)return reply({error:"Limite de mensagens atingido."},409);
  const newAnswer=Array.isArray(result.state?.answers)?result.state.answers.find(x=>x.node===old?.node)?.answer:null;const oldAnswer=Array.isArray(old?.answers)?old.answers.find(x=>x.node===old?.node)?.answer:null;const selectedAnswer=old?.step!=="human"&&newAnswer&&newAnswer!==oldAnswer?newAnswer:null;
  state.messages.push({id:crypto.randomUUID(),clientId:client.id,client:client.name,direction:"incoming",createdAt:now,text:selectedAnswer||body.input,status:"Recebida",source:"triage",triagePending:!result.handoff,...(result.handoff?{triageHandoff:true}:{})});
  await tx`UPDATE twco_app_state SET state=${JSON.stringify(state)}::jsonb,revision=revision+1,updated_at=now() WHERE id=${id}`;
  await tx`INSERT INTO twco_triage_sessions(unit_id,client_id,workflow_id,workflow_revision,state,summary) VALUES(${id},${client.id},${active.id},${active.revision},${JSON.stringify(result.state)}::jsonb,${JSON.stringify(summary)}::jsonb) ON CONFLICT(unit_id,client_id) DO UPDATE SET workflow_id=EXCLUDED.workflow_id,workflow_revision=EXCLUDED.workflow_revision,state=EXCLUDED.state,summary=EXCLUDED.summary,updated_at=now()`;
  const response={clientId:client.id,handoff:!!result.handoff,reply:result.reply||null};
  await tx`INSERT INTO twco_triage_events(unit_id,event_id,client_id,result) VALUES(${id},${body.eventId},${client.id},${JSON.stringify(response)}::jsonb)`;
  return reply(response);
 });
}

async function twcoWorkflowRoute(req,path,actor){
 if(actor.role!=="master")return reply({error:"Acesso exclusivo do Master."},403);
 const unit=stateId(actor);
 await initializeTriage();
 const pack=w=>({id:w.id,name:w.name,definition:typeof w.definition==="string"?JSON.parse(w.definition):w.definition,active:w.active,revision:Number(w.revision)});
 if(path==="workflows/health"&&req.method==="GET")return reply(await twWaHealth(actor.unit));
 if(path==="workflows"&&req.method==="GET"){
  await sql.begin(async tx=>{
   const marker=await tx`INSERT INTO twco_workflow_catalog(unit_id) VALUES(${unit}) ON CONFLICT DO NOTHING RETURNING unit_id`;
   if(marker.length){const w=normalizeTWWorkflow(defaultTWWorkflow);await tx`INSERT INTO twco_workflows(unit_id,id,name,definition) VALUES(${unit},${crypto.randomUUID()},${w.name},${JSON.stringify(w.definition)}::jsonb)`}
   const upgrade=await tx`INSERT INTO twco_triage_upgrade(unit_id) VALUES(${unit}) ON CONFLICT DO NOTHING RETURNING unit_id`;
   if(upgrade.length&&!marker.length){const w=normalizeTWWorkflow(defaultTWWorkflow);const starter=await tx`UPDATE twco_workflows SET name=${w.name},definition=${JSON.stringify(w.definition)}::jsonb,revision=revision+1 WHERE unit_id=${unit} AND name='Atendimento principal' AND active=false AND revision=1 AND jsonb_array_length(definition->'nodes')=2 RETURNING id`;if(!starter.length){await tx`UPDATE twco_workflows SET name=LEFT(name,70)||' · versão anterior',active=false,revision=revision+1 WHERE unit_id=${unit} AND name=${w.name}`;await tx`INSERT INTO twco_workflows(unit_id,id,name,definition) VALUES(${unit},${crypto.randomUUID()},${w.name},${JSON.stringify(w.definition)}::jsonb)`}}
   const quoteUpgrade=await tx`INSERT INTO twco_triage_quote_upgrade(unit_id) VALUES(${unit}) ON CONFLICT DO NOTHING RETURNING unit_id`;
   if(quoteUpgrade.length){
    const [current]=await tx`SELECT * FROM twco_workflows WHERE unit_id=${unit} AND name='Atendimento principal' ORDER BY created_at LIMIT 1 FOR UPDATE`;
    if(current){
     const def=triageJson(current.definition),template=normalizeTWWorkflow(defaultTWWorkflow).definition;
     const welcome=def.nodes.find(n=>n.id===def.root),service=def.nodes.find(n=>n.id==="service_action"),quote=service?.options?.find(o=>o.id==="quote"),vehicle=def.nodes.find(n=>n.id==="vehicle");
     let changed=false;
     if(welcome&&welcome.message==="Olá! Tudo bem? Seja bem-vindo à nossa oficina. Para agilizar seu atendimento, me conte o que você precisa hoje."){welcome.message=template.nodes.find(n=>n.id==="welcome").message;changed=true}
     if(quote?.next==="vehicle"&&vehicle?.next==="human"&&!def.nodes.some(n=>["quote_vehicle","quote_human"].includes(n.id))){
      quote.next="quote_vehicle";def.nodes.push(...template.nodes.filter(n=>["quote_vehicle","quote_human"].includes(n.id)));changed=true
     }
     if(changed){const normalized=normalizeTWWorkflow({name:current.name,definition:def});await tx`UPDATE twco_workflows SET definition=${JSON.stringify(normalized.definition)}::jsonb,revision=revision+1 WHERE unit_id=${unit} AND id=${current.id}`}
    }
   }
  });
  const rows=await sql`SELECT * FROM twco_workflows WHERE unit_id=${unit} ORDER BY created_at,id`;
  return reply({workflows:rows.map(pack),pilot:{active:0},realSendEnabled:await twWaReady(actor.unit)});
 }
 if(req.method!=="POST")return reply({error:"Método inválido."},405);
 const raw=await req.text();if(raw.length>150000)return reply({error:"Limite de dados excedido."},413);
 let body;try{body=JSON.parse(raw||"{}")}catch{return reply({error:"Dados inválidos."},400)}
 const normalize=value=>{try{return normalizeTWWorkflow(value)}catch(err){throw Object.assign(Error(err.message),{workflowValidation:true})}};
 try{
 if(path==="workflows"){
  const w=normalize(body),id=crypto.randomUUID();
  const [row]=await sql`INSERT INTO twco_workflows(unit_id,id,name,definition) VALUES(${unit},${id},${w.name},${JSON.stringify(w.definition)}::jsonb) RETURNING *`;
  return reply(pack(row),201);
 }
 const m=path.match(/^workflows\/([0-9a-f-]{36})(?:\/(simulate|duplicate|activate|deactivate|delete))?$/i);
 if(!m||!/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.test(m[1]))return reply({error:"Rota inválida."},404);
 const [,id,action]=m;
 const [row]=await sql`SELECT * FROM twco_workflows WHERE unit_id=${unit} AND id=${id}`;
 if(!row)return reply({error:"Automação não encontrada."},404);
 const w=pack(row);
 if(action==="simulate"){
  if(typeof body.input!=="string"||body.input.length>1000||body.state!==null&&body.state!==undefined&&(!plain(body.state)||JSON.stringify(body.state).length>20000))return reply({error:"Dados de simulação inválidos."},400);
  const state=body.state?{...body.state}:null;
  const result=await advanceTWWorkflow(w.definition,state,body.input,async()=>({confirmed:false,count:0,equipment_ids:[],reason:"twco_schedule_not_verified"}),undefined,actor.unit);return reply({...result,summary:summarizeTWWorkflow(w.definition,result.state)});
 }
 if(action==="duplicate"){
  const [copy]=await sql`INSERT INTO twco_workflows(unit_id,id,name,definition) VALUES(${unit},${crypto.randomUUID()},${(w.name+" (cópia)").slice(0,100)},${JSON.stringify(w.definition)}::jsonb) RETURNING *`;return reply(pack(copy),201);
 }
 if(action==="activate"){if(body.confirm!==true)return reply({error:"Confirme a ativação."},400);try{await twWaActivateHooks(actor.unit)}catch(e){return reply({error:e.message||"Não foi possível preparar o WhatsApp."},409)}return await sql.begin(async tx=>{await tx`SELECT id FROM twco_app_state WHERE id=${unit} FOR UPDATE`;await tx`UPDATE twco_workflows SET active=false WHERE unit_id=${unit}`;const [activated]=await tx`UPDATE twco_workflows SET active=true WHERE unit_id=${unit} AND id=${id} RETURNING *`;return activated?reply(pack(activated)):reply({error:"Automação não encontrada."},404)})}
 if(action==="deactivate"){await sql`UPDATE twco_workflows SET active=false WHERE unit_id=${unit} AND id=${id}`;return reply({ok:true})}
 if(action==="delete"){const rows=await sql`DELETE FROM twco_workflows WHERE unit_id=${unit} AND id=${id} AND active=false RETURNING id`;return rows.length?reply({ok:true}):reply({error:"Desative a automação antes de excluir."},409)}
 const next=normalize(body);
 if(!Number.isInteger(body.revision)||body.revision!==w.revision)return reply({error:"Automação alterada em outra sessão. Reabra o editor."},409);
 const rows=await sql`UPDATE twco_workflows SET name=${next.name},definition=${JSON.stringify(next.definition)}::jsonb,revision=revision+1 WHERE unit_id=${unit} AND id=${id} AND revision=${body.revision} RETURNING *`;
 return rows.length?reply(pack(rows[0])):reply({error:"Automação alterada em outra sessão. Reabra o editor."},409);
 }catch(err){if(err?.workflowValidation)return reply({error:err.message},400);throw err}
}


let twWaInit;
async function initializeTwWa(){
 await initialize();
 if(!twWaInit)twWaInit=(async()=>{
 await sql`CREATE TABLE IF NOT EXISTS twco_wa_connections (id uuid PRIMARY KEY, unit_id integer NOT NULL CHECK(unit_id IN (1,2)), name text NOT NULL, session_id text NOT NULL UNIQUE, phone text, enabled boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now())`;
 })().catch(e=>{twWaInit=undefined;throw e});
 await twWaInit;
}
function twWaConfigured(){return !!(Bun.env.TWCO_WAKG_URL&&Bun.env.TWCO_WAKG_API_KEY)}
function twWaGateway(session,fetcher=fetch){
 if(!/^twco-(twco|twi)-[0-9a-f-]{36}$/.test(session))throw Error("Sessão inválida");
 const base=new URL(Bun.env.TWCO_WAKG_URL||"");
 if(base.protocol!=="https:"&&!(base.protocol==="http:"&&base.hostname.endsWith(".railway.internal")))throw Error("Gateway inválido");
 if(base.username||base.password||base.search||base.hash||!Bun.env.TWCO_WAKG_API_KEY)throw Error("Gateway indisponível");
 const root=base.href.replace(/\/$/,"").replace(/\/api$/,"")+"/api";
 const endpoint="/sessions/"+encodeURIComponent(session);
 async function call(path,method="GET",body){
 const res=await fetcher(root+path,{method,redirect:"error",headers:{"X-API-Key":Bun.env.TWCO_WAKG_API_KEY,...(body?{"Content-Type":"application/json"}:{})},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(20000)});
 if(!res.ok)throw Object.assign(Error("Gateway recusou a operação"),{status:res.status});
 const x=await res.json();if(x?.status===false)throw Error("Operação não confirmada");return x?.data??x;
 }
 return {sendPdf:async(jid,bytes,filename,caption)=>{if(!twWaJid(jid))throw Error("Conversa inválida");const form=new FormData();form.append("file",new Blob([bytes],{type:"application/pdf"}),filename);form.append("type","document");form.append("caption",caption);const res=await fetcher(root+"/messages/"+encodeURIComponent(session)+"/"+encodeURIComponent(jid)+"/media",{method:"POST",redirect:"error",headers:{"X-API-Key":Bun.env.TWCO_WAKG_API_KEY},body:form,signal:AbortSignal.timeout(30000)});if(!res.ok)throw Object.assign(Error("Gateway recusou ou não confirmou o PDF"),{status:res.status});const x=await res.json();if(x?.status!==true)throw Error("Envio não confirmado");return x.data??x;},session:()=>call(endpoint),sessions:()=>call("/sessions"),create:name=>call("/sessions","POST",{name,sessionId:session}),start:()=>call(endpoint+"/start","POST"),qr:()=>call(endpoint+"/qr"),logout:()=>call(endpoint+"/logout","POST"),hooks:()=>call("/webhooks/"+encodeURIComponent(session)),addHook:body=>call("/webhooks/"+encodeURIComponent(session),"POST",body),send:async(jid,r)=>{if(!twWaJid(jid)||typeof r?.text!=="string"||!r.text.trim())throw Error("Mensagem inválida");const p="/messages/"+encodeURIComponent(session)+"/"+encodeURIComponent(jid);const opts=r.options||[];if(opts.length&&opts.length<=10&&opts.every(o=>typeof o.id==="string"&&/^[-_a-zA-Z0-9]{1,80}$/.test(o.id)&&typeof o.label==="string"&&o.label.length<=24)){const buttons=opts.map(o=>({type:"quick_reply",id:o.id,displayText:o.label}));try{return await call(p+"/interactive","POST",{body:r.text,buttons})}catch(err){if(![400,404,405,422].includes(err.status))throw err;console.warn("TWCO single-message quick replies rejected; using one numbered text",err.status)}}return call(p+"/send","POST",{message:{text:r.text+(opts.length?"\n\n"+opts.map((o,i)=>(i+1)+". "+o.label).join("\n"):"")}})}};
}
function twWaStatus(s){const v=String(s?.status||s?.state||"").toLowerCase();return ["connected","open"].includes(v)?"connected":["connecting","scan_qr","qr","starting"].includes(v)?"connecting":"disconnected"}
function twWaPhone(s){const v=String(s?.me?.id||s?.me?.jid||s?.phone||s?.phoneNumber||"").split("@")[0].split(":")[0].replace(/^\+/,"");return /^\d{8,15}$/.test(v)?"+"+v:null}
const twWaPublic=(row,status,phone=row.phone)=>({id:row.id,name:row.name,phone:phone||null,status,enabled:row.enabled});
async function twWaSession(row){
 const wa=twWaGateway(row.session_id);let original;
 try{const s=await wa.session();if(s&&(s.status||s.state)&&!["error","unavailable","unknown"].includes(String(s.status||s.state).toLowerCase()))return s}catch(e){original=e}
 const rows=await wa.sessions();if(!Array.isArray(rows))throw original||Error("Resposta inválida");
 const found=rows.find(s=>s.sessionId===row.session_id||s.id===row.session_id);
 if(!found)throw Object.assign(Error("Sessão não encontrada"),{status:404});
 return found;
}
async function twWaInfo(row){
 if(!row.enabled)return twWaPublic(row,"disconnected");
 try{const s=await twWaSession(row),status=twWaStatus(s),phone=twWaPhone(s)||row.phone;
 if(phone&&phone!==row.phone)try{await sql`UPDATE twco_wa_connections SET phone=${phone} WHERE id=${row.id} AND unit_id=${row.unit_id}`}catch(e){console.warn("TWCO phone persistence failed",e.code||e.name)}
 return twWaPublic(row,status,phone);
 }catch(e){return twWaPublic(row,e.status===404?"disconnected":"error")}
}
async function twWaRoute(req,path,actor){
 if(!["master","attendant"].includes(actor.role))return reply({error:"Acesso restrito."},403);
 await initializeTwWa();const unit=stateId(actor);
 if(path==="connections/whatsapp"&&req.method==="GET"){
 const rows=await sql`SELECT * FROM twco_wa_connections WHERE unit_id=${unit} AND enabled=true ORDER BY created_at`;
 return reply({configured:twWaConfigured(),connections:await Promise.all(rows.map(twWaInfo))});
 }
 if(path==="connections/whatsapp"&&req.method==="POST"){
 if(!twWaConfigured())return reply({error:"Gateway WhatsApp ainda não configurado."},503);
 const raw=await req.text();if(raw.length>2000)return reply({error:"Dados inválidos."},400);
 let body;try{body=JSON.parse(raw)}catch{return reply({error:"Dados inválidos."},400)}
 const name=typeof body?.name==="string"?body.name.trim():"";if(!name||name.length>100)return reply({error:"Informe o nome da conexão."},400);
 return await sql.begin(async tx=>{
 await tx`SELECT id FROM twco_app_state WHERE id=${unit} FOR UPDATE`;
 const rows=await tx`SELECT id FROM twco_wa_connections WHERE unit_id=${unit} AND enabled=true`;
 if(rows.length>=10)return reply({error:"Limite de 10 conexões por unidade."},409);
 const id=crypto.randomUUID(),session="twco-"+actor.unit+"-"+id;
 const [row]=await tx`INSERT INTO twco_wa_connections(id,unit_id,name,session_id) VALUES(${id},${unit},${name},${session}) RETURNING *`;
 return reply(twWaPublic(row,"disconnected"),201);
 });
 }
 const m=path.match(/^connections\/whatsapp\/([0-9a-f-]{36})\/(pair|qr|disconnect)$/);if(!m)return reply({error:"Rota inválida."},404);
 const [,id,action]=m;if((action==="qr"?req.method!=="GET":req.method!=="POST"))return reply({error:"Método inválido."},405);
 const [row]=await sql`SELECT * FROM twco_wa_connections WHERE unit_id=${unit} AND id=${id} AND enabled=true`;
 if(!row)return reply({error:"Conexão não encontrada nesta unidade."},404);
 if(!twWaConfigured())return reply({error:"Gateway WhatsApp ainda não configurado."},503);
 try{
 const wa=twWaGateway(row.session_id);
 if(action==="pair"){
 let session;try{session=await wa.session()}catch(e){if(e.status!==404)throw e;session=await wa.create((actor.unit==="twi"?"TWI":"TW&CO")+" · "+row.name)}
 if(twWaStatus(session)==="disconnected")await wa.start();
 await sql`UPDATE twco_wa_connections SET enabled=true WHERE unit_id=${unit} AND id=${id}`;
 return reply({ok:true});
 }
 if(action==="qr"){
 if(!row.enabled)return reply({error:"Inicie o pareamento."},409);
 const session=await twWaSession(row),status=twWaStatus(session),phone=twWaPhone(session);
 if(status==="connected"){if(phone)await sql`UPDATE twco_wa_connections SET phone=${phone} WHERE unit_id=${unit} AND id=${id}`;return reply({connected:true,phone:phone||row.phone||null})}
 if(["STOPPED","LOGGED_OUT"].includes(String(session?.status).toUpperCase()))return reply({connected:false,stopped:true,image:null});
 const qr=await wa.qr(),image=qr?.base64;
 return reply({connected:false,image:typeof image==="string"&&image.length<2000000&&/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(image)?image:null});
 }
 try{await wa.logout()}catch(e){if(e.status!==404)throw e}
 await sql`UPDATE twco_wa_connections SET enabled=false WHERE unit_id=${unit} AND id=${id}`;
 return reply({ok:true});
 }catch(e){return reply({error:action==="qr"?"QR ainda indisponível.":"O gateway não confirmou a operação. Tente novamente."},503)}
}


const twWaJid=j=>typeof j==="string"&&/^\d{5,22}@(s\.whatsapp\.net|lid)$/.test(j);
const twWaHookSecret=s=>createHmac("sha256",sessionSecret).update("twco-wa:"+s).digest("hex");
const twWaHookURL="https://guindasilva-testes-production.up.railway.app/twco/api/whatsapp-webhook";
async function twWaConnected(unit){
 if(!twWaConfigured()||!authConfigured())return [];
 await initializeTwWa();
 const rows=await sql`SELECT * FROM twco_wa_connections WHERE unit_id=${units[unit]} AND enabled=true`;
 const all=await Promise.all(rows.map(async row=>{try{return twWaStatus(await twWaSession(row))==="connected"?row:null}catch{return null}}));return all.filter(Boolean);
}
async function twWaReady(unit){return (await twWaConnected(unit)).length>0}
const twWaHookTasks=new Map();
async function twWaActivateHooks(unit){if(twWaHookTasks.has(unit))return twWaHookTasks.get(unit);const task=twWaEnsureHooks(unit).finally(()=>twWaHookTasks.delete(unit));twWaHookTasks.set(unit,task);return task}
async function twWaEnsureHooks(unit){
 const rows=await twWaConnected(unit);if(!rows.length)throw Error("Conecte um WhatsApp nesta unidade antes de ativar.");
 for(const row of rows){const wa=twWaGateway(row.session_id);try{const hooks=await wa.hooks();if(!Array.isArray(hooks))throw Error("Webhook inválido");if(!hooks.some(h=>h.name==="TW System triagem"&&h.url===twWaHookURL&&h.isActive===true&&h.events?.includes("message.received")))await wa.addHook({name:"TW System triagem",url:twWaHookURL,secret:twWaHookSecret(row.session_id),events:["message.received"]});const verified=await wa.hooks();if(!Array.isArray(verified)||!verified.some(h=>h.name==="TW System triagem"&&h.url===twWaHookURL&&h.isActive===true&&h.events?.includes("message.received")))throw Error("Webhook não confirmado")}catch(e){console.warn("TWCO webhook setup failed",e.status||e.name);throw Error("O gateway não confirmou a recepção de mensagens. Tente ativar novamente.")}}
}
async function twWaHealth(unit){
 const rows=await twWaConnected(unit),out=[];
 for(const row of rows){try{const hooks=await twWaGateway(row.session_id).hooks();out.push({connected:true,webhook:Array.isArray(hooks)&&hooks.some(h=>h.name==="TW System triagem"&&h.url===twWaHookURL&&h.isActive===true&&h.events?.includes("message.received"))})}catch{out.push({connected:true,webhook:false})}}
 await initializeTwWaQueue();const events=await sql`SELECT status,count(*)::int AS total FROM twco_wa_events WHERE unit_id=${units[unit]} GROUP BY status`;
 const [active]=await sql`SELECT name FROM twco_workflows WHERE unit_id=${units[unit]} AND active=true LIMIT 1`;
 return {active:active?.name||null,connections:out,events:Object.fromEntries(events.map(x=>[x.status,Number(x.total)]))};
}
let twWaQueueInit;
async function initializeTwWaQueue(){await initializeTwWa();await initializeTriage();if(!twWaQueueInit)twWaQueueInit=(async()=>{
 await sql`CREATE TABLE IF NOT EXISTS twco_wa_events(session_id text NOT NULL,message_id text NOT NULL,unit_id integer NOT NULL CHECK(unit_id IN (1,2)),jid text NOT NULL,payload jsonb NOT NULL,status text NOT NULL DEFAULT 'queued',client_id text,result jsonb,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(session_id,message_id))`;
 await sql`CREATE INDEX IF NOT EXISTS twco_wa_events_queue ON twco_wa_events(status,created_at)`;
 })().catch(e=>{twWaQueueInit=undefined;throw e});await twWaQueueInit}
function twWaEventTime(v){if(typeof v==="number"||(typeof v==="string"&&/^\d{10,13}$/.test(v))){const n=Number(v);return n<1e12?n*1000:n}return Date.parse(v)}
function twWaParseEvent(p,now=Date.now()){
 const d=p?.data||{},jid=d.key?.remoteJid,id=d.key?.id,ts=twWaEventTime(p?.timestamp);
 if(p.event!=="message.received"||d.key?.fromMe!==false||d.isGroup||!twWaJid(jid)||typeof id!=="string"||!id||id.length>200||!Number.isFinite(ts)||Math.abs(now-ts)>300000)return null;
 if(d.messageTimestamp!==undefined&&d.messageTimestamp!==null){const st=twWaEventTime(d.messageTimestamp);if(Number.isFinite(st)&&Math.abs(now-st)>300000)return null}
 const v=d.content,m=d.message||{};let value=typeof v==="string"?v:typeof v?.text==="string"?v.text:typeof m.conversation==="string"?m.conversation:m.extendedTextMessage?.text||"";
 const response=m.interactiveResponseMessage?.nativeFlowResponseMessage?.paramsJson||v?.nativeFlowResponseMessage?.paramsJson;
 if(typeof response==="string")try{const obj=JSON.parse(response);value=obj.id||obj.selectedRowId||value}catch{}
 value=d.selectedButtonId||d.selectedRowId||d.buttonId||m.buttonsResponseMessage?.selectedButtonId||m.listResponseMessage?.singleSelectReply?.selectedRowId||(typeof v==="object"&&v?(v.id||v.selectedRowId||v.selectedButtonId):"")||value;
 const supported=["TEXT","INTERACTIVE_RESPONSE","BUTTON_RESPONSE","LIST_RESPONSE","CONVERSATION","EXTENDED_TEXT","EXTENDEDTEXTMESSAGE","INTERACTIVERESPONSEMESSAGE","BUTTONSRESPONSEMESSAGE","LISTRESPONSEMESSAGE"].includes(String(d.type).toUpperCase())||!!m.conversation||!!m.extendedTextMessage?.text||!!response||!!m.buttonsResponseMessage||!!m.listResponseMessage;
 return {jid,id,input:supported&&typeof value==="string"?value.trim().slice(0,1000):"",name:typeof d.pushName==="string"?d.pushName.trim().slice(0,200):"",phone:jid.endsWith("@s.whatsapp.net")?jid.split("@")[0]:"",unsupported:!supported||typeof value!=="string"||!value.trim()};
}
async function twWaWebhook(req){
 if(req.method!=="POST"||!authConfigured())return reply({ok:false},503);
 if(Number(req.headers.get("content-length")||0)>131072)return reply({ok:false},413);
 const raw=await req.text();if(raw.length>131072)return reply({ok:false},413);
 let p;try{p=JSON.parse(raw)}catch{return reply({ok:false},400)}
 if(!/^twco-(twco|twi)-[0-9a-f-]{36}$/.test(p?.sessionId||""))return reply({ok:false},401);
 const signature=req.headers.get("x-webhook-signature")||"";
 if(!/^sha256=[a-f0-9]{64}$/.test(signature)||!equal(signature,"sha256="+createHmac("sha256",twWaHookSecret(p.sessionId)).update(raw).digest("hex"))){console.warn("TWCO webhook signature rejected");return reply({ok:false},401)}
 const event=twWaParseEvent(p);if(!event){console.log("TWCO webhook ignored: not a fresh incoming direct message");return reply({ok:true})}
 await initializeTwWaQueue();
 const [row]=await sql`SELECT * FROM twco_wa_connections WHERE session_id=${p.sessionId} AND enabled=true`;
 if(!row)return reply({ok:true});
 await sql`INSERT INTO twco_wa_events(session_id,message_id,unit_id,jid,payload) VALUES(${p.sessionId},${event.id},${row.unit_id},${event.jid},${JSON.stringify(event)}::jsonb) ON CONFLICT DO NOTHING`;
 console.log("TWCO webhook accepted",Number(row.unit_id),event.unsupported?"non-text":"text");void twWaRunQueue();return reply({ok:true});
}
async function twWaPrepare(tx,event){
 const unit=Number(event.unit_id),unitName=unit===2?"twi":"twco",payload=triageJson(event.payload),now=new Date().toISOString();
 const [locked]=await tx`SELECT state::text AS state FROM twco_app_state WHERE id=${unit} FOR UPDATE`;
 const [conn]=await tx`SELECT * FROM twco_wa_connections WHERE unit_id=${unit} AND session_id=${event.session_id} AND enabled=true`;
 if(!conn||Date.now()-new Date(event.created_at).getTime()>300000)return null;
 const s=decodeState(locked.state),phone=triagePhone(payload.phone);
 let client=s.clients.find(c=>c.whatsappJid===event.jid&&c.whatsappSession===event.session_id)|| (phone?s.clients.find(c=>triagePhone(c.phone)===phone&&(!c.whatsappSession||c.whatsappSession===event.session_id)):null);
 if(!client){if(s.clients.length>=3000)throw Error("Limite de contatos");client={id:crypto.randomUUID(),name:payload.name||phone||"Contato WhatsApp",phone:phone||"",cpf:"",createdAt:now};s.clients.push(client)}
 client.whatsappJid=event.jid;client.whatsappSession=event.session_id;client.whatsappConnection=conn.id;
 const [active]=await tx`SELECT * FROM twco_workflows WHERE unit_id=${unit} AND active=true ORDER BY created_at LIMIT 1`;
 const [prev]=await tx`SELECT * FROM twco_triage_sessions WHERE unit_id=${unit} AND client_id=${client.id} FOR UPDATE`;
 const old=prev?triageJson(prev.state):null,def=active?triageJson(active.definition):null;
 let result,summary;
 const restart=typeof payload.input==="string"&&/^reiniciar atendimento$/i.test(payload.input.trim());
 if(!active||payload.unsupported||(old?.step==="human"&&!restart)){
 result={state:{...(old||{}),step:"human"},handoff:true,reply:payload.unsupported&&active&&old?.step!=="human"?{text:"Recebemos sua mensagem. Nossa equipe dará continuidade ao atendimento."}:null};summary=prev?triageJson(prev.summary):{intent:"Atendimento humano",service:"",problem:payload.input||"Mensagem não textual",vehicle:""};
 }else{
 const same=prev?.workflow_id===active.id&&Number(prev.workflow_revision)===Number(active.revision);
 result=await advanceTWWorkflow(def,same&&!restart?old:null,payload.input,async()=>({confirmed:false,count:0,equipment_ids:[]}),undefined,unitName);
 summary=summarizeTWWorkflow(def,result.state);
 }
 if(s.messages.length>=3000)throw Error("Limite de mensagens");
 const answer=result.state?.answers?.find(x=>x.node===old?.node)?.answer;
 s.messages.push({id:crypto.randomUUID(),clientId:client.id,client:client.name,direction:"incoming",createdAt:now,text:answer&&answer!==old?.answers?.find(x=>x.node===old?.node)?.answer?answer:payload.input||"Mensagem não textual",status:"Recebida",source:"whatsapp",triagePending:!result.handoff,triageHandoff:!!result.handoff});
 await tx`UPDATE twco_app_state SET state=${JSON.stringify(s)}::jsonb,revision=revision+1,updated_at=now() WHERE id=${unit}`;
 const workflow=active||prev&&{id:prev.workflow_id,revision:prev.workflow_revision};
 if(workflow)await tx`INSERT INTO twco_triage_sessions(unit_id,client_id,workflow_id,workflow_revision,state,summary) VALUES(${unit},${client.id},${workflow.id},${workflow.revision},${JSON.stringify(result.state)}::jsonb,${JSON.stringify(summary)}::jsonb) ON CONFLICT(unit_id,client_id) DO UPDATE SET workflow_id=EXCLUDED.workflow_id,workflow_revision=EXCLUDED.workflow_revision,state=EXCLUDED.state,summary=EXCLUDED.summary,updated_at=now()`;
 return {clientId:client.id,reply:result.reply||null,handoff:!!result.handoff,workflowId:active?.id||null};
}
async function twWaFinish(event,result,status){
 await sql.begin(async tx=>{
 const [locked]=await tx`SELECT state::text AS state FROM twco_app_state WHERE id=${event.unit_id} FOR UPDATE`;
 const [row]=await tx`SELECT status FROM twco_wa_events WHERE session_id=${event.session_id} AND message_id=${event.message_id} FOR UPDATE`;
 if(row?.status!=="processing")return;
 const s=decodeState(locked.state),client=s.clients.find(c=>c.id===result.clientId),now=new Date().toISOString();
 if(client&&status==="sent"&&result.reply&&s.messages.length<3000)s.messages.push({id:crypto.randomUUID(),clientId:client.id,client:client.name,direction:"outgoing",createdAt:now,text:result.reply.text+(result.reply.options?.length?"\n\n"+result.reply.options.map(o=>o.label).join("\n"):""),status:"sent",source:"automation"});
 if(client&&status==="unknown"){
 const incoming=[...s.messages].reverse().find(m=>m.clientId===client.id&&m.direction==="incoming");if(incoming){incoming.triagePending=false;incoming.triageHandoff=true}
 await tx`UPDATE twco_triage_sessions SET state=jsonb_set(state,'{step}','"human"'::jsonb),summary=jsonb_set(summary,'{stage}','"handoff"'::jsonb),updated_at=now() WHERE unit_id=${event.unit_id} AND client_id=${client.id}`;
 }
 await tx`UPDATE twco_app_state SET state=${JSON.stringify(s)}::jsonb,revision=revision+1,updated_at=now() WHERE id=${event.unit_id}`;
 await tx`UPDATE twco_wa_events SET status=${status},updated_at=now() WHERE session_id=${event.session_id} AND message_id=${event.message_id}`;
 });
}
let twWaRunning=false;
async function twWaRunQueue(){
 if(twWaRunning||!twWaConfigured())return;twWaRunning=true;
 try{await initializeTwWaQueue();
 const stale=await sql`SELECT * FROM twco_wa_events WHERE status='processing' AND updated_at<now()-interval '2 minutes' LIMIT 10`;
 for(const event of stale){if(event.result)await twWaFinish(event,triageJson(event.result),"unknown")}
 for(let i=0;i<8;i++){
 const job=await sql.begin(async tx=>{
 const [event]=await tx`SELECT * FROM twco_wa_events e WHERE status='queued' AND NOT EXISTS(SELECT 1 FROM twco_wa_events p WHERE p.session_id=e.session_id AND p.jid=e.jid AND p.status='processing') ORDER BY created_at,message_id LIMIT 1 FOR UPDATE SKIP LOCKED`;
 if(!event)return null;
 const result=await twWaPrepare(tx,event);
 if(!result){await tx`UPDATE twco_wa_events SET status='ignored',updated_at=now() WHERE session_id=${event.session_id} AND message_id=${event.message_id}`;return {skip:true}}
 await tx`UPDATE twco_wa_events SET status='processing',client_id=${result.clientId},result=${JSON.stringify(result)}::jsonb,updated_at=now() WHERE session_id=${event.session_id} AND message_id=${event.message_id}`;
 return {event,result};
 });if(!job)break;if(job.skip)continue;
 const {event,result}=job;let status="sent";
 try{if(result.reply){
 const [row]=await sql`SELECT c.* FROM twco_wa_connections c JOIN twco_workflows w ON w.unit_id=c.unit_id AND w.active=true WHERE c.session_id=${event.session_id} AND c.enabled=true AND w.id=${result.workflowId}`;
 if(!row||twWaStatus(await twWaSession(row))!=="connected")throw Error("Sessão indisponível");
 await twWaGateway(row.session_id).send(event.jid,result.reply);
 }}catch(e){status="unknown";console.warn("TWCO automation send not confirmed",e.status||e.name)}
 await twWaFinish(event,result,status);console.log("TWCO automation event processed",Number(event.unit_id),status,result.handoff?"human":"triage",result.reply?"reply":"no reply");
 }
 }catch(e){console.warn("TWCO WhatsApp queue unavailable",e.code||e.name)}finally{twWaRunning=false}
}
async function twWaHumanSend(req,actor){
 if(!["master","attendant"].includes(actor.role)||req.method!=="POST")return reply({error:"Acesso restrito."},403);
 const raw=await req.text();if(raw.length>7000)return reply({error:"Mensagem inválida."},400);let b;try{b=JSON.parse(raw)}catch{return reply({error:"Mensagem inválida."},400)}
 if(typeof b?.client!=="string"||typeof b?.text!=="string"||!b.text.trim()||b.text.length>4000)return reply({error:"Mensagem inválida."},400);
 await initializeTwWaQueue();const unit=stateId(actor);
 const [row]=await sql`SELECT state::text AS state FROM twco_app_state WHERE id=${unit}`;const s=decodeState(row.state),client=s.clients.find(c=>c.id===b.client);
 if(!client||!twWaJid(client.whatsappJid))return reply({error:"Contato sem conversa WhatsApp vinculada."},409);
 const [inbound]=await sql`SELECT jid,session_id FROM twco_wa_events WHERE unit_id=${unit} AND client_id=${client.id} AND jid=${client.whatsappJid} AND session_id=${client.whatsappSession} LIMIT 1`;
 if(!inbound)return reply({error:"Contato sem mensagem recebida neste WhatsApp."},409);
 const [conn]=await sql`SELECT * FROM twco_wa_connections WHERE unit_id=${unit} AND session_id=${client.whatsappSession} AND enabled=true`;
 if(!conn)return reply({error:"WhatsApp desconectado."},409);
 try{if(twWaStatus(await twWaSession(conn))!=="connected")return reply({error:"WhatsApp desconectado."},409);
 await sql`UPDATE twco_triage_sessions SET state=jsonb_set(state,'{step}','"human"'::jsonb) WHERE unit_id=${unit} AND client_id=${client.id}`;
 await twWaGateway(conn.session_id).send(client.whatsappJid,{text:b.text.trim()});
 await sql.begin(async tx=>{const [locked]=await tx`SELECT state::text AS state FROM twco_app_state WHERE id=${unit} FOR UPDATE`;const next=decodeState(locked.state);if(next.messages.length>=3000)throw Error("Limite de mensagens");next.messages.push({id:crypto.randomUUID(),clientId:client.id,client:client.name,direction:"outgoing",createdAt:new Date().toISOString(),text:b.text.trim(),status:"sent",source:"human"});await tx`UPDATE twco_app_state SET state=${JSON.stringify(next)}::jsonb,revision=revision+1,updated_at=now() WHERE id=${unit}`;});return reply({ok:true});
 }catch{return reply({error:"Envio não confirmado. Confira o WhatsApp antes de tentar novamente."},503)}
}
async function twWaQuoteSend(req,actor){
 if(!["master","attendant"].includes(actor.role)||req.method!=="POST")return reply({error:"Acesso restrito."},403);
 if(Number(req.headers.get("content-length")||0)>2800000)return reply({error:"PDF muito grande."},413);
 const raw=await req.text();if(raw.length>2800000)return reply({error:"PDF muito grande."},413);let b;try{b=JSON.parse(raw)}catch{return reply({error:"Solicitação inválida."},400)}
 if(typeof b?.quoteId!=="string"||typeof b.client!=="string"||typeof b.pdf!=="string"||!/^JVBERi0[A-Za-z0-9+/]*={0,2}$/.test(b.pdf))return reply({error:"Orçamento ou PDF inválido."},400);
 const bytes=Buffer.from(b.pdf,"base64");if(bytes.length<100||bytes.length>2000000||bytes.subarray(0,5).toString()!=="%PDF-")return reply({error:"PDF inválido."},400);
 await initializeTwWaQueue();const unit=stateId(actor);
 const [row]=await sql`SELECT state::text AS state FROM twco_app_state WHERE id=${unit}`;
 const s=decodeState(row.state),q=(s.quotes||[]).find(x=>x.id===b.quoteId&&x.clientId===b.client),client=s.clients.find(c=>c.id===b.client);
 if(!q||!client||!s.vehicles.some(v=>v.id===q.vehicle&&v.client===client.id))return reply({error:"Orçamento não encontrado nesta conversa."},404);
 if(!twWaJid(client.whatsappJid))return reply({error:"Orçamento salvo. Contato sem WhatsApp vinculado."},409);
 const [inbound]=await sql`SELECT jid,session_id FROM twco_wa_events WHERE unit_id=${unit} AND client_id=${client.id} AND jid=${client.whatsappJid} AND session_id=${client.whatsappSession} LIMIT 1`;
 const [conn]=await sql`SELECT * FROM twco_wa_connections WHERE unit_id=${unit} AND session_id=${client.whatsappSession} AND enabled=true`;
 if(!inbound||!conn)return reply({error:"Orçamento salvo. WhatsApp sem conversa ativa."},409);
 try{if(twWaStatus(await twWaSession(conn))!=="connected")return reply({error:"Orçamento salvo. WhatsApp desconectado."},409)}catch{return reply({error:"Orçamento salvo. Gateway indisponível."},503)}
 await sql`CREATE TABLE IF NOT EXISTS twco_quote_dispatch(unit_id integer NOT NULL,quote_id text NOT NULL,version text NOT NULL,status text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(unit_id,quote_id,version))`;
 const version=String(q.updatedAt||q.createdAt);
 const [reservation]=await sql`INSERT INTO twco_quote_dispatch(unit_id,quote_id,version,status) VALUES(${unit},${q.id},${version},'processing') ON CONFLICT DO NOTHING RETURNING status`;
 if(!reservation){const [prior]=await sql`SELECT status FROM twco_quote_dispatch WHERE unit_id=${unit} AND quote_id=${q.id} AND version=${version}`;return prior?.status==="sent"?reply({ok:true,alreadySent:true}):reply({error:"Envio anterior não confirmado. Confira a conversa antes de reenviar."},409)}
 const caption="Olá, "+client.name.split(" ")[0]+"! Segue o orçamento do seu "+q.vehicleName+". Valor total: "+workflowMoney(q.items.reduce((n,x)=>n+x.cents,0)-quoteDiscount(q.items.reduce((n,x)=>n+x.cents,0),q.quotePricing))+".";
 try{
 await twWaGateway(conn.session_id).sendPdf(client.whatsappJid,bytes,"orcamento-"+q.number+".pdf",caption);
 await sql.begin(async tx=>{const [locked]=await tx`SELECT state::text AS state FROM twco_app_state WHERE id=${unit} FOR UPDATE`;const next=decodeState(locked.state);if(next.messages.length<3000){next.messages.push({id:crypto.randomUUID(),clientId:client.id,client:client.name,direction:"outgoing",createdAt:new Date().toISOString(),text:caption+"\nAnexo: orçamento "+q.number+".pdf",status:"sent",source:"human",quoteId:q.id});await tx`UPDATE twco_app_state SET state=${JSON.stringify(next)}::jsonb,revision=revision+1,updated_at=now() WHERE id=${unit}`;}await tx`UPDATE twco_triage_sessions SET state=jsonb_set(state,'{step}','"human"'::jsonb) WHERE unit_id=${unit} AND client_id=${client.id}`;await tx`UPDATE twco_quote_dispatch SET status='sent' WHERE unit_id=${unit} AND quote_id=${q.id} AND version=${version}`});
 return reply({ok:true});
 }catch(e){await sql`UPDATE twco_quote_dispatch SET status='unknown' WHERE unit_id=${unit} AND quote_id=${q.id} AND version=${version}`;console.warn("TWCO quote PDF send not confirmed",e.status||e.name);return reply({error:"Orçamento salvo. O envio do PDF não foi confirmado; confira a conversa antes de reenviar."},503)}
}
let twWaMaintaining=false;
async function twWaMaintainHooks(){if(twWaMaintaining)return;twWaMaintaining=true;try{await initializeTriage();const rows=await sql`SELECT DISTINCT unit_id FROM twco_workflows WHERE active=true`;for(const row of rows){const unit=Number(row.unit_id)===2?"twi":"twco";try{if(await twWaReady(unit))await twWaActivateHooks(unit)}catch(e){console.warn("TWCO webhook maintenance unavailable",unit,e.status||e.name)}}}catch(e){console.warn("TWCO hook maintenance failed",e.code||e.name)}finally{twWaMaintaining=false}}
if(twWaConfigured()&&authConfigured()){setInterval(()=>void twWaRunQueue(),3000);setInterval(()=>void twWaMaintainHooks(),60000);}

export async function twcoApi(req:Request){
 const path=new URL(req.url).pathname.slice("/twco/api/".length);
 if(path!=="whatsapp-webhook"&&!path.startsWith("triage-inbound/")&&req.method==="POST"&&req.headers.get("origin")!=="https://guindasilva-testes-production.up.railway.app")return reply({error:"Origem inválida"},403);
 try{
 if(path==="whatsapp-webhook")return await twWaWebhook(req);
 if(path.startsWith("triage-inbound/"))return await triageInbound(req,path.slice("triage-inbound/".length));
 if(path==="android-version"||path==="android-apk")return await androidRelease(req,path);
 if(path==="customer-approval")return await customerApproval(req);
 if(path==="login"&&req.method==="POST"){
  if(!authConfigured())return reply({error:"Acesso ainda não configurado"},503);
  if(Date.now()>windowEnd){windowEnd=Date.now()+60000;failures=0}
  if(failures>=10)return reply({error:"Tente novamente em um minuto"},429);
  const raw=await req.text();if(raw.length>2048)return reply({error:"Solicitação inválida"},400);
  const x=JSON.parse(raw);await initialize();let a=null;
  if(typeof x?.identifier==="string"&&x.identifier.length<=254&&typeof x.password==="string"&&x.password.length<=256){const login=x.identifier.trim().toLowerCase();if(login===accountEmail||login===accountUsername){if(verifyLogin(login,x.password))a=masterAccount()}else{const [u]=await sql`SELECT * FROM twco_team_users WHERE username=${login} OR email=${login}`;if(u&&u.active&&passwordMatches(x.password,u.password_hash))a=u}}
  if(!a){failures++;return reply({error:"Usuário, e-mail ou senha inválidos"},401)}
 if(req.headers.get("user-agent")?.includes("TWCOAndroid/")&&a.role!=="mechanic")return reply({error:"Aplicativo exclusivo para mecânicos."},403);
  failures=0;return reply({ok:true,user:publicAccount(a)},200,{"Set-Cookie":cookie(token(a))});
 }
 if(path==="logout"&&req.method==="POST")return reply({ok:true},200,{"Set-Cookie":cookie("")});
 const identity=await authenticated(req);if(!identity)return reply({error:"Acesso necessário"},401);
 const unit=resolveUnit(identity,req.headers.get("X-TWCO-Unit"));if(!unit)return reply({error:"Unidade não autorizada."},403);const actor={...identity,unit};
 const authorizedResponse=await (async()=>{
 if(path==="connections/whatsapp"||path.startsWith("connections/whatsapp/"))return await twWaRoute(req,path,actor);
 if(path==="whatsapp-send")return await twWaHumanSend(req,actor);
 if(path==="whatsapp-quote")return await twWaQuoteSend(req,actor);
 if(path==="account-password")return await changeOwnPassword(req,actor);
 if(path==="me"&&req.method==="GET")return reply({user:publicAccount(identity)});
 if(path==="master-summary"&&req.method==="GET"){if(actor.role!=="master")return reply({error:"Acesso exclusivo do Master."},403);return await masterSummary(req,actor)}
 if(path==="workflows"||path.startsWith("workflows/")){if(actor.role!=="master")return reply({error:"Acesso exclusivo do Master."},403);return await twcoWorkflowRoute(req,path,actor);}
 if(path==="triage")return await readTriage(req,actor);
 if(path==="team"){if(actor.role!=="master")return reply({error:"Apenas o Master pode gerenciar a equipe."},403);return await teamRoute(req)}
 if(path==="mechanic-jobs"||path==="mechanic-action"||path==="mechanic-history"||path==="mechanic-price"){if(actor.role!=="mechanic")return reply({error:"Acesso exclusivo do mecânico."},403);return await mechanicRoute(req,path,actor)}
 if(actor.role==="mechanic")return reply({error:"Acesso restrito à área técnica."},403);
 if(req.method==="GET"&&(path==="car-brands"||path==="car-models")){
  const brand=new URL(req.url).searchParams.get("brand")||"";
  if(path==="car-models"&&!/^\d{1,5}$/.test(brand))return reply({error:"Marca inválida"},400);
  try{return reply({items:await fipeCatalog(path==="car-brands"?"brands":"brands/"+brand+"/models")})}
  catch{return reply({error:"Catálogo externo temporariamente indisponível"},503)}
 }
 if(path==="cep"&&req.method==="GET")return await lookupCustomerCep(req);
 if(path==="model-photo"&&req.method==="GET")return await modelPhoto(new URL(req.url).searchParams.get("model")||"");
 await initialize();
 if(path==="fiscal"||path.startsWith("fiscal/"))return await fiscalRoute(req,path,actor);
 if(path==="payment")return await paymentRoute(req,actor);
 if(path==="state"&&req.method==="GET"){const [row]=await sql`SELECT revision,state::text AS state FROM twco_app_state WHERE id=${stateId(actor)}`;return reply(stateResponse(row))}
 if(path==="state"&&req.method==="POST"){
  if(Number(req.headers.get("content-length")||0)>15000000)return reply({error:"Limite de armazenamento excedido"},413);
  const raw=await req.text();if(raw.length>15000000)return reply({error:"Limite de armazenamento excedido"},413);
  const {revision,state}=JSON.parse(raw);if(!Number.isInteger(revision)||!valid(state))return reply({error:"Cadastro inválido"},400);
  return await sql.begin(async tx=>{
   const [old]=await tx`SELECT revision,state::text AS state FROM twco_app_state WHERE id=${stateId(actor)} FOR UPDATE`;
   const previous=stateResponse(old);
   for(const o of state.orders.filter(o=>o.stage<6)){const prior=previous.state.orders.find(x=>x.id===o.id);if(!prior&&o.intake?.categories.includes("Outros")&&!o.intake.other?.trim())return reply({error:"Especifique o motivo em Outros."},400);if((!prior||prior.vehicle!==o.vehicle)&&state.orders.some(x=>x.id!==o.id&&x.vehicle===o.vehicle&&x.stage<6))return reply({error:"Veículo já possui atendimento aberto."},409)}
   if(actor.role!=="master"&&!isDeepStrictEqual(state.quoteSettings,previous.state.quoteSettings))return reply({error:"Configurações exclusivas do Master."},403);
   if(previous.revision!==revision)return reply({error:"Os dados foram alterados em outra sessão. Atualize e tente novamente."},409);
   for(const a of previous.state.appointments||[]){const n=(state.appointments||[]).find(x=>x.id===a.id);if(!n||a.vehicle!==n.vehicle||((a.status==="arrived"||a.status==="cancelled")&&!isDeepStrictEqual(a,n)))return reply({error:"Agendamento finalizado ou cancelado não pode ser alterado."},409)}

   for(const o of state.orders){if(!previous.state.orders.some(x=>x.id===o.id)&&(o.stage===6||o.paymentPlan!==undefined||(o.paid||0)!==0))return reply({error:"Registre pagamentos pela confirmação de retirada."},409)}
   for(const o of previous.state.orders){const n=state.orders.find(x=>x.id===o.id);if(n&&(!isDeepStrictEqual(o.paymentPlan,n.paymentPlan)||(o.paid||0)!==(n.paid||0)||o.paidAt!==n.paidAt||o.method!==n.method||(o.stage===5&&n.stage===6)))return reply({error:"Registre pagamentos pela confirmação de retirada."},409);if(n&&o.paymentPlan&&!isDeepStrictEqual(o.items,n.items))return reply({error:"Orçamento com pagamento iniciado não pode ser alterado."},409);if(!n||n.stage<o.stage||n.stage>o.stage+1||(o.stage===6&&!isDeepStrictEqual(n,o)))return reply({error:"Alteração de ordem finalizada ou etapa inválida"},409);if(o.stage>=2&&o.approvalToken&&!isDeepStrictEqual(o.items,n.items))return reply({error:"Orçamento emitido não pode ser alterado."},409);if(o.stage===2&&n.stage===3){n.approvedAt=new Date().toISOString();n.approvalSource="Aprovação registrada pelo atendente";delete n.mechanicId;delete n.mechanicName}}
   const [row]=await tx`UPDATE twco_app_state SET state=${JSON.stringify(state)}::jsonb,revision=revision+1,updated_at=now() WHERE id=${stateId(actor)} RETURNING revision,state::text AS state`;return reply(stateResponse(row));
  });
 }
 return reply({error:"Rota inválida"},404);
 })();
 if(authorizedResponse.ok&&!authorizedResponse.headers.has("Set-Cookie")&&actor.sessionExp-Date.now()<SESSION_MS-RENEW_AFTER_MS){const headers=new Headers(authorizedResponse.headers);headers.set("Set-Cookie",cookie(token(actor)));return new Response(authorizedResponse.body,{status:authorizedResponse.status,headers})}
 return authorizedResponse;
 }catch(err){console.error("TWCO API failure",err?.code||err?.name);return reply({error:"Não foi possível concluir a operação no servidor."},503)}
}
