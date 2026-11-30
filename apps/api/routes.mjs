import {timingSafeEqual,createHash,randomBytes} from 'node:crypto';
import {pool} from './db.mjs';
import {interval} from './domain/fleet.mjs';
const sessions=new Map(),attempts=new Map();
const digest=s=>createHash('sha256').update(s).digest();
function send(res,status,body){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(body));}
function err(status,message){return Object.assign(new Error(message),{status});}
async function body(req){if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))throw err(415,'Envie JSON');let s='';for await(const c of req){s+=c;if(Buffer.byteLength(s)>100000)throw err(413,'Corpo muito grande');}try{return JSON.parse(s);}catch{throw err(400,'JSON inválido');}}
const str=(v,max=200)=>typeof v==='string'?v.trim().slice(0,max):'';
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const cookie=req=>String(req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith('gs_session='))?.slice(11);
function auth(req){const key=cookie(req);const until=sessions.get(key);if(!until||until<Date.now()){sessions.delete(key);throw err(401,'Faça login');}return key;}
async function audit(client,action,id){await client.query('INSERT INTO audit_events(action,entity_id) VALUES($1,$2)',[action,id]);}
async function tx(fn){const c=await pool.connect();try{await c.query('BEGIN');const result=await fn(c);await c.query('COMMIT');return result;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}}
export async function api(req,res,url,ready){
 const p=url.pathname,m=req.method;
 try{
  if(p==='/api/login'&&m==='POST'){
   if(!ready||!process.env.ADMIN_PASSWORD||process.env.ADMIN_PASSWORD.length<16)throw err(503,'Acesso operacional ainda não configurado');
   const now=Date.now();for(const [k,v] of attempts)if(v.until<now)attempts.delete(k);
   const key='global';const a=attempts.get(key)||{n:0,until:now+60000};if(a.n>=10)throw err(429,'Tente novamente em um minuto');a.n++;attempts.set(key,a);
   const b=await body(req);
   if(!timingSafeEqual(digest(String(b.password||'')),digest(process.env.ADMIN_PASSWORD)))throw err(401,'Credencial inválida');
   attempts.delete(key);for(const [k,v] of sessions)if(v<now)sessions.delete(k);
   const token=randomBytes(32).toString('hex');sessions.set(token,now+8*3600000);
   res.setHeader('Set-Cookie','gs_session='+token+'; Path=/api; HttpOnly; Secure; SameSite=Strict; Max-Age=28800');return send(res,200,{ok:true});
  }
  if(!ready)throw err(503,'Banco indisponível');
  const key=auth(req);
  if(p==='/api/logout'&&m==='POST'){sessions.delete(key);res.setHeader('Set-Cookie','gs_session=; Path=/api; HttpOnly; Secure; SameSite=Strict; Max-Age=0');return send(res,200,{ok:true});}
  if(p==='/api/fleet'&&m==='GET'){const q=await pool.query('SELECT * FROM fleet_equipment ORDER BY created_at DESC LIMIT 500');return send(res,200,q.rows);}
  if(p==='/api/fleet'&&m==='POST'){
   const b=await body(req),name=str(b.name),category=str(b.category,80);
   if(!name||!category)throw err(400,'Nome e categoria obrigatórios');
   const cap=b.capacity_t==null||b.capacity_t===''?null:Number(b.capacity_t);if(cap!==null&&(!Number.isFinite(cap)||cap<=0))throw err(400,'Capacidade inválida');
   const row=await tx(async c=>{const q=await c.query('INSERT INTO fleet_equipment(name,category,brand,model,plate,description,capacity_t,ai_visible) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',[name,category,str(b.brand)||null,str(b.model)||null,str(b.plate,20).toUpperCase()||null,str(b.description,4000)||null,cap,b.ai_visible===true]);await audit(c,'fleet.create',q.rows[0].id);return q.rows[0];});return send(res,201,row);
  }
  if(p==='/api/fleet/availability'&&m==='GET'){
   const start=url.searchParams.get('start'),end=url.searchParams.get('end'),category=url.searchParams.get('category')||null;
   try{interval(start,end);}catch(e){throw err(400,e.message);}
   const q=await pool.query("SELECT id,name,category,brand,model,description,capacity_t FROM fleet_equipment e WHERE active AND ai_visible AND ($3::text IS NULL OR category=$3) AND NOT EXISTS (SELECT 1 FROM fleet_blocks b WHERE b.equipment_id=e.id AND b.active AND b.period && tstzrange($1::timestamptz,$2::timestamptz,'[)')) ORDER BY name LIMIT 100",[start,end,category]);return send(res,200,q.rows);
  }
  if(p==='/api/fleet/blocks'&&m==='GET'){const q=await pool.query('SELECT id,equipment_id,lower(period) AS start,upper(period) AS end,kind,active,notes FROM fleet_blocks ORDER BY lower(period) DESC LIMIT 500');return send(res,200,q.rows);}
  if(p==='/api/fleet/blocks'&&m==='POST'){
   const b=await body(req);try{interval(b.start,b.end);}catch(e){throw err(400,e.message);}
   if(!uuid(b.equipment_id)||!['reservation','operation','maintenance'].includes(b.kind))throw err(400,'Equipamento ou tipo inválido');
   const row=await tx(async c=>{const q=await c.query("INSERT INTO fleet_blocks(equipment_id,period,kind,notes) VALUES($1,tstzrange($2,$3,'[)'),$4,$5) RETURNING id",[b.equipment_id,b.start,b.end,b.kind,str(b.notes,2000)]);await audit(c,'fleet.block',q.rows[0].id);return q.rows[0];});return send(res,201,row);
  }
  if(p==='/api/customers'&&m==='GET'){const q=await pool.query('SELECT * FROM customers ORDER BY created_at DESC LIMIT 500');return send(res,200,q.rows);}
  if(p==='/api/customers'&&m==='POST'){const b=await body(req),name=str(b.name);if(!name)throw err(400,'Nome obrigatório');const row=await tx(async c=>{const q=await c.query('INSERT INTO customers(name,document,email,phone,address,notes) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',[name,str(b.document),str(b.email),str(b.phone),str(b.address,500),str(b.notes,2000)]);await audit(c,'customer.create',q.rows[0].id);return q.rows[0];});return send(res,201,row);}
  if(p==='/api/quotes'&&m==='GET'){const q=await pool.query('SELECT q.*,c.name AS customer_name FROM quotes q JOIN customers c ON c.id=q.customer_id ORDER BY q.created_at DESC LIMIT 500');return send(res,200,q.rows);}
  if(p==='/api/quotes'&&m==='POST'){const b=await body(req);if(!uuid(b.customer_id)||!Array.isArray(b.items)||!b.items.length||b.items.length>100)throw err(400,'Cliente e itens obrigatórios');const items=b.items.map(i=>{const description=str(i.description,500),quantity=Number(i.quantity),unit_cents=Number(i.unit_cents);if(!description||!Number.isSafeInteger(quantity)||quantity<1||quantity>10000||!Number.isSafeInteger(unit_cents)||unit_cents<0||unit_cents>1000000000)throw err(400,'Item inválido');return{description,quantity,unit_cents};});const total=items.reduce((s,i)=>s+i.quantity*i.unit_cents,0);const row=await tx(async c=>{const q=await c.query('INSERT INTO quotes(customer_id,items,total_cents) VALUES($1,$2,$3) RETURNING *',[b.customer_id,JSON.stringify(items),total]);await audit(c,'quote.create',q.rows[0].id);return q.rows[0];});return send(res,201,row);}
  return send(res,404,{error:'Rota não encontrada'});
 }catch(e){if(e.code==='23P01')return send(res,409,{error:'Equipamento já reservado ou bloqueado neste período'});if(e.code==='23505')return send(res,409,{error:'Registro duplicado'});if(e.code==='23503')return send(res,400,{error:'Registro relacionado não encontrado'});if(!e.status)console.error('API error',e.code||'internal');return send(res,e.status||500,{error:e.status?e.message:'Erro interno'});}
}
