const DAY=86400000;
function dateKey(v){return typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v?v:null;}
function rentalDays(start,end){if(!dateKey(start)||!dateKey(end)||start>end)throw Object.assign(Error('Informe um período válido'),{status:400});const n=(Date.parse(end)-Date.parse(start))/DAY+1;if(n>366)throw Object.assign(Error('Período máximo de 366 dias'),{status:400});return n;}
function addDays(key,n){return new Date(Date.parse(key)+n*DAY).toISOString().slice(0,10);}
function brazilToday(){return new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());}
function parseDate(text){const raw=String(text||'').trim();if(raw.startsWith('date_'))return dateKey(raw.slice(5).replaceAll('_','-'));const m=raw.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);return dateKey(m?m[3]+'-'+m[2]+'-'+m[1]:raw);}
const fmtDate=k=>k.split('-').reverse().join('/');
const rentalMultiplier=(item,start,end)=>item.unit==='Diária'&&start&&end?rentalDays(start,end):1;


const err=(m)=>Object.assign(Error(m),{status:400});
const human={id:'human',label:'Falar com atendente'};
const invalid='Não consegui identificar essa opção. Por favor, selecione uma das opções disponíveis.';
const handoff="Estamos te transferindo para um atendente, que dará continuidade ao seu atendimento.";
const defaultAvailable="Perfeito! Acabei de verificar que temos a quantidade de veículos solicitada disponível para atendimento no período informado.",defaultUnavailable="Infelizmente, não temos a quantidade solicitada para esse período. Temos apenas {disponiveis} para atendimento. Você gostaria de alterar o período ou a quantidade?",defaultZero="Infelizmente, não temos nenhum veículo disponível para esse período. Você gostaria de escolher outro período de atendimento?",defaultUnverified="Não consegui confirmar a disponibilidade para o período solicitado no sistema.";
const retryOptions=count=>[...(count>0?[{id:'retry_quantity',label:'Alterar quantidade'}]:[]),{id:'retry_period',label:'Alterar período'},human];
const countText=n=>String(n)+' veículo'+(n===1?'':'s');
const op=(id,label,next,category='',equipmentType='')=>({id,label,next,category,equipmentType});
const node=(id,type,title,message,extra={})=>({id,type,title,message,...extra});

export const mainWorkflow={
  "name": "Atendimento principal",
  "definition": {
    "root": "welcome",
    "invalid": "Não consegui identificar a opção. Selecione um botão ou digite o número correspondente. Se preferir, escreva falar com atendente.",
    "nodes": [
      {
        "id": "welcome",
        "type": "menu",
        "title": "Mensagem inicial",
        "message": "Olá, tudo bem? Somos a {unidade}. Para agilizar seu atendimento, conte-me o que você precisa hoje.",
        "options": [
          {
            "id": "review",
            "label": "Revisão e manutenção",
            "next": "maintenance",
            "category": "Revisão",
            "equipmentType": ""
          },
          {
            "id": "fault",
            "label": "Problema no veículo",
            "next": "symptoms",
            "category": "Diagnóstico",
            "equipmentType": ""
          },
          {
            "id": "talk",
            "label": "Falar com atendente",
            "next": "direct",
            "category": "",
            "equipmentType": ""
          },
          {
            "id": "existing",
            "label": "Veículo na oficina",
            "next": "existing_reason",
            "category": "Outros",
            "equipmentType": ""
          }
        ]
      },
      {
        "id": "maintenance",
        "type": "menu",
        "title": "Serviço de interesse",
        "message": "Claro! Qual serviço você está procurando?",
        "options": [
          {
            "id": "oil",
            "label": "Troca de óleo e filtros",
            "next": "service_action",
            "category": "Manutenção",
            "equipmentType": "Troca de óleo e filtros"
          },
          {
            "id": "general",
            "label": "Revisão completa",
            "next": "service_action",
            "category": "Manutenção",
            "equipmentType": "Revisão completa"
          },
          {
            "id": "brake",
            "label": "Freios",
            "next": "service_action",
            "category": "Manutenção",
            "equipmentType": "Freios"
          },
          {
            "id": "suspension",
            "label": "Suspensão e direção",
            "next": "service_action",
            "category": "Manutenção",
            "equipmentType": "Suspensão e direção"
          },
          {
            "id": "tires",
            "label": "Alinhamento / pneus",
            "next": "service_action",
            "category": "Manutenção",
            "equipmentType": "Alinhamento / pneus"
          },
          {
            "id": "transmission",
            "label": "Câmbio",
            "next": "service_action",
            "category": "Manutenção",
            "equipmentType": "Câmbio"
          },
          {
            "id": "belt",
            "label": "Correias",
            "next": "service_action",
            "category": "Manutenção",
            "equipmentType": "Correias"
          },
          {
            "id": "other",
            "label": "Outro serviço",
            "next": "service_detail",
            "category": "Manutenção",
            "equipmentType": "Outro serviço"
          }
        ]
      },
      {
        "id": "service_detail",
        "type": "text",
        "title": "Outro serviço",
        "message": "Qual serviço você precisa? Pode escrever com suas palavras.",
        "field": "service",
        "next": "service_action"
      },
      {
        "id": "service_action",
        "type": "menu",
        "title": "Objetivo do atendimento",
        "message": "Entendi! O que você gostaria de fazer?",
        "options": [
          {
            "id": "quote",
            "label": "Solicitar orçamento",
            "next": "quote_vehicle",
            "category": "",
            "equipmentType": ""
          },
          {
            "id": "book",
            "label": "Agendar o serviço",
            "next": "vehicle",
            "category": "",
            "equipmentType": ""
          },
          {
            "id": "question",
            "label": "Tirar uma dúvida",
            "next": "question_detail",
            "category": "",
            "equipmentType": ""
          }
        ]
      },
      {
        "id": "question_detail",
        "type": "text",
        "title": "Dúvida do cliente",
        "message": "Pode me contar qual é a sua dúvida?",
        "field": "details",
        "next": "vehicle"
      },
      {
        "id": "symptoms",
        "type": "menu",
        "title": "Tipo de problema",
        "message": "Entendi. Qual destas opções se aproxima mais do problema que você percebeu?",
        "options": [
          {
            "id": "noise",
            "label": "Barulho ou vibração",
            "next": "noise_detail",
            "category": "Diagnóstico",
            "equipmentType": "Barulho ou vibração"
          },
          {
            "id": "warning",
            "label": "Luz no painel",
            "next": "warning_detail",
            "category": "Diagnóstico",
            "equipmentType": "Luz no painel"
          },
          {
            "id": "start",
            "label": "Motor falha / não liga",
            "next": "start_detail",
            "category": "Diagnóstico",
            "equipmentType": "Motor falha / não liga"
          },
          {
            "id": "leak",
            "label": "Vazamento",
            "next": "leak_detail",
            "category": "Diagnóstico",
            "equipmentType": "Vazamento"
          },
          {
            "id": "hot",
            "label": "Superaquecimento",
            "next": "hot_detail",
            "category": "Diagnóstico",
            "equipmentType": "Superaquecimento"
          },
          {
            "id": "brakes",
            "label": "Freios / direção",
            "next": "brakes_detail",
            "category": "Diagnóstico",
            "equipmentType": "Freios / direção"
          },
          {
            "id": "gear",
            "label": "Problema no câmbio",
            "next": "gear_detail",
            "category": "Diagnóstico",
            "equipmentType": "Problema no câmbio"
          },
          {
            "id": "otherfault",
            "label": "Outro problema",
            "next": "problem",
            "category": "Diagnóstico",
            "equipmentType": "Outro problema"
          }
        ]
      },
      {
        "id": "noise_detail",
        "type": "menu",
        "title": "Quando ocorre o barulho?",
        "message": "Em qual situação você percebe o barulho ou a vibração?",
        "options": [
          {
            "id": "braking",
            "label": "Ao frear",
            "next": "problem",
            "category": "",
            "equipmentType": ""
          },
          {
            "id": "accelerating",
            "label": "Ao acelerar",
            "next": "problem",
            "category": "",
            "equipmentType": ""
          },
          {
            "id": "bumps",
            "label": "Em buracos / lombadas",
            "next": "problem",
            "category": "",
            "equipmentType": ""
          },
          {
            "id": "turning",
            "label": "Ao virar o volante",
            "next": "problem",
            "category": "",
            "equipmentType": ""
          },
          {
            "id": "constant",
            "label": "Durante a condução",
            "next": "problem",
            "category": "",
            "equipmentType": ""
          },
          {
            "id": "unknown",
            "label": "Não sei identificar",
            "next": "problem",
            "category": "",
            "equipmentType": ""
          }
        ]
      },
      {
        "id": "warning_detail",
        "type": "menu",
        "title": "Luz de alerta",
        "message": "Você consegue identificar qual luz acendeu no painel? Se for um alerta vermelho, de óleo, freios ou temperatura, pare em local seguro e não continue dirigindo.",
        "options": [
          {
            "id": "engine",
            "label": "Injeção / motor",
            "next": "problem",
            "category": "",
            "equipmentType": ""
          },
          {
            "id": "oil",
            "label": "Óleo",
            "next": "risk_problem",
            "category": "",
            "equipmentType": ""
          },
          {
            "id": "temp",
            "label": "Temperatura",
            "next": "risk_problem",
            "category": "",
            "equipmentType": ""
          },
          {
            "id": "battery",
            "label": "Bateria",
            "next": "problem",
            "category": "",
            "equipmentType": ""
          },
          {
            "id": "brake",
            "label": "Freios",
            "next": "risk_problem",
            "category": "",
            "equipmentType": ""
          },
          {
            "id": "unknown",
            "label": "Outra / não sei",
            "next": "problem",
            "category": "",
            "equipmentType": ""
          }
        ]
      },
      {
        "id": "start_detail",
        "type": "menu",
        "title": "Comportamento do motor",
        "message": "O que acontece com o motor?",
        "options": [
          {
            "id": "dead",
            "label": "Não dá partida",
            "next": "problem",
            "category": "",
            "equipmentType": ""
          },
          {
            "id": "cranks",
            "label": "Gira, mas não pega",
            "next": "problem",
            "category": "",
            "equipmentType": ""
          },
          {
            "id": "dies",
            "label": "Liga e desliga",
            "next": "problem",
            "category": "",
            "equipmentType": ""
          },
          {
            "id": "power",
            "label": "Falha / perde força",
            "next": "problem",
            "category": "",
            "equipmentType": ""
          },
          {
            "id": "unknown",
            "label": "Outro / não sei",
            "next": "problem",
            "category": "",
            "equipmentType": ""
          }
        ]
      },
      {
        "id": "leak_detail",
        "type": "menu",
        "title": "Tipo de vazamento",
        "message": "Você percebeu qual líquido está vazando? Se houver cheiro de combustível, não ligue o veículo.",
        "options": [
          {
            "id": "oil",
            "label": "Óleo",
            "next": "problem",
            "category": "",
            "equipmentType": ""
          },
          {
            "id": "coolant",
            "label": "Líquido de arrefecimento",
            "next": "risk_problem",
            "category": "",
            "equipmentType": ""
          },
          {
            "id": "fuel",
            "label": "Combustível",
            "next": "risk_problem",
            "category": "",
            "equipmentType": ""
          },
          {
            "id": "water",
            "label": "Água",
            "next": "problem",
            "category": "",
            "equipmentType": ""
          },
          {
            "id": "unknown",
            "label": "Não sei identificar",
            "next": "problem",
            "category": "",
            "equipmentType": ""
          }
        ]
      },
      {
        "id": "hot_detail",
        "type": "menu",
        "title": "Sinais de aquecimento",
        "message": "O que você percebeu? Se houver superaquecimento, pare em local seguro, desligue o motor e não abra o reservatório quente.",
        "options": [
          {
            "id": "temp",
            "label": "Temperatura subiu",
            "next": "risk_problem",
            "category": "",
            "equipmentType": ""
          },
          {
            "id": "steam",
            "label": "Vapor / fumaça",
            "next": "risk_problem",
            "category": "",
            "equipmentType": ""
          },
          {
            "id": "coolant",
            "label": "Perda de líquido",
            "next": "risk_problem",
            "category": "",
            "equipmentType": ""
          },
          {
            "id": "unknown",
            "label": "Outro / não sei",
            "next": "risk_problem",
            "category": "",
            "equipmentType": ""
          }
        ]
      },
      {
        "id": "brakes_detail",
        "type": "menu",
        "title": "Sintomas de freios ou direção",
        "message": "Qual situação você percebeu? Se houver falha nos freios ou na direção, não continue dirigindo.",
        "options": [
          {
            "id": "noise",
            "label": "Barulho ao frear",
            "next": "problem",
            "category": "",
            "equipmentType": ""
          },
          {
            "id": "pedal",
            "label": "Pedal baixo / duro",
            "next": "risk_problem",
            "category": "",
            "equipmentType": ""
          },
          {
            "id": "weak",
            "label": "Freio perdeu eficiência",
            "next": "risk_problem",
            "category": "",
            "equipmentType": ""
          },
          {
            "id": "steering",
            "label": "Direção pesada / falha",
            "next": "risk_problem",
            "category": "",
            "equipmentType": ""
          },
          {
            "id": "pull",
            "label": "Carro puxa para o lado",
            "next": "problem",
            "category": "",
            "equipmentType": ""
          },
          {
            "id": "unknown",
            "label": "Outro / não sei",
            "next": "problem",
            "category": "",
            "equipmentType": ""
          }
        ]
      },
      {
        "id": "gear_detail",
        "type": "menu",
        "title": "Sintomas do câmbio",
        "message": "O que está acontecendo com o câmbio?",
        "options": [
          {
            "id": "jerk",
            "label": "Trancos nas trocas",
            "next": "problem",
            "category": "",
            "equipmentType": ""
          },
          {
            "id": "delay",
            "label": "Demora para engatar",
            "next": "problem",
            "category": "",
            "equipmentType": ""
          },
          {
            "id": "slip",
            "label": "Patina / perde força",
            "next": "problem",
            "category": "",
            "equipmentType": ""
          },
          {
            "id": "noengage",
            "label": "Não engata marcha",
            "next": "risk_problem",
            "category": "",
            "equipmentType": ""
          },
          {
            "id": "unknown",
            "label": "Outro / não sei",
            "next": "problem",
            "category": "",
            "equipmentType": ""
          }
        ]
      },
      {
        "id": "problem",
        "type": "text",
        "title": "Relato do cliente",
        "message": "Obrigado! Me conte com suas palavras o que está acontecendo. Se souber, diga quando começou.",
        "field": "details",
        "next": "vehicle"
      },
      {
        "id": "risk_problem",
        "type": "text",
        "title": "Relato · segurança",
        "message": "Por segurança, não utilize o veículo se houver risco. Me conte o que aconteceu e quando começou, para que nossa equipe possa orientar você.",
        "field": "details",
        "next": "risk_vehicle"
      },
      {
        "id": "risk_vehicle",
        "type": "text",
        "title": "Identificação do veículo",
        "message": "Qual é o modelo e o ano do veículo? Se souber, envie também a placa.",
        "field": "cargo",
        "next": "urgent"
      },
      {
        "id": "vehicle",
        "type": "text",
        "title": "Identificação do veículo",
        "message": "Qual é o modelo e o ano do seu veículo? Se souber, envie também a placa. Exemplo: Polo 2022, ABC1D23.",
        "field": "cargo",
        "next": "human"
      },
      {
        "id": "existing_reason",
        "type": "menu",
        "title": "Veículo na oficina",
        "message": "Claro! O que você gostaria de saber sobre seu veículo?",
        "options": [
          {
            "id": "progress",
            "label": "Andamento do serviço",
            "next": "existing_vehicle",
            "category": "",
            "equipmentType": ""
          },
          {
            "id": "approval",
            "label": "Orçamento / aprovação",
            "next": "existing_vehicle",
            "category": "",
            "equipmentType": ""
          },
          {
            "id": "pickup",
            "label": "Previsão de retirada",
            "next": "existing_vehicle",
            "category": "",
            "equipmentType": ""
          },
          {
            "id": "otherexisting",
            "label": "Outro assunto",
            "next": "existing_details",
            "category": "",
            "equipmentType": ""
          }
        ]
      },
      {
        "id": "existing_details",
        "type": "text",
        "title": "Outro assunto",
        "message": "Pode me contar o que você precisa saber?",
        "field": "details",
        "next": "existing_vehicle"
      },
      {
        "id": "existing_vehicle",
        "type": "text",
        "title": "Identificação do veículo",
        "message": "Informe o modelo e, se souber, a placa do veículo que está na oficina.",
        "field": "cargo",
        "next": "human"
      },
      {
        "id": "direct",
        "type": "human",
        "title": "Atendimento humano",
        "message": "Claro! Vou encaminhar sua conversa para um de nossos atendentes."
      },
      {
        "id": "urgent",
        "type": "human",
        "title": "Transferência prioritária",
        "message": "Obrigado pelas informações. Vou encaminhar seu relato para nossa equipe avaliar a situação com prioridade. Não conduza o veículo se não for seguro."
      },
      {
        "id": "human",
        "type": "human",
        "title": "Transferir para atendente",
        "message": "Perfeito, obrigado! Já organizei suas informações e vou encaminhar para nossa equipe dar continuidade ao atendimento."
      },
      {
        "id": "quote_vehicle",
        "type": "text",
        "title": "Veículo para orçamento",
        "message": "Qual é o modelo e o ano do seu veículo? Se souber, envie também a placa. Exemplo: Polo 2022, ABC1D23.\n\nApós receber essas informações, nossa atendente realizará o seu orçamento.",
        "field": "cargo",
        "next": "quote_human"
      },
      {
        "id": "quote_human",
        "type": "human",
        "title": "Encaminhar orçamento",
        "message": "Perfeito, obrigado! Encaminhei as informações para nossa atendente, que dará continuidade ao seu orçamento."
      }
    ]
  }
};
export function summarizeWorkflow(def,state){
 const s=state||{},answers=Array.isArray(s.answers)?s.answers:[],find=id=>answers.find(x=>x.node===id),label=id=>find(id)?.answer||'';
 const refinements=['noise_detail','warning_detail','start_detail','leak_detail','hot_detail','brakes_detail','gear_detail'].map(label).filter(Boolean);
 const risk=answers.some(a=>a.node==='risk_problem'||a.node==='risk_vehicle')||['risk_problem','risk_vehicle','urgent'].includes(s.node);
 const notes=[label('service_action'),...refinements,s.details||'',risk?'Atenção: relato indica possível risco de segurança.':''].filter(Boolean);
 const problem=[...new Set(notes)].join(' · ');
 return {intent:label('welcome')||s.category||'',service:s.service||label('maintenance')||label('symptoms')||label('existing_reason')||s.equipmentType||'',problem:problem||((label('welcome')==='Falar com atendente'&&s.firstMessage&&!/^(oi|olá|ola|bom dia|boa tarde|boa noite)[!. ]*$/i.test(s.firstMessage))?s.firstMessage:''),vehicle:s.cargo||'',priority:risk?'Atenção prioritária':'',answers,stage:s.step==='human'?'handoff':s.node?'collecting':'waiting'};
}
const clean=(s,n=1000)=>typeof s==='string'?s.trim().slice(0,n):'';
const validId=s=>typeof s==='string'&&/^[a-zA-Z0-9_-]{1,64}$/.test(s);
const types=['menu','text','quantity','period','check','human'];
const fields=['cargo','origin','destination','city','details','service','preferredTime'];
const cats=['','Revisão','Diagnóstico','Manutenção','Outros'];
export function normalizeWorkflow(raw){const name=clean(raw?.name,100),d=raw?.definition;if(!name||!d||!Array.isArray(d.nodes)||!d.nodes.length||d.nodes.length>60)throw err('Informe o nome e as etapas do workflow.');const ids=new Set();const nodes=d.nodes.map(n=>{if(!validId(n.id)||ids.has(n.id)||!types.includes(n.type))throw err('Etapa inválida ou duplicada.');ids.add(n.id);const title=clean(n.title,80),message=clean(n.message,900);if(!title||!message)throw err('Informe título e mensagem em todas as etapas.');const v={id:n.id,type:n.type,title,message};if(n.type==='menu'){if(!Array.isArray(n.options)||!n.options.length||n.options.length>9)throw err('Cada menu precisa de 1 a 9 opções.');const opts=new Set();v.options=n.options.map(o=>{const label=clean(o.label,24);if(!validId(o.id)||o.id==='human'||opts.has(o.id)||!label||!validId(o.next)||!cats.includes(o.category||''))throw err('Confira os botões e as próximas etapas.');opts.add(o.id);return {id:o.id,label,next:o.next,category:o.category||'',equipmentType:clean(o.equipmentType,100)};});}else if(n.type!=='human'){if(!validId(n.next))throw err('Selecione a próxima etapa de '+title+'.');v.next=n.next;if(n.type==='text'){if(!fields.includes(n.field))throw err('Selecione o dado que será coletado.');v.field=n.field;}if(n.type==='check'){for(const k of ['available','unavailable','unverified']){v[k]=clean(n[k],900);if(!v[k])throw err('Preencha as respostas de disponibilidade.');}v.zero=clean(n.zero,900)||defaultZero;}}return v;});if(!ids.has(d.root))throw err('Mensagem inicial inválida.');const map=new Map(nodes.map(n=>[n.id,n]));const visited=new Set(),visiting=new Set();function visit(id){if(!map.has(id))throw err('Há uma próxima etapa inexistente.');if(visiting.has(id))throw err('O workflow não pode ter ciclos.');if(visited.has(id))return;visiting.add(id);const n=map.get(id);for(const to of n.type==='menu'?n.options.map(o=>o.next):n.next?[n.next]:[])visit(to);visiting.delete(id);visited.add(id);}visit(d.root);if(visited.size!==nodes.length)throw err('Há etapas sem ligação com a mensagem inicial.');return {name,definition:{root:d.root,invalid:clean(d.invalid,600)||invalid,nodes}};}
const choices=(base,end=false)=>[...(end?[0,1,2,3,4,6,9]:[0,1,2,3,4,5,6]).map(n=>{const k=addDays(base,n);return {id:'date_'+k.replaceAll('-','_'),label:fmtDate(k)};}),{id:'other_date',label:'Outra data'},human];
const quantities=[1,2,3,4,5].map(n=>({id:'qty_'+n,label:n+' veículo'+(n===1?'':'s')}));
export async function advanceWorkflow(def,state,input,availability,today=brazilToday(),unit='twco'){
 const map=new Map(def.nodes.map(n=>[n.id,n]));let s={...(state||{})};const choice=String(input||'').trim(),lower=choice.toLowerCase();
 if(s.step==='human')return {state:s};
 const record=(n,answer)=>{const answers=Array.isArray(s.answers)?s.answers.filter(x=>x&&x.node!==n.id).slice(-59):[];s.answers=[...answers,{node:n.id,title:n.title,answer:String(answer).slice(0,1000)}];};
 const humanReply=(message=handoff)=>({state:{...s,step:'human'},reply:{text:message},handoff:true});
 async function enter(id,prefix=''){const n=map.get(id);if(!n)return humanReply();s={...s,node:id,step:n.type==='period'?'start':n.type};if(n.type==='quantity')s.quantityNode=n.id;if(n.type==='period')s.periodNode=n.id;const message=n.message.replaceAll('{unidade}',unit==='twi'?'TWI':'TW&CO');const text=prefix?prefix+'\n\n'+message:message;
 if(n.type==='human')return humanReply(text.replaceAll("Estamos encaminhando você ao setor de compras para dar continuidade ao atendimento.",handoff));
 if(n.type==='check'){let a={confirmed:false,count:0,equipment_ids:[]};if(s.start&&s.end&&s.category&&s.quantity)try{const actual=await availability(s);if(actual?.confirmed===true&&Number.isInteger(actual.count)&&actual.count>=0)a=actual;else if(actual?.reason)a.reason=actual.reason;}catch(error){a.reason='query_failed';console.warn('Workflow availability query failed',error?.code||error?.status||'internal');}s.availability=a;
 if(!a.confirmed)return enter(n.next,n.unverified==="Recebemos sua solicitação. Nossa equipe precisa confirmar a disponibilidade."?defaultUnverified:n.unverified||defaultUnverified);
 if(a.count>=s.quantity)return enter(n.next,n.available==="Temos veículos disponíveis para o período solicitado. A escolha técnica e a reserva serão confirmadas pelo atendente."?defaultAvailable:n.available||defaultAvailable);
 const template=a.count===0?n.zero||defaultZero:n.unavailable==="Não encontramos a quantidade solicitada disponível durante todo o período. Nossa equipe poderá verificar alternativas."?defaultUnavailable:n.unavailable||defaultUnavailable;
 const message=template.includes('{disponiveis}')?template.replaceAll('{disponiveis}',countText(a.count)):a.count>0?template+' Temos '+countText(a.count)+' para atendimento nesse período.':template;
 s.step='availability_retry';return {state:s,reply:{text:message,options:retryOptions(a.count)}};}
 if(n.type==='menu')return {state:s,reply:{text,options:n.options.map(o=>({id:o.id,label:o.label}))}};
 if(n.type==='quantity')return {state:s,reply:{text,options:[...quantities,{id:'other_qty',label:'Outra quantidade'},human]}};
 if(n.type==='period')return {state:s,reply:{text,calendar:true,options:choices(today)}};
 if(n.type==='text')return {state:s,reply:{text}};
 return {state:s,reply:{text,options:[human]}};}
 if(!s.node){if(choice)s.firstMessage=choice.slice(0,1000);return enter(def.root);}
 if(choice==='human'||lower==='falar com atendente'){if(!s.category){s.category='Falar com atendente';const root=map.get(def.root);if(root)record(root,'Falar com atendente');}return humanReply();}
 const n=map.get(s.node);if(!n)return humanReply();
 if(s.step==='availability_retry'){
 const count=s.availability?.count||0,qtyNode=map.get(s.quantityNode)||def.nodes.find(x=>x.type==='quantity'&&x.id===(s.category==='Carreta'?'transport_quantity':'quantity'))||def.nodes.find(x=>x.type==='quantity'),periodNode=map.get(s.periodNode)||def.nodes.find(x=>x.type==='period'&&x.next===n.id);
 if((choice==='retry_quantity'||lower==='alterar quantidade')&&count>0&&qtyNode){s.retryCheck=n.id;return enter(qtyNode.id);}
 if((choice==='retry_period'||lower==='alterar período'||lower==='alterar periodo')&&periodNode){delete s.start;delete s.end;delete s.days;delete s.availability;delete s.retryCheck;return enter(periodNode.id);}
 return {state:s,reply:{text:'Escolha como deseja continuar.',options:retryOptions(count)}};
 }
 if(n.type==='menu'){const o=n.options.find(o=>o.id===choice||o.label.toLowerCase()===lower)||(/^[1-9]$/.test(choice)?n.options[Number(choice)-1]:null);if(!o)return {state:s,reply:{text:def.invalid,options:n.options.map(o=>({id:o.id,label:o.label}))}};record(n,o.label);if(o.category)s.category=o.category;if(o.equipmentType)s.equipmentType=o.equipmentType;return enter(o.next);}
 if(n.type==='quantity'){if(choice==='other_qty')return {state:s,reply:{text:'Informe a quantidade de veículos.'}};const m=choice.match(/^qty_(\d+)$/)||choice.match(/^(\d+)(?: veículos?)?$/),qty=Number(m?.[1]);if(!Number.isInteger(qty)||qty<1||qty>100)return {state:s,reply:{text:def.invalid,options:[...quantities,{id:'other_qty',label:'Outra quantidade'},human]}};s.quantity=qty;if(s.retryCheck){const check=s.retryCheck;delete s.retryCheck;return enter(check);}return enter(n.next);}
 if(n.type==='text'){if(!choice||choice.length>1000)return {state:s,reply:{text:def.invalid}};s[n.field]=choice;record(n,choice);return enter(n.next);}
 if(n.type==='period'){const complete=async(a,b)=>{s.start=a;s.end=b;s.days=rentalDays(a,b);return enter(n.next);};if(choice==='choose_list')return {state:s,reply:{text:'Qual será a data de início?',options:choices(today)}};if(choice==='other_date')return {state:s,reply:{text:'Informe a data no formato DD/MM/AAAA.'}};if(s.step==='start'&&choice.startsWith('range_')){const m=choice.match(/^range_(\d{4}-\d{2}-\d{2})_(\d{4}-\d{2}-\d{2})$/),a=m&&parseDate(m[1]),b=m&&parseDate(m[2]);if(a&&b&&a>=today&&b>=a&&b<=addDays(a,365))return complete(a,b);return {state:s,reply:{text:def.invalid,calendar:true,options:choices(today)}};}const k=parseDate(choice),min=s.step==='end'?s.start:today;if(!k||k<min||k>addDays(min,365))return {state:s,reply:{text:def.invalid,options:choices(min,s.step==='end')}};if(s.step==='end')return complete(s.start,k);s.start=k;s.step='end';return {state:s,reply:{text:'Qual será o último dia? A data final está incluída nas datas.',options:choices(k,true)}};}
 return humanReply();
}
