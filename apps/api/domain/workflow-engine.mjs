import {addDays,brazilToday,fmtDate,parseDate,rentalDays} from './rental-period.mjs';
const err=(m)=>Object.assign(Error(m),{status:400});
const human={id:'human',label:'Falar com atendente'};
const invalid='Não consegui identificar essa opção. Por favor, selecione uma das opções disponíveis.';
const handoff="Estamos te transferindo para um atendente, que dará continuidade ao seu atendimento.";
const defaultAvailable="Perfeito! Acabei de verificar que temos a quantidade de equipamentos solicitada disponível para locação no período informado.",defaultUnavailable="Infelizmente, não temos a quantidade solicitada para esse período. Temos apenas {disponiveis} para locação. Você gostaria de alterar o período ou a quantidade?",defaultZero="Infelizmente, não temos nenhum equipamento disponível para esse período. Você gostaria de escolher outro período de locação?",defaultUnverified="Não consegui confirmar a disponibilidade para o período solicitado no sistema.";
const retryOptions=count=>[...(count>0?[{id:'retry_quantity',label:'Alterar quantidade'}]:[]),{id:'retry_period',label:'Alterar período'},human];
const countText=n=>String(n)+' equipamento'+(n===1?'':'s');
const op=(id,label,next,category='',equipmentType='')=>({id,label,next,category,equipmentType});
const node=(id,type,title,message,extra={})=>({id,type,title,message,...extra});
export const mainWorkflow={name:'Atendimento principal',definition:{root:'welcome',invalid,nodes:[
node('welcome','menu','Mensagem inicial','Olá, bem-vindo à Guinda Silva. Para que possamos lhe ajudar, selecione a opção na qual você tem interesse.',{options:[op('rental','Locação de guindastes','cranes'),op('transport','Transporte pesado','transport'),op('talk','Falar com atendente','human')]}),
node('cranes','menu','Tipo de equipamento','Qual equipamento você procura?',{options:[op('hydraulic','Guindaste hidráulico','quantity','Hidráulico'),op('munck','Guindaste Munck','quantity','Articulado'),op('bi','Biarticulado','quantity','Biarticulado'),op('crane_help','Preciso de orientação','human')]}),
node('quantity','quantity','Quantidade','Quantos equipamentos você precisa?',{next:'period'}),
node('transport','menu','Tipo de transporte','Qual tipo de transporte pesado você procura?',{options:[op('seca12','Carreta carga seca 12 m','volume','Carreta','Carga seca 12 m'),op('seca15','Carreta carga seca 15 m','volume','Carreta','Carga seca 15 m'),op('eixos','Carreta 4 eixos','volume','Carreta','4 eixos'),op('container','Porta-contêiner','volume','Carreta','Porta-contêiner'),op('extensiva','Carreta extensiva 26 m','volume','Carreta','Extensiva 26 m'),op('prancha','Carreta prancha','volume','Carreta','Prancha'),op('transport_help','Preciso de orientação','human')]}),
node('volume','text','Carga e volume','Informe o tipo de carga, peso aproximado e dimensões ou volume, se souber.',{field:'cargo',next:'origin'}),
node('origin','text','Origem','Em qual cidade será a coleta?',{field:'origin',next:'destination'}),
node('destination','text','Destino','Qual é a cidade de destino?',{field:'destination',next:'transport_quantity'}),
node('transport_quantity','quantity','Quantidade de veículos','Quantos veículos você precisa?',{next:'period'}),
node('period','period','Período de locação','Qual será o período em que você precisa dos equipamentos? Selecione o primeiro e o último dia.',{next:'availability'}),
node('availability','check','Verificar disponibilidade','Estou verificando a disponibilidade dos equipamentos para o período solicitado.',{available:defaultAvailable,unavailable:defaultUnavailable,zero:defaultZero,unverified:defaultUnverified,next:'human'}),
node('human','human','Transferir para atendente',handoff)
]}};
const clean=(s,n=1000)=>typeof s==='string'?s.trim().slice(0,n):'';
const validId=s=>typeof s==='string'&&/^[a-zA-Z0-9_-]{1,64}$/.test(s);
const types=['menu','text','quantity','period','check','human'];
const fields=['cargo','origin','destination','city','details'];
const cats=['','Hidráulico','Articulado','Biarticulado','Carreta'];
export function normalizeWorkflow(raw){const name=clean(raw?.name,100),d=raw?.definition;if(!name||!d||!Array.isArray(d.nodes)||!d.nodes.length||d.nodes.length>60)throw err('Informe o nome e as etapas do workflow.');const ids=new Set();const nodes=d.nodes.map(n=>{if(!validId(n.id)||ids.has(n.id)||!types.includes(n.type))throw err('Etapa inválida ou duplicada.');ids.add(n.id);const title=clean(n.title,80),message=clean(n.message,900);if(!title||!message)throw err('Informe título e mensagem em todas as etapas.');const v={id:n.id,type:n.type,title,message};if(n.type==='menu'){if(!Array.isArray(n.options)||!n.options.length||n.options.length>9)throw err('Cada menu precisa de 1 a 9 opções.');const opts=new Set();v.options=n.options.map(o=>{const label=clean(o.label,24);if(!validId(o.id)||o.id==='human'||opts.has(o.id)||!label||!validId(o.next)||!cats.includes(o.category||''))throw err('Confira os botões e as próximas etapas.');opts.add(o.id);return {id:o.id,label,next:o.next,category:o.category||'',equipmentType:clean(o.equipmentType,100)};});}else if(n.type!=='human'){if(!validId(n.next))throw err('Selecione a próxima etapa de '+title+'.');v.next=n.next;if(n.type==='text'){if(!fields.includes(n.field))throw err('Selecione o dado que será coletado.');v.field=n.field;}if(n.type==='check'){for(const k of ['available','unavailable','unverified']){v[k]=clean(n[k],900);if(!v[k])throw err('Preencha as respostas de disponibilidade.');}v.zero=clean(n.zero,900)||defaultZero;}}return v;});if(!ids.has(d.root))throw err('Mensagem inicial inválida.');const map=new Map(nodes.map(n=>[n.id,n]));const visited=new Set(),visiting=new Set();function visit(id){if(!map.has(id))throw err('Há uma próxima etapa inexistente.');if(visiting.has(id))throw err('O workflow não pode ter ciclos.');if(visited.has(id))return;visiting.add(id);const n=map.get(id);for(const to of n.type==='menu'?n.options.map(o=>o.next):n.next?[n.next]:[])visit(to);visiting.delete(id);visited.add(id);}visit(d.root);if(visited.size!==nodes.length)throw err('Há etapas sem ligação com a mensagem inicial.');return {name,definition:{root:d.root,invalid:clean(d.invalid,600)||invalid,nodes}};}
const choices=(base,end=false)=>[...(end?[0,1,2,3,4,6,9]:[0,1,2,3,4,5,6]).map(n=>{const k=addDays(base,n);return {id:'date_'+k.replaceAll('-','_'),label:fmtDate(k)};}),{id:'other_date',label:'Outra data'},human];
const quantities=[1,2,3,4,5].map(n=>({id:'qty_'+n,label:n+' equipamento'+(n===1?'':'s')}));
export async function advanceWorkflow(def,state,input,availability,today=brazilToday()){
 const map=new Map(def.nodes.map(n=>[n.id,n]));let s={...(state||{})};const choice=String(input||'').trim(),lower=choice.toLowerCase();
 if(s.step==='human')return {state:s};
 const humanReply=(message=handoff)=>({state:{...s,step:'human'},reply:{text:message},handoff:true});
 async function enter(id,prefix=''){const n=map.get(id);if(!n)return humanReply();s={...s,node:id,step:n.type==='period'?'start':n.type};if(n.type==='quantity')s.quantityNode=n.id;if(n.type==='period')s.periodNode=n.id;const text=prefix?prefix+'\n\n'+n.message:n.message;
 if(n.type==='human')return humanReply(text.replaceAll("Estamos encaminhando você ao setor de compras para dar continuidade ao atendimento.",handoff));
 if(n.type==='check'){let a={confirmed:false,count:0,equipment_ids:[]};if(s.start&&s.end&&s.category&&s.quantity)try{const actual=await availability(s);if(actual?.confirmed===true&&Number.isInteger(actual.count)&&actual.count>=0)a=actual;else if(actual?.reason)a.reason=actual.reason;}catch(error){a.reason='query_failed';console.warn('Workflow availability query failed',error?.code||error?.status||'internal');}s.availability=a;
 if(!a.confirmed)return enter(n.next,n.unverified==="Recebemos sua solicitação. Nossa equipe precisa confirmar a disponibilidade."?defaultUnverified:n.unverified||defaultUnverified);
 if(a.count>=s.quantity)return enter(n.next,n.available==="Temos equipamentos disponíveis para o período solicitado. A escolha técnica e a reserva serão confirmadas pelo atendente."?defaultAvailable:n.available||defaultAvailable);
 const template=a.count===0?n.zero||defaultZero:n.unavailable==="Não encontramos a quantidade solicitada disponível durante todo o período. Nossa equipe poderá verificar alternativas."?defaultUnavailable:n.unavailable||defaultUnavailable;
 const message=template.includes('{disponiveis}')?template.replaceAll('{disponiveis}',countText(a.count)):a.count>0?template+' Temos '+countText(a.count)+' para locação nesse período.':template;
 s.step='availability_retry';return {state:s,reply:{text:message,options:retryOptions(a.count)}};}
 if(n.type==='menu')return {state:s,reply:{text,options:n.options.map(o=>({id:o.id,label:o.label}))}};
 if(n.type==='quantity')return {state:s,reply:{text,options:[...quantities,{id:'other_qty',label:'Outra quantidade'},human]}};
 if(n.type==='period')return {state:s,reply:{text,calendar:true,options:choices(today)}};
 return {state:s,reply:{text,options:[human]}};}
 if(!s.node)return enter(def.root);
 if(choice==='human'||lower==='falar com atendente')return humanReply();
 const n=map.get(s.node);if(!n)return humanReply();
 if(s.step==='availability_retry'){
 const count=s.availability?.count||0,qtyNode=map.get(s.quantityNode)||def.nodes.find(x=>x.type==='quantity'&&x.id===(s.category==='Carreta'?'transport_quantity':'quantity'))||def.nodes.find(x=>x.type==='quantity'),periodNode=map.get(s.periodNode)||def.nodes.find(x=>x.type==='period'&&x.next===n.id);
 if((choice==='retry_quantity'||lower==='alterar quantidade')&&count>0&&qtyNode){s.retryCheck=n.id;return enter(qtyNode.id);}
 if((choice==='retry_period'||lower==='alterar período'||lower==='alterar periodo')&&periodNode){delete s.start;delete s.end;delete s.days;delete s.availability;delete s.retryCheck;return enter(periodNode.id);}
 return {state:s,reply:{text:'Escolha como deseja continuar.',options:retryOptions(count)}};
 }
 if(n.type==='menu'){const o=n.options.find(o=>o.id===choice||o.label.toLowerCase()===lower);if(!o)return {state:s,reply:{text:def.invalid,options:n.options.map(o=>({id:o.id,label:o.label}))}};if(o.category)s.category=o.category;if(o.equipmentType)s.equipmentType=o.equipmentType;return enter(o.next);}
 if(n.type==='quantity'){if(choice==='other_qty')return {state:s,reply:{text:'Informe a quantidade de equipamentos.'}};const m=choice.match(/^qty_(\d+)$/)||choice.match(/^(\d+)(?: equipamentos?)?$/),qty=Number(m?.[1]);if(!Number.isInteger(qty)||qty<1||qty>100)return {state:s,reply:{text:def.invalid,options:[...quantities,{id:'other_qty',label:'Outra quantidade'},human]}};s.quantity=qty;if(s.retryCheck){const check=s.retryCheck;delete s.retryCheck;return enter(check);}return enter(n.next);}
 if(n.type==='text'){if(!choice||choice.length>1000)return {state:s,reply:{text:def.invalid}};s[n.field]=choice;return enter(n.next);}
 if(n.type==='period'){const complete=async(a,b)=>{s.start=a;s.end=b;s.days=rentalDays(a,b);return enter(n.next);};if(choice==='choose_list')return {state:s,reply:{text:'Qual será a data de início?',options:choices(today)}};if(choice==='other_date')return {state:s,reply:{text:'Informe a data no formato DD/MM/AAAA.'}};if(s.step==='start'&&choice.startsWith('range_')){const m=choice.match(/^range_(\d{4}-\d{2}-\d{2})_(\d{4}-\d{2}-\d{2})$/),a=m&&parseDate(m[1]),b=m&&parseDate(m[2]);if(a&&b&&a>=today&&b>=a&&b<=addDays(a,365))return complete(a,b);return {state:s,reply:{text:def.invalid,calendar:true,options:choices(today)}};}const k=parseDate(choice),min=s.step==='end'?s.start:today;if(!k||k<min||k>addDays(min,365))return {state:s,reply:{text:def.invalid,options:choices(min,s.step==='end')}};if(s.step==='end')return complete(s.start,k);s.start=k;s.step='end';return {state:s,reply:{text:'Qual será o último dia? A data final está incluída nas diárias.',options:choices(k,true)}};}
 return humanReply();
}
