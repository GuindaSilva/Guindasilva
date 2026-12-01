import {createGoogleMail} from './google-mail.mjs';
import {createCipheriv,createDecipheriv,createHash,randomBytes} from 'node:crypto';
import {pool} from '../db.mjs';
import {createSmtp} from './smtp.mjs';
const key=()=>{const secret=process.env.SMTP_CONFIG_KEY;if(!secret||secret.length<32)throw Error('Chave de configuração ausente');return createHash('sha256').update(secret).digest()};
const providers={gmail:['smtp.gmail.com',465],microsoft:['smtp.office365.com',587],zoho:['smtp.zoho.com',465],hostinger:['smtp.hostinger.com',465]};
function validEmail(s){return /^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/.test(s)}
function createResend(config){
 const send=async(payload,idempotencyKey)=>{const headers={Authorization:'Bearer '+config.apiKey,'Content-Type':'application/json'};if(idempotencyKey)headers['Idempotency-Key']=idempotencyKey;const response=await fetch('https://api.resend.com/emails',{method:'POST',headers,body:JSON.stringify({from:config.from,...payload}),redirect:'error',signal:AbortSignal.timeout(20000)});if(!response.ok)throw Object.assign(Error('Resend não confirmou o envio'),{status:response.status});const data=await response.json();if(!data.id)throw Error('Envio não confirmado');return {messageId:data.id};};
 return {provider:'resend',verifiedAt:config.verifiedAt||null,verify:async()=>{if(!config.verifiedAt)throw Error('Envie um teste primeiro');return true;},sendTest:to=>send({to:[to],subject:'Teste de conexão Guindasilva',text:'Teste solicitado no painel Guindasilva. Nenhum orçamento foi enviado.'}),sendPdf:(to,pdf,filename,subject,text)=>{if(!validEmail(to))throw Error('Destinatário inválido');return send({to:[to],subject,text,attachments:[{filename,content:Buffer.from(pdf).toString('base64')}]});}};
}
export function sealConfig(config){const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key(),iv),data=Buffer.concat([cipher.update(JSON.stringify(config),'utf8'),cipher.final()]);const payload=[iv,cipher.getAuthTag(),data].map(b=>b.toString('base64')).join('.');return payload;}
export async function validateEmailConfig(body){
 if(body.provider==='resend'){const from=String(body.email||'').trim(),apiKey=String(body.password||''),to=String(body.test_to||'').trim();if(!validEmail(from)||!validEmail(to)||!/^re_[A-Za-z0-9_-]{8,250}$/.test(apiKey)||body.confirm_test!==true)throw Error('Configure e confirme o teste');const config={provider:'resend',from,apiKey};await createResend(config).sendTest(to);config.verifiedAt=new Date().toISOString();return config;}

 const provider=providers[body.provider],user=String(body.email||'').trim(),pass=String(body.password||'');
 if(!provider||!/^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/.test(user)||!pass||pass.length>512)throw Error('Configuração inválida');
 const config={SMTP_HOST:provider[0],SMTP_PORT:provider[1],SMTP_USER:user,SMTP_PASSWORD:pass,SMTP_FROM:user};
 const smtp=await createSmtp(config);await smtp.verify();
 return config;
}
export function openConfig(payload){const [iv,tag,data]=payload.split('.').map(v=>Buffer.from(v,'base64'));const decipher=createDecipheriv('aes-256-gcm',key(),iv);decipher.setAuthTag(tag);return JSON.parse(Buffer.concat([decipher.update(data),decipher.final()]).toString('utf8'));}
export async function configureEmail(body){const config=await validateEmailConfig(body);const payload=sealConfig(config);await pool.query("INSERT INTO integration_settings(name,payload) VALUES('smtp',$1) ON CONFLICT(name) DO UPDATE SET payload=EXCLUDED.payload,updated_at=now()",[payload]);await pool.query("INSERT INTO gs_connections(id,owner_id,kind,name,payload,address,provider) VALUES('legacy-email','admin','email','E-mail comercial',$1,$2,$3) ON CONFLICT(id) DO UPDATE SET payload=EXCLUDED.payload,address=EXCLUDED.address,provider=EXCLUDED.provider,enabled=true",[payload,config.from||config.SMTP_FROM,config.provider||'smtp']);}
export async function operationalSmtp(owner='admin',connectionId=null){const q=await pool.query("SELECT payload FROM gs_connections WHERE owner_id=$1 AND kind='email' AND enabled AND payload IS NOT NULL AND ($2::text IS NULL OR id=$2) ORDER BY (id='legacy-email') DESC,created_at LIMIT 1",[owner,connectionId]);if(!q.rowCount)throw Error('Nenhum remetente conectado');const config=openConfig(q.rows[0].payload);return config.provider==='google'?createGoogleMail(config):config.provider==='resend'?createResend(config):createSmtp(config);}
