import {pool} from '../db.mjs';
import {rentalDays,addDays} from './rental-period.mjs';
const err=(status,message)=>Object.assign(Error(message),{status});
const model=f=>[f.category.trim().toLowerCase(),f.name.trim().toLowerCase(),f.unit,!!f.is_demo].join('|');
export function planUnits(items,rates,blocked=[],existing=[]){
 const byId=new Map(rates.map(f=>[f.equipment_id,f])),unavailable=new Set(blocked),groups=new Map(),used=new Set(),selected=[],details=[];
 for(const item of items.filter(x=>x.equipment_id)){const rate=byId.get(item.equipment_id),qty=Number(item.quantity);if(!rate||!rate.active||!Number.isInteger(qty)||qty<1||qty>100)throw err(400,'Equipamento inválido, inativo ou quantidade incorreta.');const key=model(rate),group=groups.get(key)||{rate,quantity:0,preferred:[]};group.quantity+=qty;group.preferred.push(rate.equipment_id);groups.set(key,group);}
 for(const [key,g] of groups){const candidates=rates.filter(f=>f.active&&f.unit_cents!==null&&model(f)===key&&!unavailable.has(f.equipment_id)&&(!existing.length||existing.includes(f.equipment_id))).sort((a,b)=>Number(g.preferred.includes(b.equipment_id))-Number(g.preferred.includes(a.equipment_id))||a.equipment_id.localeCompare(b.equipment_id));const units=candidates.filter(f=>!used.has(f.equipment_id)).slice(0,g.quantity);details.push({name:g.rate.name,requested:g.quantity,available:candidates.length});if(units.length<g.quantity)throw err(409,g.rate.name+': solicitadas '+g.quantity+' unidade(s), mas somente '+candidates.length+' disponível(is) para o período. Ajuste a quantidade ou escolha outro equipamento.');for(const f of units){used.add(f.equipment_id);selected.push({id:f.equipment_id,name:f.name,category:f.category});}}
 if(existing.length&&(selected.length!==existing.length||existing.some(id=>!used.has(id))))throw err(409,'O orçamento já possui reserva com outros equipamentos. Consulte Operações.');
 return {units:selected,details};
}
export async function quoteAvailability(owner,p,{db=pool,quoteId=null,lock=false,requireDates=true}={}){
 const items=(p.items||[]).filter(i=>i?.equipment_id);const own=quoteId?await db.query('SELECT equipment_id,start_date::text AS start,end_date::text AS end FROM gs_rental_blocks WHERE owner_id=$1 AND quote_id=$2',[owner,quoteId]):{rows:[]};if(!items.length){if(own.rows.length)throw err(409,'O orçamento já possui reserva. Não remova os equipamentos reservados.');return {units:[],details:[]};}
 const hasDates=!!p.rentalStart&&!!p.rentalEnd;if(hasDates)rentalDays(p.rentalStart,p.rentalEnd);else if(requireDates)throw err(400,'Informe o período de locação antes de salvar ou enviar o orçamento.');
 const rates=await db.query('SELECT equipment_id,name,category,unit,unit_cents,active,is_demo FROM gs_fleet_rates WHERE owner_id=$1 ORDER BY equipment_id'+(lock?' FOR UPDATE':''),[owner]);
 const end=hasDates?addDays(p.rentalEnd,1):null;
 if(own.rows.length&&(!hasDates||own.rows.some(b=>b.start!==p.rentalStart||b.end!==end)))throw err(409,'O orçamento já possui reserva. Não é possível alterar o período reservado.');
 const blocked=hasDates?await db.query('SELECT DISTINCT equipment_id FROM gs_rental_blocks WHERE owner_id=$1 AND start_date<$3::date AND end_date>$2::date AND ($4::uuid IS NULL OR quote_id IS DISTINCT FROM $4::uuid)',[owner,p.rentalStart,end,quoteId]):{rows:[]};
 return planUnits(items,rates.rows,blocked.rows.map(x=>x.equipment_id),own.rows.map(x=>x.equipment_id));
}
