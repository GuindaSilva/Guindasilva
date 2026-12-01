// WA-AKG REST API v1.6.1+. Server-side only.
export function createWakg({url,key,session,fetcher=fetch}){
 if(!url||!key||!session)throw Error('WA-AKG não configurado');
 const base=new URL(url);if(base.protocol!=='https:'&&!(base.protocol==='http:'&&base.hostname.endsWith('.railway.internal')))throw Error('URL WA-AKG deve usar HTTPS ou rede privada Railway');
 if(base.username||base.password||base.search||base.hash)throw Error('URL inválida');
 const root=base.href.replace(/\/$/,'').replace(/\/api$/,'')+'/api';
 const sid=encodeURIComponent(session);
 const jid=p=>{if(!/^55[1-9]\d{9,10}$/.test(p))throw Error('Telefone brasileiro inválido');return encodeURIComponent(p+'@s.whatsapp.net');};
 async function call(path,{method='GET',body,headers={}}={}){
  const response=await fetcher(root+path,{method,body,headers:{...headers,'X-API-Key':key},redirect:'error',signal:AbortSignal.timeout(20000)});
  if(!response.ok)throw Object.assign(Error('WA-AKG recusou ou não confirmou a operação'),{status:response.status});
  return await response.json();
 }
 return {sessions:()=>call('/sessions'),session:()=>call('/sessions/'+sid),createSession:()=>call('/sessions',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'Guindasilva',sessionId:session})}),start:()=>call('/sessions/'+sid+'/start',{method:'POST'}),qr:()=>call('/sessions/'+sid+'/qr'),chats:()=>call('/chat/'+sid),messages:phone=>call('/chat/'+sid+'/'+jid(phone)),async sendText(phone,text){const result=await call('/messages/'+sid+'/'+jid(phone)+'/send',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({message:{text}})});if(result.status!==true)throw Error('Envio não confirmado');return result;},async sendButtons(phone,text,options){if(typeof text!=='string'||!text.trim()||text.length>1000||!Array.isArray(options)||options.length<1||options.length>10)throw Error('Menu inválido');const ids=new Set();for(const o of options){if(!o||typeof o.id!=='string'||!/^[-_a-zA-Z0-9]{1,80}$/.test(o.id)||ids.has(o.id)||typeof o.label!=='string'||!o.label.trim()||o.label.length>24)throw Error('Opção inválida');ids.add(o.id);}const buttons=options.length<=3?options.map(o=>({type:'quick_reply',displayText:o.label,id:o.id})):[{type:'single_select',title:'Escolher opção',sections:[{title:'Opções',rows:options.map(o=>({id:o.id,title:o.label}))}]}];const result=await call('/messages/'+sid+'/'+jid(phone)+'/interactive',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({body:text,buttons})});if(result.status!==true)throw Error('Envio não confirmado');return result;},async sendPdf(phone,pdf,filename,caption){const data=new FormData();data.append('file',new Blob([pdf],{type:'application/pdf'}),filename);data.append('type','document');data.append('caption',caption);const result=await call('/messages/'+sid+'/'+jid(phone)+'/media',{method:'POST',body:data});if(result.status!==true)throw Error('Envio não confirmado');return result;}};
}
export function wakgFromEnv(){return createWakg({url:process.env.WAKG_URL,key:process.env.WAKG_API_KEY,session:process.env.WAKG_SESSION});}
