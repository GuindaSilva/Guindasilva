export async function createSmtp(config=process.env){
 const {SMTP_HOST:host,SMTP_PORT,SMTP_USER:user,SMTP_PASSWORD:pass,SMTP_FROM:from}=config;
 const port=Number(SMTP_PORT||587);
 if(!host||!user||!pass||!from||![465,587].includes(port))throw Error('SMTP não configurado');
 const {default:nodemailer}=await import('nodemailer');
 const transport=nodemailer.createTransport({host,port,secure:port===465,requireTLS:port!==465,auth:{user,pass},connectionTimeout:10000,greetingTimeout:10000,socketTimeout:20000,tls:{rejectUnauthorized:true},disableFileAccess:true,disableUrlAccess:true});
 return {verify:()=>transport.verify(),async sendPdf(to,pdf,filename,subject,text){if(!/^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/.test(to))throw Error('Destinatário inválido');const r=await transport.sendMail({from,to,subject,text,attachments:[{filename,content:pdf,contentType:'application/pdf'}]});if(!r.accepted?.length)throw Error('SMTP não confirmou o envio');return r;}};
}
