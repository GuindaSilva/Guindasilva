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
 if(!init)init=(async()=>{await sql`CREATE TABLE IF NOT EXISTS twco_app_state (id integer PRIMARY KEY CHECK(id=1),revision integer NOT NULL DEFAULT 0,state jsonb NOT NULL,updated_at timestamptz NOT NULL DEFAULT now())`;await sql`INSERT INTO twco_app_state(id,state) VALUES(1,${JSON.stringify(initial)}::jsonb) ON CONFLICT DO NOTHING`;await sql`CREATE TABLE IF NOT EXISTS twco_team_users (id text PRIMARY KEY,name text NOT NULL,username text UNIQUE NOT NULL,email text UNIQUE NOT NULL,password_hash text NOT NULL,role text NOT NULL CHECK(role IN ('attendant','mechanic')),active boolean NOT NULL DEFAULT true,version integer NOT NULL DEFAULT 1,created_at timestamptz NOT NULL DEFAULT now())`})().catch(e=>{init=undefined;throw e});
 await init;
}
const sha=x=>createHash("sha256").update(x).digest();
const sig=x=>createHmac("sha256",sessionSecret).update("twco-session-v2:"+x).digest("hex");
const equal=(a,b)=>timingSafeEqual(sha(a),sha(b));
const SESSION_SECONDS=30*24*60*60,SESSION_MS=SESSION_SECONDS*1000,RENEW_AFTER_MS=24*60*60*1000;
const cookie=x=>"twco_session="+x+"; Path=/twco; HttpOnly; Secure; SameSite=Strict; Max-Age="+(x?String(SESSION_SECONDS):"0");
function passwordMatches(password,hash){if(typeof password!=="string"||password.length>256||!/^([a-f0-9]{32}):([a-f0-9]{64})$/.test(hash))return false;const [salt,digest]=hash.split(":");return timingSafeEqual(scryptSync(password,Buffer.from(salt,"hex"),32,{N:16384,r:8,p:1}),Buffer.from(digest,"hex"))}
function makePassword(password){const salt=randomBytes(16);return salt.toString("hex")+":"+scryptSync(password,salt,32,{N:16384,r:8,p:1}).toString("hex")}
const masterAccount=()=>({id:"master",name:"Master",username:Bun.env.TWCO_ADMIN_USERNAME,email:Bun.env.TWCO_ADMIN_EMAIL,role:"master",active:true,version:1});
function publicAccount(a){return {id:a.id,name:a.name,username:a.username,email:a.email,role:a.role,active:a.active,version:Number(a.version)}}
function token(a){const payload=Buffer.from(JSON.stringify({id:a.id,version:Number(a.version),exp:Date.now()+SESSION_MS,nonce:randomBytes(16).toString("hex")})).toString("base64url");return payload+"."+sig("team:"+payload)}
async function authenticated(req){if(!authConfigured())return null;const t=req.headers.get("cookie")?.match(/(?:^|; *)twco_session=([^;]+)/)?.[1]||"",[payload,signature,extra]=t.split(".");if(!payload||!signature||extra||!equal(sig("team:"+payload),signature))return null;let x;try{x=JSON.parse(Buffer.from(payload,"base64url").toString("utf8"))}catch{return null}if(!x||typeof x.id!=="string"||!Number.isInteger(x.version)||!Number.isFinite(x.exp)||x.exp<=Date.now())return null;if(x.id==="master")return x.version===1?{...masterAccount(),sessionExp:x.exp}:null;await initialize();const [a]=await sql`SELECT id,name,username,email,role,active,version FROM twco_team_users WHERE id=${x.id}`;return a&&a.active&&Number(a.version)===x.version?{...a,sessionExp:x.exp}:null}
let failures=0,windowEnd=0;
const plain=x=>x&&typeof x==="object"&&!Array.isArray(x);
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

async function teamRoute(req){
 await initialize();
 if(req.method==="GET"){const rows=await sql`SELECT id,name,username,email,role,active,version FROM twco_team_users ORDER BY name`;return reply({users:[masterAccount(),...rows].map(publicAccount)})}
 if(req.method!=="POST")return reply({error:"Método inválido"},405);
 const raw=await req.text();if(raw.length>8192)return reply({error:"Dados inválidos"},400);
 const x=JSON.parse(raw),name=String(x.name||"").trim(),username=String(x.username||"").trim().toLowerCase(),email=String(x.email||"").trim().toLowerCase(),role=x.role;
 if(!name||name.length>200||!/^[a-z0-9._-]{3,60}$/.test(username)||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254||!["attendant","mechanic"].includes(role)||typeof x.active!=="boolean"||username===accountUsername||email===accountEmail)return reply({error:"Confira nome, usuário, e-mail e perfil."},400);
 const password=x.password||"";if(typeof password!=="string"||password.length>128||(!x.id||password)&&password.length<10)return reply({error:"A senha deve ter entre 10 e 128 caracteres."},400);
 try{
 if(x.id){if(typeof x.id!=="string"||x.id==="master")return reply({error:"Conta Master protegida."},403);
 const hash=password?makePassword(password):null;const [u]=await sql`UPDATE twco_team_users SET name=${name},username=${username},email=${email},role=${role},active=${x.active},password_hash=COALESCE(${hash}::text,password_hash),version=version+1 WHERE id=${x.id} RETURNING id,name,username,email,role,active,version`;if(!u)return reply({error:"Usuário não encontrado."},404);return reply({user:publicAccount(u)})
 }
 const id=randomBytes(16).toString("hex"),hash=makePassword(password);const [u]=await sql`INSERT INTO twco_team_users(id,name,username,email,password_hash,role,active) VALUES(${id},${name},${username},${email},${hash},${role},${x.active}) RETURNING id,name,username,email,role,active,version`;return reply({user:publicAccount(u)},201)
 }catch(err){if(err?.code==="23505")return reply({error:"Usuário ou e-mail já cadastrado."},409);throw err}
}
function mechanicVisible(o,actor){return o.stage<5&&(!o.mechanicId||o.mechanicId===actor.id)}
function mechanicJobs(state,actor){return state.orders.filter(o=>mechanicVisible(o,actor)).map(o=>{const v=state.vehicles.find(v=>v.id===o.vehicle);return {id:o.id,number:o.number,stage:o.stage,model:v?.model||"Veículo",plate:v?.plate||"",km:v?.km??null,complaint:o.complaint||"",intake:o.intake||null,createdAt:o.createdAt||"",assigned:o.mechanicId===actor.id,findings:(o.findings||[]).map(f=>({component:f.component,description:f.description,photo:f.photo||"",author:f.author||"",at:f.at||""}))}})}
function mechanicChange(o,action,actor,x,now){
 if(!mechanicVisible(o,actor)||o.stage!==x.stage)return "Atendimento alterado ou indisponível. Atualize a fila.";
 if(action==="claim"&&[1,3,4].includes(o.stage)&&!o.mechanicId){o.mechanicId=actor.id;o.mechanicName=actor.name}
 else if(action==="start"&&o.stage===0){o.mechanicId=actor.id;o.mechanicName=actor.name;o.stage=1}
 else if(action==="repair"&&o.stage===3){o.mechanicId=actor.id;o.mechanicName=actor.name;o.stage=4}
 else if(action==="finish"&&o.stage===4&&o.mechanicId===actor.id){o.stage=5;o.repairCompletedAt=now}
 else if(action==="finding"&&[1,4].includes(o.stage)&&o.mechanicId===actor.id){const component=String(x.component||"").trim(),description=String(x.description||"").trim(),photo=x.photo||"";if(!component||component.length>200||!description||description.length>5000||typeof photo!=="string"||photo.length>1000000||photo&&!/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(photo))return "Confira o diagnóstico e a foto.";if(o.findings.length>=100)return "Limite de registros atingido.";o.findings.push({component,description,photo,author:actor.name,authorId:actor.id,at:now})}
 else return "Ação indisponível nesta etapa.";
 const label={claim:"Mecânico assumiu atendimento",start:"Em check-up",repair:"Em manutenção",finish:"Pronto para retirada",finding:"Diagnóstico / serviço registrado"}[action];o.events.push({text:label+" · "+actor.name,at:now,actorId:actor.id});return null
}
async function mechanicRoute(req,path,actor){await initialize();
 if(path==="mechanic-jobs"&&req.method==="GET"){const [row]=await sql`SELECT revision,state::text AS state FROM twco_app_state WHERE id=1`;return reply({jobs:mechanicJobs(stateResponse(row).state,actor)})}
 if(path!=="mechanic-action"||req.method!=="POST")return reply({error:"Método inválido"},405);
 const raw=await req.text();if(raw.length>1100000)return reply({error:"Foto muito grande."},413);const x=JSON.parse(raw);
 return await sql.begin(async tx=>{const [row]=await tx`SELECT revision,state::text AS state FROM twco_app_state WHERE id=1 FOR UPDATE`;const {state}=stateResponse(row),o=state.orders.find(o=>o.id===x.id);if(!o)return reply({error:"Atendimento não encontrado."},404);const error=mechanicChange(o,x.action,actor,x,new Date().toISOString());if(error)return reply({error},409);
 if(x.action==="finish"){const v=state.vehicles.find(v=>v.id===o.vehicle),c=state.clients.find(c=>c.id===v?.client);state.messages.push({clientId:c?.id,client:c?.name,vehicle:v?.model,text:"Seu "+v?.model+" está pronto para retirada na TW & Co.",status:"Pendente — WhatsApp não conectado"})}
 if(!valid(state))return reply({error:"Dados inválidos."},400);const json=JSON.stringify(state);if(json.length>15000000)return reply({error:"Limite de armazenamento excedido."},413);await tx`UPDATE twco_app_state SET state=${json}::jsonb,revision=revision+1,updated_at=now() WHERE id=1`;return reply({ok:true,jobs:mechanicJobs(state,actor)})})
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
  const x=JSON.parse(raw);await initialize();let a=null;
  if(typeof x?.identifier==="string"&&x.identifier.length<=254&&typeof x.password==="string"&&x.password.length<=256){const login=x.identifier.trim().toLowerCase();if(login===accountEmail||login===accountUsername){if(verifyLogin(login,x.password))a=masterAccount()}else{const [u]=await sql`SELECT * FROM twco_team_users WHERE username=${login} OR email=${login}`;if(u&&u.active&&passwordMatches(x.password,u.password_hash))a=u}}
  if(!a){failures++;return reply({error:"Usuário, e-mail ou senha inválidos"},401)}
  failures=0;return reply({ok:true,user:publicAccount(a)},200,{"Set-Cookie":cookie(token(a))});
 }
 if(path==="logout"&&req.method==="POST")return reply({ok:true},200,{"Set-Cookie":cookie("")});
 const actor=await authenticated(req);if(!actor)return reply({error:"Acesso necessário"},401);
 const authorizedResponse=await (async()=>{
 if(path==="me"&&req.method==="GET")return reply({user:publicAccount(actor)});
 if(path==="team"){if(actor.role!=="master")return reply({error:"Apenas o Master pode gerenciar a equipe."},403);return await teamRoute(req)}
 if(path==="mechanic-jobs"||path==="mechanic-action"){if(actor.role!=="mechanic")return reply({error:"Acesso exclusivo do mecânico."},403);return await mechanicRoute(req,path,actor)}
 if(actor.role==="mechanic")return reply({error:"Acesso restrito à área técnica."},403);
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
   for(const o of state.orders.filter(o=>o.stage<6)){const prior=previous.state.orders.find(x=>x.id===o.id);if(!prior&&o.intake?.categories.includes("Outros")&&!o.intake.other?.trim())return reply({error:"Especifique o motivo em Outros."},400);if((!prior||prior.vehicle!==o.vehicle)&&state.orders.some(x=>x.id!==o.id&&x.vehicle===o.vehicle&&x.stage<6))return reply({error:"Veículo já possui atendimento aberto."},409)}
   if(actor.role!=="master"&&!isDeepStrictEqual(state.quoteSettings,previous.state.quoteSettings))return reply({error:"Configurações exclusivas do Master."},403);
   if(previous.revision!==revision)return reply({error:"Os dados foram alterados em outra sessão. Atualize e tente novamente."},409);
   for(const a of previous.state.appointments||[]){const n=(state.appointments||[]).find(x=>x.id===a.id);if(!n||a.vehicle!==n.vehicle||((a.status==="arrived"||a.status==="cancelled")&&!isDeepStrictEqual(a,n)))return reply({error:"Agendamento finalizado ou cancelado não pode ser alterado."},409)}

   for(const o of previous.state.orders){const n=state.orders.find(x=>x.id===o.id);if(!n||n.stage<o.stage||n.stage>o.stage+1||(o.stage===6&&!isDeepStrictEqual(n,o)))return reply({error:"Alteração de ordem finalizada ou etapa inválida"},409)}
   const [row]=await tx`UPDATE twco_app_state SET state=${JSON.stringify(state)}::jsonb,revision=revision+1,updated_at=now() WHERE id=1 RETURNING revision,state::text AS state`;return reply(stateResponse(row));
  });
 }
 return reply({error:"Rota inválida"},404);
 })();
 if(authorizedResponse.ok&&actor.sessionExp-Date.now()<SESSION_MS-RENEW_AFTER_MS){const headers=new Headers(authorizedResponse.headers);headers.set("Set-Cookie",cookie(token(actor)));return new Response(authorizedResponse.body,{status:authorizedResponse.status,headers})}
 return authorizedResponse;
 }catch(err){console.error("TWCO API failure",err?.code||err?.name);return reply({error:"Não foi possível concluir a operação no servidor."},503)}
}
