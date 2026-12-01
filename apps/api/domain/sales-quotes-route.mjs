import {applyFleetRates} from './fleet-rates.mjs';
import {isDeepStrictEqual} from 'node:util';
import {pool} from '../db.mjs';
import {normalizeSalesQuote,salesQuoteRow} from '../domain/sales-quote.mjs';
import {quotePdf} from '../domain/quote-pdf.mjs';
import {planDispatch} from '../domain/quote-dispatch.mjs';
import {wakgFromEnv} from '../integrations/wakg.mjs';
import {operationalSmtp} from '../integrations/config.mjs';
const err=(status,message)=>Object.assign(Error(message),{status});
async function owned(owner,id){const q=await pool.query('SELECT * FROM gs_sales_quotes WHERE owner_id=$1 AND id=$2 AND deleted_at IS NULL',[owner,id]);if(!q.rowCount)throw err(404,'Orçamento não encontrado');return q.rows[0];}
const pdfFor=row=>quotePdf({...row.payload,number:row.number,total_cents:Number(row.total_cents),customer_name:row.payload.client.name,customer_email:row.payload.client.email,customer_phone:row.payload.client.phone});
export async function salesQuoteRoute({p,m,owner,readBody}){
 if(p==='/api/sales-quotes'&&m==='GET'){const q=await pool.query('SELECT * FROM gs_sales_quotes WHERE owner_id=$1 AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 500',[owner]);return {quotes:q.rows.map(salesQuoteRow)};}
 if(p==='/api/sales-quotes'&&m==='POST'){const b=normalizeSalesQuote(await applyFleetRates(owner,await readBody()));const q=await pool.query('INSERT INTO gs_sales_quotes(owner_id,payload,total_cents) VALUES($1,$2,$3) RETURNING *',[owner,JSON.stringify(b),b.total_cents]);return salesQuoteRow(q.rows[0]);}
 const match=p.match(/^\/api\/sales-quotes\/([0-9a-f-]{36})(?:\/(pdf|send|duplicate|delete|dispatch))?$/);if(!match)return null;
 const [,id,action]=match,row=await owned(owner,id);
 if(!action&&m==='POST'){const raw=await readBody(),b=normalizeSalesQuote(await applyFleetRates(owner,raw,row.payload.items));if(raw.revision!==row.revision)throw err(409,'Orçamento atualizado em outra sessão. Abra novamente.');if(isDeepStrictEqual({...row.payload,status:'draft'},b))return salesQuoteRow(row);const q=await pool.query('UPDATE gs_sales_quotes SET payload=$3,total_cents=$4,revision=revision+1,updated_at=now() WHERE owner_id=$1 AND id=$2 AND revision=$5 AND deleted_at IS NULL RETURNING *',[owner,id,JSON.stringify(b),b.total_cents,row.revision]);if(!q.rowCount)throw err(409,'Orçamento alterado. Abra novamente.');return salesQuoteRow(q.rows[0]);}
 if(action==='duplicate'&&m==='POST'){const b={...row.payload,status:'draft'};const q=await pool.query('INSERT INTO gs_sales_quotes(owner_id,payload,total_cents) VALUES($1,$2,$3) RETURNING *',[owner,JSON.stringify(b),row.total_cents]);return salesQuoteRow(q.rows[0]);}
 if(action==='delete'&&m==='POST'){await pool.query('UPDATE gs_sales_quotes SET deleted_at=now() WHERE owner_id=$1 AND id=$2',[owner,id]);return {ok:true};}
 if(action==='pdf'&&m==='GET')return {pdf:await pdfFor(row),filename:'orcamento-'+row.number+'.pdf'};
 if(action==='dispatch'&&m==='GET'){const q=await pool.query('SELECT channel,state,updated_at FROM quote_dispatch WHERE quote_id=$1 AND revision=$2',[id,String(row.revision)]);return {channels:q.rows};}
 if(action==='send'&&m==='POST'){
  const b=await readBody();if(b.confirm!==true||b.revision!==row.revision)throw err(400,'Confirme a versão e os destinatários');if(process.env.ENABLE_REAL_SEND!=='true')throw err(503,'Envio real desativado');
  const {jobs,issues}=planDispatch({quoteId:id,revision:String(row.revision),documentKey:'sales:'+id+':'+row.revision,email:row.payload.client.email,phone:row.payload.client.phone});if(issues.length)throw err(400,'Cadastre e-mail e telefone válidos no cliente');
  const connections=await pool.query("SELECT id,gateway_session FROM gs_connections WHERE owner_id=$1 AND kind='whatsapp' AND enabled AND id=$2",[owner,b.whatsapp]);if(!connections.rowCount)throw err(400,'Selecione seu WhatsApp conectado');
  const mail=await pool.query("SELECT id FROM gs_connections WHERE owner_id=$1 AND kind='email' AND enabled AND payload IS NOT NULL AND id=$2",[owner,b.email]);if(!mail.rowCount)throw err(400,'Selecione seu e-mail conectado');
  const wa=wakgFromEnv(connections.rows[0].gateway_session);let smtp;try{const s=await wa.session();if(!['CONNECTED','OPEN'].includes(String((s.data??s).status).toUpperCase()))throw Error();smtp=await operationalSmtp(owner,b.email);await smtp.verify();}catch{throw err(503,'Confira as duas conexões antes de enviar');}
  const pdf=await pdfFor(row),client=await pool.connect();let claimed=[];
  try{await client.query('BEGIN');const lock=await client.query('SELECT revision FROM gs_sales_quotes WHERE id=$1 AND owner_id=$2 AND deleted_at IS NULL FOR UPDATE',[id,owner]);if(lock.rows[0]?.revision!==row.revision)throw err(409,'Orçamento alterado');const old=await client.query('SELECT channel,state FROM quote_dispatch WHERE quote_id=$1 AND revision=$2',[id,String(row.revision)]);if(old.rowCount)throw err(409,'Envio já registrado nesta versão; confira o histórico');for(const j of jobs){const q=await client.query("INSERT INTO quote_dispatch(quote_id,revision,channel,recipient,document_key,state,attempts) VALUES($1,$2,$3,$4,$5,'processing',1) RETURNING id,channel,recipient",[j.quote_id,j.revision,j.channel,j.recipient,j.document_key]);claimed.push(q.rows[0]);}await client.query('COMMIT');}catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
  const filename='orcamento-'+row.number+'.pdf',message='Segue o orçamento solicitado. Equipe comercial Guindasilva.';
  const channels=await Promise.all(claimed.map(async j=>{let state='unknown',providerId=null;try{const r=j.channel==='whatsapp'?await wa.sendPdf(j.recipient,pdf,filename,message):await smtp.sendPdf(j.recipient,pdf,filename,'Orçamento Guindasilva nº '+row.number,message);state='accepted';providerId=j.channel==='whatsapp'?r.data?.key?.id||null:r.messageId||null;}catch(e){if(j.channel==='whatsapp'&&[400,401,403,404].includes(e.status))state='failed';}await pool.query('UPDATE quote_dispatch SET state=$2,provider_id=$3,updated_at=now() WHERE id=$1',[j.id,state,providerId]);return {channel:j.channel,state};}));
  if(channels.every(x=>x.state==='accepted'))await pool.query("UPDATE gs_sales_quotes SET payload=jsonb_set(payload,'{status}','\"sent\"'),updated_at=now() WHERE id=$1 AND owner_id=$2 AND revision=$3",[id,owner,row.revision]);return {channels};
 }
 throw err(405,'Ação indisponível');
}