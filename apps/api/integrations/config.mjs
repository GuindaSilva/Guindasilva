import {createCipheriv,createDecipheriv,createHash,randomBytes} from 'node:crypto';
import {pool} from '../db.mjs';
import {createSmtp} from './smtp.mjs';
const key=()=>{const secret=process.env.SMTP_CONFIG_KEY;if(!secret||secret.length<32)throw Error('Chave de configuração ausente');return createHash('sha256').update(secret).digest()};
const providers={gmail:['smtp.gmail.com',465],microsoft:['smtp.office365.com',587],zoho:['smtp.zoho.com',465],hostinger:['smtp.hostinger.com',465]};
export async function configureEmail(body){
 const provider=providers[body.provider],user=String(body.email||'').trim(),pass=String(body.password||'');
 if(!provider||!/^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/.test(user)||!pass||pass.length>512)throw Error('Configuração inválida');
 const config={SMTP_HOST:provider[0],SMTP_PORT:provider[1],SMTP_USER:user,SMTP_PASSWORD:pass,SMTP_FROM:user};
 const smtp=await createSmtp(config);await smtp.verify();
 const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key(),iv),data=Buffer.concat([cipher.update(JSON.stringify(config),'utf8'),cipher.final()]);
 const payload=[iv,cipher.getAuthTag(),data].map(b=>b.toString('base64')).join('.');
 await pool.query("INSERT INTO integration_settings(name,payload) VALUES('smtp',$1) ON CONFLICT(name) DO UPDATE SET payload=EXCLUDED.payload,updated_at=now()",[payload]);
}
export async function operationalSmtp(){const q=await pool.query("SELECT payload FROM integration_settings WHERE name='smtp'");if(!q.rowCount)return createSmtp();const [iv,tag,data]=q.rows[0].payload.split('.').map(v=>Buffer.from(v,'base64'));const decipher=createDecipheriv('aes-256-gcm',key(),iv);decipher.setAuthTag(tag);const config=JSON.parse(Buffer.concat([decipher.update(data),decipher.final()]).toString('utf8'));return createSmtp(config);}
