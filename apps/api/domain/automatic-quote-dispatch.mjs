import {quoteNumber} from './sales-quote.mjs';
import {pool} from '../db.mjs';
import {planDispatch} from './quote-dispatch.mjs';
import {wakgFromEnv} from '../integrations/wakg.mjs';
import {operationalSmtp} from '../integrations/config.mjs';
const err=(status,message)=>Object.assign(Error(message),{status});
export function dispatchMessage(row){return row.payload.is_demo?'Segue o orçamento de teste da Guindasilva. Valores demonstrativos, sem validade comercial.':row.payload.status==='paid'?'Confirmamos o recebimento integral. Segue o orçamento com a indicação de pagamento. Equipe comercial Guindasilva.':'Segue o orçamento solicitado. Equipe comercial Guindasilva.';}
export async function prepareQuoteChannel({channel,row,owner,db=pool,waFactory=wakgFromEnv,mailFactory=operationalSmtp}){
 if(channel==='email'){const smtp=await mailFactory(owner);await smtp.verify();return (recipient,pdf,filename,message)=>smtp.sendPdf(recipient,pdf,filename,'Orçamento Guindasilva nº '+quoteNumber(row),message);}
 const preferred=row.payload.connection||null;
 const q=await db.query("SELECT id,gateway_session FROM gs_connections WHERE owner_id=$1 AND kind='whatsapp' AND enabled AND ($2::text IS NULL OR id=$2) ORDER BY created_at,id",[owner,preferred]);
 for(const c of q.rows){try{const wa=waFactory(c.gateway_session),s=await wa.session();if(['CONNECTED','OPEN'].includes(String((s.data??s).status).toUpperCase()))return (recipient,pdf,filename,message)=>wa.sendPdf(recipient,pdf,filename,message);}catch{}}
 throw Error(preferred?'WhatsApp da conversa indisponível.':'Nenhum WhatsApp conectado.');
}
export async function automaticQuoteDispatch({owner,row,pdfFor,db=pool,prepare=prepareQuoteChannel,resendId=null,checkAvailability=null}){
 if(process.env.ENABLE_REAL_SEND!=='true')throw err(503,'Envio real desativado');
 if(resendId!==null&&(typeof resendId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(resendId)))throw err(400,'Identificador de reenvio inválido');
 const id=row.id,revision=String(row.revision)+(resendId?':resend:'+resendId.toLowerCase():''),channels=['whatsapp','email'],plan=planDispatch({quoteId:id,revision,documentKey:'sales:'+id+':'+revision,email:row.payload.client.email,phone:row.payload.client.phone});
 const jobs=new Map(plan.jobs.map(j=>[j.channel,j])),results=new Map(),ready=new Map();
 const prior=await db.query('SELECT channel,state,recipient FROM quote_dispatch WHERE quote_id=$1 AND revision=$2',[id,revision]);
 // A channel accepted, still processing or with uncertain outcome is never retried automatically.
 const recorded=ch=>prior.rows.find(j=>j.channel===ch&&['accepted','delivered','processing','unknown'].includes(j.state));
 await Promise.all(channels.map(async channel=>{const old=recorded(channel);if(old){results.set(channel,{channel,state:old.state,already:true});return;}if(!jobs.has(channel)){results.set(channel,{channel,state:'failed',reason:plan.issues.find(x=>x.channel===channel)?.reason||'Destinatário não cadastrado'});return;}
 try{ready.set(channel,await prepare({channel,row,owner,db}));}catch{results.set(channel,{channel,state:'failed',reason:channel==='whatsapp'?'WhatsApp não conectado ou indisponível.':'E-mail remetente não conectado ou indisponível.'});}}));
 const pdf=ready.size?await pdfFor(row):null;
 const client=await db.connect(),claimed=[];
 try{await client.query('BEGIN');const lock=await client.query('SELECT revision FROM gs_sales_quotes WHERE id=$1 AND owner_id=$2 AND deleted_at IS NULL FOR UPDATE',[id,owner]);if(lock.rows[0]?.revision!==row.revision)throw err(409,'Orçamento alterado. Abra a versão mais recente.');
 if(checkAvailability)await checkAvailability(owner,row.payload,{db:client,quoteId:id,lock:true});
 const old=await client.query('SELECT channel,state,recipient,id FROM quote_dispatch WHERE quote_id=$1 AND revision=$2',[id,revision]);
 for(const channel of channels){const job=jobs.get(channel);if(!job)continue;const previous=old.rows.find(x=>x.channel===channel&&x.recipient===job.recipient),blocked=old.rows.find(x=>x.channel===channel&&['accepted','delivered','processing','unknown'].includes(x.state));if(blocked){results.set(channel,{channel,state:blocked.state,already:true});continue;}
 const sender=ready.get(channel),reason=results.get(channel)?.reason||null;
 if(previous){const q=await client.query("UPDATE quote_dispatch SET state=$2,attempts=attempts+CASE WHEN $2='processing' THEN 1 ELSE 0 END,last_error=$3,updated_at=now() WHERE id=$1 AND state IN ('failed','queued') RETURNING id,channel,recipient",[previous.id,sender?'processing':'failed',reason]);if(sender&&q.rowCount)claimed.push(q.rows[0]);}
 else{const q=await client.query("INSERT INTO quote_dispatch(quote_id,revision,channel,recipient,document_key,state,attempts,last_error) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id,channel,recipient",[id,revision,channel,job.recipient,job.document_key,sender?'processing':'failed',sender?1:0,reason]);if(sender)claimed.push(q.rows[0]);}}
 await client.query('COMMIT');}catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
 const filename='orcamento-'+quoteNumber(row)+'.pdf',message=dispatchMessage(row);
 await Promise.all(claimed.map(async j=>{let state='unknown',providerId=null,reason=null;try{const result=await ready.get(j.channel)(j.recipient,pdf,filename,message);state='accepted';providerId=j.channel==='whatsapp'?result.data?.key?.id||null:result.messageId||null;}catch(e){if([400,401,403,404,422].includes(e.status)){state='failed';reason='Provedor recusou o envio.';}else reason='O provedor não confirmou o resultado. Confira antes de reenviar.';}await db.query('UPDATE quote_dispatch SET state=$2,provider_id=$3,last_error=$4,updated_at=now() WHERE id=$1',[j.id,state,providerId,reason]);results.set(j.channel,{channel:j.channel,state,reason});}));
 const output=channels.map(channel=>results.get(channel)||{channel,state:'unknown',reason:'Resultado não confirmado.'});
 if(output.some(x=>['accepted','delivered'].includes(x.state)))await db.query("UPDATE gs_sales_quotes SET payload=jsonb_set(payload,'{status}','\"sent\"'),updated_at=now() WHERE id=$1 AND owner_id=$2 AND revision=$3 AND payload->>'status'<>'paid'",[id,owner,row.revision]);
 return {channels:output};
}
