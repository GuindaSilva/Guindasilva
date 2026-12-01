import {financeRoute} from './domain/finance.mjs';
import {submitCalendar} from './domain/rental-calendar.mjs';
import {rentalRoute,receiveRentalWebhook} from './domain/rental-route.mjs';
import {fleetRatesRoute} from './domain/fleet-rates.mjs';
import {salesQuoteRoute} from './domain/sales-quotes-route.mjs';
import {passwordHash,passwordMatches,validEmail} from './domain/accounts.mjs';
import {connectionRoute,selectUserWa,userInbox} from './integrations/user-connections.mjs';
import {randomUUID} from 'node:crypto';
import {wakgFromEnv} from './integrations/wakg.mjs';
import {operationalSmtp,configureEmail} from './integrations/config.mjs';
import {quotePdf} from './domain/quote-pdf.mjs';
import {planDispatch} from './domain/quote-dispatch.mjs';
import {timingSafeEqual,createHash,randomBytes} from 'node:crypto';
import {pool} from './db.mjs';
import {interval} from './domain/fleet.mjs';
const attempts=new Map();
const digest=s=>createHash('sha256').update(s).digest();
function send(res,status,body){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(body));}
function err(status,message){return Object.assign(new Error(message),{status});}
async function body(req,max=100000){if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))throw err(415,'Envie JSON');let s='';for await(const c of req){s+=c;if(Buffer.byteLength(s)>max)throw err(413,'Corpo muito grande');}try{return JSON.parse(s);}catch{throw err(400,'JSON inválido');}}
const str=(v,max=200)=>typeof v==='string'?v.trim().slice(0,max):'';
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const cookie=req=>String(req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith('gs_session='))?.slice(11);
async function auth(req){const token=cookie(req);if(!token||!(/^[a-f0-9]{64}$/).test(token))throw err(401,'Faça login');const key=digest(token).toString('hex');const q=await pool.query('SELECT owner_id,name,email FROM gs_login_sessions WHERE token_hash=$1 AND expires_at>now()',[key]);if(!q.rowCount)throw err(401,'Faça login');const row=q.rows[0];return {key,owner:row.owner_id,name:row.name,email:row.email};}
async function audit(client,action,id){await client.query('INSERT INTO audit_events(action,entity_id) VALUES($1,$2)',[action,id]);}
async function tx(fn){const c=await pool.connect();try{await c.query('BEGIN');const result=await fn(c);await c.query('COMMIT');return result;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}}
export async function api(req,res,url,ready){
 const p=url.pathname,m=req.method;
 try{
  if(p==='/api/rental-calendar/submit'&&m==='POST'){if(!ready)throw err(503,'Serviço indisponível');return send(res,200,await submitCalendar(await body(req,4096)));}
  if(p==='/api/rental-webhook')return receiveRentalWebhook(req,res,ready);
  if(p==='/api/login'&&m==='POST'){
   if(!ready||!process.env.ADMIN_PASSWORD||process.env.ADMIN_PASSWORD.length<16)throw err(503,'Acesso operacional ainda não configurado');
   const now=Date.now();for(const [k,v] of attempts)if(v.until<now)attempts.delete(k);
   const key='global';const a=attempts.get(key)||{n:0,until:now+60000};if(a.n>=10)throw err(429,'Tente novamente em um minuto');a.n++;attempts.set(key,a);
   const b=await body(req);
   const adminEmail=String(process.env.ADMIN_EMAIL||'').toLowerCase(),email=String(b.email||adminEmail).trim().toLowerCase();let owner='admin',name='Administrador';if(email===adminEmail){if(!timingSafeEqual(digest(String(b.password||'')),digest(process.env.ADMIN_PASSWORD)))throw err(401,'Credencial inválida');}else{const q=await pool.query('SELECT id,name,password_hash FROM gs_users WHERE email=$1',[email]);const user=q.rows[0];if(!user||!await passwordMatches(b.password,user.password_hash))throw err(401,'Credencial inválida');owner=user.id;name=user.name;}
   attempts.delete(key);await pool.query('DELETE FROM gs_login_sessions WHERE expires_at<=now()');
   const token=randomBytes(32).toString('hex');await pool.query("INSERT INTO gs_login_sessions(token_hash,owner_id,name,email,expires_at) VALUES($1,$2,$3,$4,now()+interval '30 days')",[digest(token).toString('hex'),owner,name,email]);
   res.setHeader('Set-Cookie','gs_session='+token+'; Path=/api; HttpOnly; Secure; SameSite=Strict; Max-Age=2592000');return send(res,200,{ok:true});
  }
  if(!ready)throw err(503,'Banco indisponível');
  const session=await auth(req),key=session.key,owner=session.owner;
  if(p==='/api/me'&&m==='GET')return send(res,200,{ok:true,id:owner,name:session.name,email:session.email,admin:owner==='admin'});

  if(p==='/api/appointments'){
   if(m==='GET'){const q=await pool.query("SELECT id,title,kind,date::text AS date,COALESCE(to_char(time,'HH24:MI'),'') AS time,contact_name,notes,connection,jid,phone FROM gs_appointments WHERE owner_id=$1 ORDER BY date,time NULLS LAST,id",[owner]);return send(res,200,{appointments:q.rows});}
   if(m!=='POST')throw err(405,'Método não permitido');
   const b=await body(req,8192);if(b.id&&!uuid(b.id))throw err(400,'Compromisso inválido');
   if(b.action==='delete'){if(!b.id)throw err(400,'Compromisso inválido');const q=await pool.query('DELETE FROM gs_appointments WHERE id=$1 AND owner_id=$2',[b.id,owner]);if(!q.rowCount)throw err(404,'Compromisso não encontrado');return send(res,200,{ok:true});}
   const title=str(b.title,160),kind=str(b.kind,30),day=str(b.date,10),time=str(b.time,5);
   if(!title||!['Reunião','Ligação','Retorno','Visita','Outro'].includes(kind)||!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day))||new Date(day).toISOString().slice(0,10)!==day||(time&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)))throw err(400,'Preencha título, tipo, data e horário válidos');
   const values=[owner,title,kind,day,time||null,str(b.contact_name,160),str(b.notes,2000),str(b.connection,100),str(b.jid,200),str(b.phone,30)];
   if(b.id){const q=await pool.query('UPDATE gs_appointments SET title=$2,kind=$3,date=$4,time=$5,contact_name=$6,notes=$7,connection=$8,jid=$9,phone=$10 WHERE owner_id=$1 AND id=$11 RETURNING id',[...values,b.id]);if(!q.rowCount)throw err(404,'Compromisso não encontrado');return send(res,200,{id:q.rows[0].id});}
   const q=await pool.query('INSERT INTO gs_appointments(owner_id,title,kind,date,time,contact_name,notes,connection,jid,phone) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id',values);return send(res,201,{id:q.rows[0].id});
  }
  if(p.startsWith('/api/rental-flow/')||p==='/api/workflows'||p.startsWith('/api/workflows/')){const result=await rentalRoute({p,m,owner,readBody:()=>body(req),query:url.searchParams});if(!result)throw err(404,'Rota não encontrada');return send(res,200,result);}
  if(p==='/api/fleet-rates')return send(res,200,await fleetRatesRoute({m,owner,readBody:()=>body(req)}));
  if(p==='/api/finance'||p.startsWith('/api/finance/')){const result=await financeRoute({p,m,owner,readBody:()=>body(req)});if(!result)throw err(404,'Rota não encontrada');return send(res,200,result);}
  if(p==='/api/sales-quotes'||p.startsWith('/api/sales-quotes/')){const result=await salesQuoteRoute({p,m,owner,readBody:()=>body(req),query:url.searchParams});if(!result)throw err(404,'Rota não encontrada');if(result.pdf){res.writeHead(200,{'Content-Type':'application/pdf','Content-Disposition':'attachment; filename="'+result.filename+'"','Cache-Control':'private, no-store'});return res.end(result.pdf);}return send(res,200,result);}
  if(p==='/api/inbox'||p.startsWith('/api/inbox/')){const result=await userInbox({p,m,owner,readBody:()=>body(req,p.endsWith('/send')?7100000:100000),query:url.searchParams});if(result===null)throw err(404,'Rota não encontrada');if(result.media){const r=result.media;const mime=r.headers.get('content-type')||'application/octet-stream';res.writeHead(200,{'Content-Type':mime,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Disposition':mime.startsWith('image/')||mime.startsWith('audio/')||mime.startsWith('video/')?'inline':'attachment'});return res.end(Buffer.from(await r.arrayBuffer()));}return send(res,200,result);}
  if(p.startsWith('/api/user-connections')){const result=await connectionRoute({p,m,owner,readBody:()=>body(req),query:url.searchParams});if(result===null)throw err(404,'Rota não encontrada');return send(res,200,result);}
  if(p==='/api/users'&&owner==='admin'){if(m==='GET'){const q=await pool.query('SELECT id,email,name,created_at FROM gs_users ORDER BY created_at');return send(res,200,q.rows);}if(m==='POST'){const b=await body(req),email=str(b.email,254).toLowerCase(),name=str(b.name,100);if(!name||!validEmail(email)||email===String(process.env.ADMIN_EMAIL).toLowerCase())throw err(400,'Nome ou e-mail inválido');let hash;try{hash=await passwordHash(b.password);}catch(e){throw err(400,e.message);}try{const q=await pool.query('INSERT INTO gs_users(id,email,name,password_hash) VALUES($1,$2,$3,$4) RETURNING id,email,name',[randomUUID(),email,name,hash]);return send(res,201,q.rows[0]);}catch(e){if(e.code==='23505')throw err(409,'E-mail já cadastrado');throw e;}}}
  if(p==='/api/logout'&&m==='POST'){await pool.query('DELETE FROM gs_login_sessions WHERE token_hash=$1',[key]);res.setHeader('Set-Cookie','gs_session=; Path=/api; HttpOnly; Secure; SameSite=Strict; Max-Age=0');return send(res,200,{ok:true});}
  if(owner!=='admin'&&p!=='/api/whatsapp/interactive-test')throw err(403,'Acesso restrito ao administrador');
  if(p==='/api/connections/email'&&m==='POST'){const b=await body(req);try{await configureEmail(b);return send(res,200,{ok:true});}catch{throw err(400,'Não foi possível validar o provedor. Confira credenciais, remetente e endereço de teste.');}}
  if(p==='/api/logout'&&m==='POST'){await pool.query('DELETE FROM gs_login_sessions WHERE token_hash=$1',[key]);res.setHeader('Set-Cookie','gs_session=; Path=/api; HttpOnly; Secure; SameSite=Strict; Max-Age=0');return send(res,200,{ok:true});}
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
   const q=await pool.query("SELECT id,name,category,brand,model,description,capacity_t FROM fleet_equipment e WHERE active AND ($3::text IS NULL OR category=$3) AND NOT EXISTS (SELECT 1 FROM fleet_blocks b WHERE b.equipment_id=e.id AND b.active AND b.period && tstzrange($1::timestamptz,$2::timestamptz,'[)')) ORDER BY name LIMIT 100",[start,end,category]);return send(res,200,q.rows);
  }
  if(p==='/api/fleet/blocks'&&m==='GET'){const q=await pool.query('SELECT id,equipment_id,lower(period) AS start,upper(period) AS end,kind,active,notes FROM fleet_blocks ORDER BY lower(period) DESC LIMIT 500');return send(res,200,q.rows);}
  if(p==='/api/fleet/blocks'&&m==='POST'){
   const b=await body(req);try{interval(b.start,b.end);}catch(e){throw err(400,e.message);}
   if(!uuid(b.equipment_id)||!['reservation','operation','maintenance'].includes(b.kind))throw err(400,'Equipamento ou tipo inválido');
   const row=await tx(async c=>{const q=await c.query("INSERT INTO fleet_blocks(equipment_id,period,kind,notes) VALUES($1,tstzrange($2,$3,'[)'),$4,$5) RETURNING id",[b.equipment_id,b.start,b.end,b.kind,str(b.notes,2000)]);await audit(c,'fleet.block',q.rows[0].id);return q.rows[0];});return send(res,201,row);
  }
  const customerPath=p.match(/^\/api\/customers\/([0-9a-f-]+)$/i);
  if(customerPath&&uuid(customerPath[1])&&m==='PATCH'){const b=await body(req),name=str(b.name);if(!name)throw err(400,'Nome obrigatório');const q=await pool.query('UPDATE customers SET name=$2,document=$3,email=$4,phone=$5,address=$6,notes=$7 WHERE id=$1 RETURNING *',[customerPath[1],name,str(b.document),str(b.email),str(b.phone),str(b.address,500),str(b.notes,2000)]);if(!q.rowCount)throw err(404,'Cliente não encontrado');return send(res,200,q.rows[0]);}
  if(p==='/api/customers'&&m==='GET'){const q=await pool.query('SELECT * FROM customers ORDER BY created_at DESC LIMIT 500');return send(res,200,q.rows);}
  if(p==='/api/customers'&&m==='POST'){const b=await body(req),name=str(b.name);if(!name)throw err(400,'Nome obrigatório');const row=await tx(async c=>{const q=await c.query('INSERT INTO customers(name,document,email,phone,address,notes) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',[name,str(b.document),str(b.email),str(b.phone),str(b.address,500),str(b.notes,2000)]);await audit(c,'customer.create',q.rows[0].id);return q.rows[0];});return send(res,201,row);}
  if(p==='/api/quotes'&&m==='GET'){const q=await pool.query('SELECT q.*,c.name AS customer_name FROM quotes q JOIN customers c ON c.id=q.customer_id ORDER BY q.created_at DESC LIMIT 500');return send(res,200,q.rows);}
  if(p==='/api/quotes'&&m==='POST'){const b=await body(req);if(!uuid(b.customer_id)||!Array.isArray(b.items)||!b.items.length||b.items.length>100)throw err(400,'Cliente e itens obrigatórios');const items=b.items.map(i=>{const description=str(i.description,500),quantity=Number(i.quantity),unit_cents=Number(i.unit_cents);if(!description||!Number.isSafeInteger(quantity)||quantity<1||quantity>10000||!Number.isSafeInteger(unit_cents)||unit_cents<0||unit_cents>1000000000)throw err(400,'Item inválido');return{description,quantity,unit_cents};});const total=items.reduce((s,i)=>s+i.quantity*i.unit_cents,0);const row=await tx(async c=>{const q=await c.query('INSERT INTO quotes(customer_id,items,total_cents) VALUES($1,$2,$3) RETURNING *',[b.customer_id,JSON.stringify(items),total]);await audit(c,'quote.create',q.rows[0].id);return q.rows[0];});return send(res,201,row);}
  if(p==='/api/whatsapp/connect'&&m==='POST'){try{const wa=wakgFromEnv();let session;try{session=await wa.session();}catch(e){if(e.status!==404)throw e;session=await wa.createSession();}if(String(session?.data?.status).toUpperCase()!=='CONNECTED')await wa.start();return send(res,200,{ok:true});}catch{throw err(503,'Gateway indisponível ou sessão não iniciada');}}
  if(p==='/api/whatsapp/qr'&&m==='GET'){try{const wa=wakgFromEnv();const session=await wa.session();if(String(session?.data?.status).toUpperCase()==='CONNECTED')return send(res,200,{connected:true});const result=await wa.qr();const image=result?.data?.base64;return send(res,200,{connected:false,image:typeof image==='string'&&/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(image)?image:null});}catch{throw err(503,'QR ainda indisponível');}}
  if(p==='/api/connections'&&m==='GET'){
   const [wa,mail]=await Promise.allSettled([Promise.resolve().then(()=>wakgFromEnv().session()),operationalSmtp().then(async s=>{await s.verify();return {provider:s.provider||'smtp',verifiedAt:s.verifiedAt||null}})]);return send(res,200,{whatsapp:{gatewayReachable:wa.status==='fulfilled',connected:wa.status==='fulfilled'&&String(wa.value?.data?.status).toUpperCase()==='CONNECTED'},email:{configured:mail.status==='fulfilled',provider:mail.status==='fulfilled'?mail.value.provider:null,verifiedAt:mail.status==='fulfilled'?mail.value.verifiedAt:null},ai:false});
  }
  if(p==='/api/whatsapp/messages'&&m==='GET'){try{return send(res,200,await wakgFromEnv().messages(String(url.searchParams.get('phone')||'')));}catch{throw err(503,'Não foi possível obter mensagens');}}
  if(p==='/api/whatsapp/send'&&m==='POST'){const b=await body(req),phone=str(b.phone,20),message=str(b.message,4000);if(!message||!/^55[1-9]\\d{9,10}$/.test(phone))throw err(400,'Telefone ou mensagem inválida');try{await wakgFromEnv().sendText(phone,message);return send(res,200,{accepted:true});}catch{throw err(503,'WhatsApp não confirmou o envio');}}
  if(p==='/api/whatsapp/interactive-test'&&m==='POST'){const b=await body(req);if(b.confirm!==true)throw err(400,'Confirme o envio de teste');const phone=str(b.phone,20),message=str(b.message,1000);if(!/^55[1-9]\d{9,10}$/.test(phone)||!message||!Array.isArray(b.options)||b.options.length<1||b.options.length>10)throw err(400,'Confira destinatário e opções');try{const wa=await selectUserWa(owner,b.connection_id);const session=await wa.session();if(String((session?.data??session)?.status).toUpperCase()!=='CONNECTED')throw Error('Sessão não conectada');await wa.sendButtons(phone,message,b.options);return send(res,200,{accepted:true});}catch{throw err(503,'WhatsApp não confirmou o menu. Confira o pareamento e os botões.');}}
  if(p==='/api/whatsapp/chats'&&m==='GET'){try{return send(res,200,await wakgFromEnv().chats());}catch{throw err(503,'WhatsApp indisponível');}}
  const quoteAction=p.match(/^\/api\/quotes\/([0-9a-f-]+)\/(pdf|send|dispatch)$/i);
  if(quoteAction&&uuid(quoteAction[1])){
   const quoteId=quoteAction[1],action=quoteAction[2];
   const result=await pool.query('SELECT q.*,c.name AS customer_name,c.email AS customer_email,c.phone AS customer_phone FROM quotes q JOIN customers c ON c.id=q.customer_id WHERE q.id=$1',[quoteId]);
   const q=result.rows[0];if(!q)throw err(404,'Orçamento não encontrado');
   if(action==='pdf'&&m==='GET'){const pdf=await quotePdf(q);res.writeHead(200,{'Content-Type':'application/pdf','Content-Disposition':'attachment; filename="orcamento-'+q.number+'.pdf"'});return res.end(pdf);}
   if(action==='dispatch'&&m==='GET'){const list=await pool.query('SELECT channel,state,attempts,updated_at FROM quote_dispatch WHERE quote_id=$1 AND revision=$2 ORDER BY channel',[q.id,String(q.revision)]);return send(res,200,list.rows);}
   if(action==='send'&&m==='POST'){
    const request=await body(req);if(request.confirm!==true)throw err(400,'Confirme o envio aos contatos do cliente');
    if(process.env.ENABLE_REAL_SEND!=='true')throw err(503,'Envio real desativado; configure e valide os canais');
    const {jobs,issues}=planDispatch({quoteId:q.id,revision:String(q.revision),documentKey:'quote:'+q.id+':'+q.revision,email:q.customer_email,phone:q.customer_phone});
    if(issues.length)return send(res,400,{error:'Preencha os dois destinatários válidos',issues});
    const pdf=await quotePdf(q),filename='orcamento-'+q.number+'.pdf',message='Segue o orçamento solicitado. Equipe comercial Guindasilva.';
    const wa=wakgFromEnv(),smtp=await operationalSmtp();const session=await wa.session();if(String(session?.data?.status).toUpperCase()!=='CONNECTED')throw err(503,'WhatsApp não pareado');try{await smtp.verify();}catch{throw err(503,'E-mail não validado');}
    // Claim both channels together. No automatic resend after uncertain provider outcome.
    const claimed=await tx(async c=>{await c.query('SELECT id FROM quotes WHERE id=$1 FOR UPDATE',[q.id]);const existing=await c.query('SELECT channel,state FROM quote_dispatch WHERE quote_id=$1 AND revision=$2',[q.id,String(q.revision)]);if(existing.rowCount)return [];
    const out=[];for(const j of jobs){const inserted=await c.query("INSERT INTO quote_dispatch(quote_id,revision,channel,recipient,document_key,state,attempts) VALUES($1,$2,$3,$4,$5,'processing',1) RETURNING id,channel,recipient",[j.quote_id,j.revision,j.channel,j.recipient,j.document_key]);out.push(inserted.rows[0]);}await audit(c,'quote.dispatch.request',q.id);return out;});
    if(!claimed.length){const old=await pool.query('SELECT channel,state FROM quote_dispatch WHERE quote_id=$1 AND revision=$2',[q.id,String(q.revision)]);return send(res,409,{error:'Envio já registrado; confira os canais antes de qualquer reenvio',channels:old.rows});}
    const channels=await Promise.all(claimed.map(async j=>{let state='unknown',providerId=null;try{const r=j.channel==='whatsapp'?await wa.sendPdf(j.recipient,pdf,filename,message):await smtp.sendPdf(j.recipient,pdf,filename,'Orçamento Guindasilva nº '+q.number,message);state='accepted';providerId=j.channel==='whatsapp'?r.data?.key?.id||null:r.messageId||null;}catch(e){if(j.channel==='whatsapp'&&[400,401,403,404,503].includes(e.status))state='failed';}
    await pool.query('UPDATE quote_dispatch SET state=$2,provider_id=$3,updated_at=now() WHERE id=$1',[j.id,state,providerId]);return {channel:j.channel,state};}));
    if(channels.every(x=>x.state==='accepted'))await pool.query("UPDATE quotes SET status='sent' WHERE id=$1 AND status='draft'",[q.id]);return send(res,200,{channels});
   }
  }
  return send(res,404,{error:'Rota não encontrada'});
 }catch(e){if(e.code==='23P01')return send(res,409,{error:'Equipamento já reservado ou bloqueado neste período'});if(e.code==='23505')return send(res,409,{error:'Registro duplicado'});if(e.code==='23503')return send(res,400,{error:'Registro relacionado não encontrado'});if(!e.status)console.error('API error',e.code||'internal');return send(res,e.status||500,{error:e.status?e.message:'Erro interno'});}
}
