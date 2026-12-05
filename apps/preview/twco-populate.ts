import {SQL} from "bun";
if(!Bun.env.TWCO_DATABASE_URL)throw Error("TWCO_DATABASE_URL missing");
const sql=new SQL(Bun.env.TWCO_DATABASE_URL,{max:1,connectionTimeout:10});
const batch="twco-populate-20261205-v1";
const key=(kind,n)=>batch+"-"+kind+"-"+n;
const date=(offset)=>new Date(Date.now()-offset*86400000).toISOString();
const at=(iso)=>new Date(iso).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo"});
const stages=["Recebido","Em check-up","Aguardando aprovação","Aprovado","Em manutenção","Pronto para retirada","Finalizado"];
const people=["Mariana Duarte","Rafael Monteiro","Camila Nogueira","Bruno Almeida","Patrícia Azevedo","Felipe Martins","Renata Carvalho","André Ribeiro","Luciana Prado","Gustavo Oliveira","Fernanda Lopes","Thiago Costa"];
const cars=[ [0,"Volkswagen Polo 2022",48620],[0,"Honda HR-V 2020",73100],[1,"Toyota Corolla 2021",58240],[2,"Hyundai HB20 2023",29450],[3,"Jeep Renegade 2020",84630],[4,"Chevrolet Onix 2022",51180],[5,"Fiat Argo 2021",67800],[6,"Nissan Kicks 2023",28650],[7,"Ford Ka 2019",98200],[8,"Honda Civic 2020",72190],[9,"Volkswagen T-Cross 2022",46530],[10,"Renault Duster 2021",69500],[11,"Fiat Toro 2022",61700] ];
const catalog=[
["Troca de óleo do motor","Serviço",12000],["Óleo sintético 5W30 (4 L)","Peça",22000],["Filtro de óleo","Peça",5500],["Filtro de ar","Peça",8500],["Filtro de cabine","Peça",7800],["Diagnóstico eletrônico","Serviço",15000],["Revisão preventiva","Serviço",25000],["Pastilhas de freio dianteiras","Peça",28500],["Discos de freio dianteiros (par)","Peça",48000],["Mão de obra — freios","Serviço",18000],["Fluido de freio DOT 4","Peça",6500],["Sangria do sistema de freios","Serviço",13000],["Alinhamento e balanceamento","Serviço",18000],["Velas de ignição (jogo)","Peça",24500],["Troca de velas","Serviço",9500],["Fluido de arrefecimento","Peça",12000],["Limpeza do sistema de arrefecimento","Serviço",19000],["Amortecedores dianteiros (par)","Peça",89000],["Mão de obra — suspensão","Serviço",35000],["Fluido de transmissão","Peça",48000],["Serviço de manutenção do câmbio","Serviço",35000],["Bateria 60 Ah","Peça",59000],["Teste e substituição de bateria","Serviço",8000],["Check-up geral","Serviço",18000]];
// vehicle index, stage, days ago, description, catalog indices, component, diagnostic note
const jobs=[
[0,6,102,"Revisão de 40 mil km",[0,1,2,3,4,6],"Motor","Óleo e filtros substituídos durante revisão periódica."],
[1,6,88,"Manutenção dos freios",[7,9,10,11],"Freios","Pastilhas dianteiras substituídas e fluido renovado."],
[2,6,73,"Revisão preventiva",[0,1,2,6,12],"Manutenção preventiva","Revisão e alinhamento realizados."],
[4,6,65,"Diagnóstico de falha na ignição",[5,13,14],"Ignição","Velas com desgaste; substituição realizada."],
[8,6,52,"Manutenção do arrefecimento",[15,16],"Arrefecimento","Fluido renovado e sistema inspecionado."],
[9,6,41,"Revisão de freios dianteiros",[7,8,9],"Freios","Discos e pastilhas substituídos."],
[0,6,29,"Alinhamento e balanceamento",[12],"Pneus","Desgaste irregular identificado e alinhamento corrigido."],
[6,6,20,"Troca de óleo e filtro",[0,1,2],"Motor","Manutenção periódica concluída."],
[10,6,12,"Substituição da bateria",[21,22],"Sistema elétrico","Bateria substituída após teste de capacidade."],
[11,6,8,"Revisão da suspensão",[17,18,12],"Suspensão","Amortecedores dianteiros substituídos."],
[0,0,0,"Ruído na suspensão dianteira",[],"Suspensão","Relato de ruído ao passar em irregularidades."],
[3,1,0,"Check-up geral antes de viagem",[23],"Check-up","Inspeção de freios, pneus e níveis de fluidos em andamento."],
[4,1,0,"Diagnóstico de luz de injeção",[5],"Injeção eletrônica","Verificação por scanner em andamento."],
[5,2,1,"Revisão de 50 mil km",[0,1,2,3,4,6],"Motor","Recomendação de troca de óleo e filtros."],
[7,2,1,"Orçamento de freios dianteiros",[7,8,9],"Freios","Desgaste de pastilhas e discos identificado."],
[8,3,2,"Manutenção do arrefecimento",[15,16],"Arrefecimento","Proposta aprovada para revisão do sistema."],
[9,4,2,"Manutenção de transmissão",[19,20],"Transmissão","Manutenção preventiva em execução."],
[12,4,1,"Revisão de suspensão dianteira",[17,18,12],"Suspensão","Substituição dos amortecedores em andamento."],
[6,5,2,"Troca de óleo e revisão básica",[0,1,2,6],"Motor","Serviço concluído; veículo aguardando retirada."],
[2,5,1,"Revisão de freios e alinhamento",[7,9,12],"Freios","Serviço concluído e conferido, aguardando retirada."]
];
function decode(v){for(let i=0;i<3&&typeof v==="string";i++)v=JSON.parse(v);return v}
try{
 await sql`CREATE TABLE IF NOT EXISTS twco_app_state (id integer PRIMARY KEY CHECK(id=1),revision integer NOT NULL DEFAULT 0,state jsonb NOT NULL,updated_at timestamptz NOT NULL DEFAULT now())`;
 const empty={clients:[],vehicles:[],orders:[],catalog:[],messages:[]};
 await sql`INSERT INTO twco_app_state(id,state) VALUES(1,${JSON.stringify(empty)}::jsonb) ON CONFLICT DO NOTHING`;
 const result=await sql.begin(async tx=>{
  const [row]=await tx`SELECT revision,state::text AS state FROM twco_app_state WHERE id=1 FOR UPDATE`;
  const state=decode(row?.state);
  for(const k of ["clients","vehicles","orders","catalog","messages"])if(!Array.isArray(state?.[k]))throw Error("Invalid TWCO state: "+k);
  if(state._appliedImports?.includes(batch))return {alreadyApplied:true};
  const clients=people.map((name,i)=>({id:key("client",i),name,phone:"",email:"",importBatch:batch}));
  const plates=new Set(state.vehicles.map(v=>v.plate));
  const vehicles=cars.map(([owner,model,km],i)=>{let n=i+1,plate;do{plate="ZZZ"+Math.floor(n/100)%10+"Z"+String(n%100).padStart(2,"0");n+=13;if(n>999)throw Error("No available placeholder plate")}while(plates.has(plate));plates.add(plate);return {id:key("vehicle",i),client:clients[owner].id,model,plate,km,importBatch:batch}});
  const products=catalog.map(([name,kind,cents],i)=>({id:key("catalog",i),name,kind,cents,importBatch:batch})).filter(p=>!state.catalog.some(x=>x.name===p.name&&x.kind===p.kind));
  let number=Math.max(0,...state.orders.map(o=>Number(o.number)||0));
  const orders=jobs.map(([v,stage,days,complaint,indices,component,description],i)=>{
   const createdAt=date(days),items=indices.map(j=>({description:catalog[j][0],cents:catalog[j][2]}));
   const o={id:key("order",i),number:++number,vehicle:vehicles[v].id,stage,complaint,createdAt,items,findings:stage===0?[]:[{component,description,photo:""}],events:Array.from({length:stage+1},(_,j)=>({at:at(createdAt),text:stages[j]})),importBatch:batch};
   if(stage===6){o.paid=items.reduce((n,x)=>n+x.cents,0);o.method=["Pix","Cartão de crédito","Cartão de débito"][i%3];o.events.push({at:at(createdAt),text:"Pagamento registrado"});}
   return o;
  });
  const messages=orders.filter(o=>o.stage===2||o.stage===5).map((o,i)=>{const v=vehicles.find(v=>v.id===o.vehicle),c=clients.find(c=>c.id===v.client);return {id:key("message",i),clientId:c.id,client:c.name,vehicle:v.model,text:o.stage===2?"Olá, "+c.name.split(" ")[0]+". Seu orçamento está disponível para aprovação.":"Olá, "+c.name.split(" ")[0]+". Seu veículo está pronto para retirada.",status:"Rascunho — não enviado",importBatch:batch}});
  for(const [k,arr] of Object.entries({clients,vehicles,orders,catalog:products,messages})){if(state[k].length+arr.length>3000)throw Error("Record limit exceeded");if(arr.some(a=>state[k].some(b=>a.id&&a.id===b.id)))throw Error("Import collision");state[k].push(...arr)}
  state._appliedImports=[...(Array.isArray(state._appliedImports)?state._appliedImports:[]),batch];
  const payload=JSON.stringify(state);if(payload.length>15000000)throw Error("Storage limit exceeded");
  const [saved]=await tx`UPDATE twco_app_state SET state=${payload}::jsonb,revision=revision+1,updated_at=now() WHERE id=1 RETURNING state::text AS state`;
  const verified=decode(saved.state);if(!verified._appliedImports?.includes(batch)||!orders.every(o=>verified.orders.some(x=>x.id===o.id)))throw Error("Import verification failed");
  return {clients:clients.length,vehicles:vehicles.length,orders:orders.length,finalized:orders.filter(o=>o.stage===6).length,catalog:products.length,messages:messages.length,receipts:orders.reduce((n,o)=>n+(o.paid||0),0)};
 });
 console.log("TWCO population committed",JSON.stringify(result));
}finally{await sql.close()}
