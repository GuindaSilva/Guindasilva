import { SQL } from "bun";
import {isDeepStrictEqual} from "node:util";
import {createHmac,timingSafeEqual,randomBytes,createHash} from "node:crypto";
const password=Bun.env.TWCO_ACCESS_PASSWORD||"";
const sql=new SQL(Bun.env.TWCO_DATABASE_URL||"postgres://invalid:invalid@localhost:5432/invalid",{max:3,connectionTimeout:5});
const initial={clients:[],vehicles:[],orders:[],catalog:[],messages:[],appointments:[]};
const reply=(x,status=200,headers={})=>Response.json(x,{status,headers:{"Cache-Control":"no-store",...headers}});
let init;
async function initialize(){
 if(!Bun.env.TWCO_DATABASE_URL||password.length<12)throw Error("Configuração indisponível");
 if(!init)init=(async()=>{await sql`CREATE TABLE IF NOT EXISTS twco_app_state (id integer PRIMARY KEY CHECK(id=1),revision integer NOT NULL DEFAULT 0,state jsonb NOT NULL,updated_at timestamptz NOT NULL DEFAULT now())`;await sql`INSERT INTO twco_app_state(id,state) VALUES(1,${JSON.stringify(initial)}::jsonb) ON CONFLICT DO NOTHING`})().catch(e=>{init=undefined;throw e});
 await init;
}
const sha=x=>createHash("sha256").update(x).digest();
const sig=x=>createHmac("sha256",password).update("twco-session-v1:"+x).digest("hex");
const equal=(a,b)=>timingSafeEqual(sha(a),sha(b));
const cookie=x=>"twco_session="+x+"; Path=/twco; HttpOnly; Secure; SameSite=Strict; Max-Age="+(x?"28800":"0");
function authenticated(req){const t=req.headers.get("cookie")?.match(/(?:^|; *)twco_session=([^;]+)/)?.[1]||"";const [exp,nonce,signature]=t.split(".");return !!(signature&&nonce&&Number(exp)>Date.now()&&equal(sig(exp+"."+nonce),signature))}
let failures=0,windowEnd=0;
const plain=x=>x&&typeof x==="object"&&!Array.isArray(x);
function valid(state){
 if(!plain(state)||!["clients","vehicles","orders","catalog","messages"].every(k=>Array.isArray(state[k])&&state[k].length<=3000))return false;
 if(!state.clients.every(c=>plain(c)&&typeof c.id==="string"&&typeof c.name==="string"&&c.name.trim()&&c.name.length<=200))return false;
 if(!state.vehicles.every(v=>plain(v)&&typeof v.id==="string"&&state.clients.some(c=>c.id===v.client)&&typeof v.model==="string"&&/^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/.test(v.plate)))return false;
 if(!state.orders.every(o=>plain(o)&&typeof o.id==="string"&&state.vehicles.some(v=>v.id===o.vehicle)&&Number.isInteger(o.stage)&&o.stage>=0&&o.stage<=6&&Array.isArray(o.items)&&Array.isArray(o.findings)&&Array.isArray(o.events)&&o.items.every(x=>plain(x)&&typeof x.description==="string"&&Number.isSafeInteger(x.cents)&&x.cents>=0&&x.cents<=1e10)&&o.findings.every(f=>plain(f)&&typeof f.description==="string"&&(!f.photo||typeof f.photo==="string"&&f.photo.length<=1400000&&/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(f.photo)))&&(o.stage!==6||o.paid===o.items.reduce((n,x)=>n+x.cents,0))))return false;
 for(const k of ["clients","vehicles","orders"])if(new Set(state[k].map(x=>x.id)).size!==state[k].length)return false;
 if(new Set(state.vehicles.map(x=>x.plate)).size!==state.vehicles.length)return false;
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
export async function twcoApi(req:Request){
 const path=new URL(req.url).pathname.slice("/twco/api/".length);
 if(req.method==="POST"&&req.headers.get("origin")!=="https://guindasilva-testes-production.up.railway.app")return reply({error:"Origem inválida"},403);
 try{
 if(path==="login"&&req.method==="POST"){
  if(!password||password.length<12)return reply({error:"Acesso ainda não configurado"},503);
  if(Date.now()>windowEnd){windowEnd=Date.now()+60000;failures=0}
  if(failures>=10)return reply({error:"Tente novamente em um minuto"},429);
  const raw=await req.text();if(raw.length>2048)return reply({error:"Solicitação inválida"},400);
  const x=JSON.parse(raw);if(typeof x.password!=="string"||!equal(x.password,password)){failures++;return reply({error:"Senha inválida"},401)}
  await initialize();failures=0;const t=(Date.now()+28800000)+"."+randomBytes(16).toString("hex");return reply({ok:true},200,{"Set-Cookie":cookie(t+"."+sig(t))});
 }
 if(path==="logout"&&req.method==="POST")return reply({ok:true},200,{"Set-Cookie":cookie("")});
 if(!authenticated(req))return reply({error:"Acesso necessário"},401);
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
