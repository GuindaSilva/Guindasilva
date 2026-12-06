import {SQL} from "bun";
import {randomBytes} from "node:crypto";
const sql=new SQL(Bun.env.TWCO_DATABASE_URL,{max:1,connectionTimeout:10});
const batch="twco-mariana-evaluation-demo-20261206-v1";
try{
 const result=await sql.begin(async tx=>{
 const [row]=await tx`SELECT revision,state::text AS state FROM twco_app_state WHERE id=1 FOR UPDATE`;
 let s=row.state;while(typeof s==="string")s=JSON.parse(s);
 if(s._appliedImports?.includes(batch))return {alreadyApplied:true};
 const c=s.clients.find(c=>c.name==="Mariana Duarte"&&c.importBatch==="twco-populate-20261205-v1");
 const v=c&&s.vehicles.find(v=>v.client===c.id&&/Honda HR-V 2020/i.test(v.model));
 const o=v&&s.orders.filter(o=>o.vehicle===v.id&&[0,1].includes(o.stage)&&o.intake?.categories?.includes("Revisão preventiva")&&!o.mechanicId&&!o.findings.length&&!o.items.length).sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)))[0];
 if(!o)return {skipped:"Nenhum atendimento de demonstração compatível, sem avaliação real, encontrado"};
 const names=["Troca de óleo do motor","Óleo sintético 5W30 (4 L)","Filtro de óleo","Pastilhas de freio dianteiras","Mão de obra — freios"];
 const items=names.map(name=>{const p=s.catalog.find(x=>x.name===name);if(!p||!Number.isSafeInteger(p.cents)||p.cents<0)throw Error("Catalog unavailable");return {description:p.name,kind:p.kind,quantity:1,unitCents:p.cents,cents:p.cents}});
 const now=new Date().toISOString(),actor="Demonstração de avaliação";
 o.findings=[{component:"Óleo do motor e filtro",description:"Exemplo demonstrativo: óleo e filtro necessitam substituição na revisão preventiva.",photo:"",author:actor,at:now},{component:"Pastilhas de freio dianteiras",description:"Exemplo demonstrativo: desgaste das pastilhas; recomendada substituição.",photo:"",author:actor,at:now}];
 o.items=items;o.recommendations=items.map(x=>({...x}));o.stage=2;o.evaluationStartedAt=now;o.evaluationCompletedAt=now;o.demoEvaluation=true;o.approvalToken=randomBytes(32).toString("hex");o.approvalExpiresAt=new Date(Date.parse(now)+30*86400000).toISOString();o.events.push({text:"Avaliação simulada concluída · orçamento demonstrativo gerado",at:now});
 const total=items.reduce((a,x)=>a+x.cents,0),link="https://guindasilva-testes-production.up.railway.app/twco?approval="+o.approvalToken;
 s.messages.push({id:randomBytes(16).toString("hex"),orderId:o.id,kind:"quote",clientId:c.id,client:c.name,vehicle:v.model,direction:"outgoing",createdAt:now,text:"Olá, Mariana! Concluímos a avaliação do seu Honda HR-V. O orçamento total é de "+(total/100).toLocaleString("pt-BR",{style:"currency",currency:"BRL"})+". Consulte os serviços e aprove ou fale com o atendente: "+link,status:"Demonstração — WhatsApp não conectado",approvalUrl:link,actions:["Aprovar orçamento","Falar com atendente"]});
 s._appliedImports=[...(s._appliedImports||[]),batch];const json=JSON.stringify(s);if(json.length>15000000)throw Error("Storage limit");await tx`UPDATE twco_app_state SET state=${json}::jsonb,revision=revision+1,updated_at=now() WHERE id=1`;return {created:true,orderNumber:o.number,stage:o.stage,totalCents:total,items:names,photos:"Não registradas"};
 });
 console.log("TWCO evaluation demonstration",JSON.stringify(result));
}finally{await sql.close()}
