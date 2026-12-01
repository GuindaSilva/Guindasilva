import {addDays,brazilToday,fmtDate,parseDate,rentalDays} from './rental-period.mjs';
const human={id:'human',label:'Falar com atendente'};
export const categories=[{id:'cat_hydraulic',label:'Guindaste',category:'Hidráulico'},{id:'cat_munck',label:'Munck',category:'Articulado'},{id:'cat_bi',label:'Biarticulado',category:'Biarticulado'},{id:'cat_transport',label:'Transporte pesado',category:'Carreta'}];
export const menu={text:'Olá, tudo bem? Aqui é da Guindasilva. Selecione a opção de seu interesse.',options:[...categories,human]};
const buttonDates=(base,end=false)=>{const n=end?[0,1,2,3,4,6,9]:[0,1,2,3,4,5,6];return [...n.map(i=>{const k=addDays(base,i);return {id:'date_'+k.replaceAll('-','_'),label:fmtDate(k)};}),{id:'other_date',label:'Outra data'},human];};
const counts=[1,2,3,4,5].map(n=>({id:'qty_'+n,label:String(n)+' equipamento'+(n===1?'':'s')}));
export const quantityMenu={text:'Quantos equipamentos você precisa?',options:[...counts,{id:'other_qty',label:'Outra quantidade'},human]};
const handoff=(s,text)=>({state:{...s,step:'human'},reply:{text},handoff:true});
async function completeRental(s,start,end,availability){const next={...s,start,end,days:rentalDays(start,end)};const a=await availability(next);next.availability=a;const detail=fmtDate(next.start)+' a '+fmtDate(next.end)+' ('+next.days+' diárias), '+next.quantity+' equipamento(s). ';const text=a.confirmed?(a.count>=next.quantity?'Verificamos a agenda: temos equipamentos disponíveis para '+detail+'A escolha técnica e a reserva serão confirmadas pelo atendente. ':'A agenda não possui a quantidade solicitada para todo o período. '):'Recebemos sua solicitação para '+detail+'A disponibilidade precisa ser confirmada pela equipe. ';return handoff(next,text+'Estamos te transferindo para um atendente, que dará continuidade ao seu atendimento.');}
export async function advanceRental(state,input,availability,today=brazilToday()){
 const s={...(state||{})},choice=String(input||'').trim(),lower=choice.toLowerCase();
 if(s.step==='human')return {state:s};
 if(choice==='human'||lower==='falar com atendente')return handoff(s,'Estamos te transferindo para um atendente, que dará continuidade ao seu atendimento.');
 if(!s.step)return {state:{step:'category'},reply:menu};
 if(s.step==='category'){const cat=categories.find(c=>c.id===choice||c.label.toLowerCase()===lower);if(!cat)return {state:s,reply:menu};return {state:{...s,category:cat.category,step:'quantity'},reply:quantityMenu};}
 if(s.step==='quantity'){if(choice==='other_qty')return {state:s,reply:{text:'Informe a quantidade de máquinas que precisa.'}};const match=choice.match(/^qty_(\d+)$/)||choice.match(/^(\d+)(?: equipamentos?)?$/);const qty=Number(match?.[1]);if(!Number.isInteger(qty)||qty<1||qty>100)return {state:s,reply:quantityMenu};return {state:{...s,quantity:qty,step:'start'},reply:{text:'Qual será a data de início da locação?',options:buttonDates(today),calendar:true}};}
 if(s.step==='start'&&choice.startsWith('range_')){const m=choice.match(/^range_(\d{4}-\d{2}-\d{2})_(\d{4}-\d{2}-\d{2})$/),a=m&&parseDate(m[1]),b=m&&parseDate(m[2]);if(a&&b&&a>=today&&b>=a&&b<=addDays(a,365))return completeRental(s,a,b,availability);return {state:s,reply:{text:'Selecione um período válido.',options:buttonDates(today),calendar:true}};}
 if(s.step==='start'&&choice==='choose_list')return {state:s,reply:{text:'Qual será a data de início da locação?',options:buttonDates(today)}};
 if(s.step==='start'||s.step==='end'){if(choice==='other_date')return {state:s,reply:{text:'Informe a data no formato DD/MM/AAAA.'}};const k=parseDate(choice);const min=s.step==='start'?today:s.start;if(!k||k<min||k>addDays(min,365))return {state:s,reply:{text:'Selecione uma data válida.',options:buttonDates(min,s.step==='end')}};if(s.step==='start')return {state:{...s,start:k,step:'end'},reply:{text:'Até qual dia você precisará dos equipamentos? Incluímos a data final na contagem das diárias.',options:buttonDates(k,true)}};return completeRental(s,s.start,k,availability);}

 return handoff(s,'Estamos te transferindo para um atendente, que dará continuidade ao seu atendimento.');
}
