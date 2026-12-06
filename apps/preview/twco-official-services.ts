import {SQL} from "bun";
const sql=new SQL(Bun.env.TWCO_DATABASE_URL,{max:1,connectionTimeout:10});
const batch="twco-official-services-20261206-v1";
const services=[["Manutenção corretiva","Investigação e reparo de falhas mecânicas após identificação da causa.","mecanica-especializada"],["Avaliação de suspensão e direção","Verificação de ruídos, folgas, estabilidade e desgaste de componentes.","suspensao-e-freios"],["Avaliação do sistema de freios","Inspeção de pastilhas, discos, fluido e componentes hidráulicos.","suspensao-e-freios"],["Diagnóstico mecânico","Avaliação de sintomas e testes técnicos para identificar a origem da falha.","diagnostico-automotivo"],["Avaliação de câmbio automático","Investigação de trancos, demora nas trocas de marcha e funcionamento irregular.","cambio-e-fluidos"],["Troca de fluido do câmbio automático","Substituição de fluido conforme especificação e procedimento aplicável ao veículo.","cambio-e-fluidos"],["Inspeção de óleo e fluidos","Avaliação dos níveis, especificações e sinais de vazamento conforme o veículo.","cambio-e-fluidos"]];
const norm=x=>String(x||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]/g,"");
try{
 const r=await sql.begin(async tx=>{
 const [row]=await tx`SELECT state::text AS state FROM twco_app_state WHERE id=1 FOR UPDATE`;
 let s=row.state;while(typeof s==="string")s=JSON.parse(s);
 if(s._appliedImports?.includes(batch))return {alreadyApplied:true};
 const added=[],existing=[];
 for(const [name,description,slug] of services){
 if(s.catalog.some(x=>x.kind==="Serviço"&&norm(x.name)===norm(name))){existing.push(name);continue}
 s.catalog.push({name,kind:"Serviço",cents:null,description,source:"https://www.tweco.com.br/servicos/"+slug+"/",sourceInstagram:"https://www.instagram.com/p/De19xf4lpin/",importBatch:batch});added.push(name)
 }
 s._appliedImports=[...(s._appliedImports||[]),batch];
 const json=JSON.stringify(s);if(json.length>15000000)throw Error("Storage limit");
 await tx`UPDATE twco_app_state SET state=${json}::jsonb,revision=revision+1,updated_at=now() WHERE id=1`;
 return {added,existing,services:s.catalog.filter(x=>x.kind==="Serviço").length,parts:s.catalog.filter(x=>x.kind==="Peça").length,pricesPending:added.length}
 });console.log("TWCO official services import",JSON.stringify(r))
}finally{await sql.close()}
