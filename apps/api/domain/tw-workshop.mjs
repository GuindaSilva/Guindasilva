// Regras puras do atendimento da oficina. Não altera o motor de automação existente.
export const WORKSHOP_STATES = Object.freeze({
 received:'Recebido',inspection:'Em check-up',awaiting_approval:'Aguardando aprovação',
 approved:'Aprovado',in_service:'Em manutenção',ready:'Pronto para retirada',paid:'Finalizado',cancelled:'Cancelado'
});
const transitions = Object.freeze({
 received:['inspection','cancelled'],inspection:['awaiting_approval','cancelled'],
 awaiting_approval:['approved','inspection','cancelled'],approved:['in_service','cancelled'],
 in_service:['ready'],ready:['paid'],paid:[],cancelled:[]
});
const error=(status,message)=>Object.assign(new Error(message),{status});
export function assertTransition(from,to){
 if(!transitions[from]?.includes(to))throw error(409,'Mudança de etapa inválida.');
}
export function normalizePlate(value){
 const plate=String(value||'').toUpperCase().replace(/[^A-Z0-9]/g,'');
 if(!/^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/.test(plate))throw error(400,'Placa inválida.');
 return plate;
}
export function normalizeItems(raw){
 if(!Array.isArray(raw)||raw.length===0||raw.length>100)throw error(400,'Informe de 1 a 100 itens.');
 const items=raw.map(item=>{
  const description=String(item?.description||'').trim().slice(0,300),kind=item?.kind,
   quantity=Number(item?.quantity),unit_cents=Number(item?.unit_cents);
  if(!description||!['part','service'].includes(kind)||!Number.isSafeInteger(quantity)||quantity<1||quantity>1000||
    !Number.isSafeInteger(unit_cents)||unit_cents<0||unit_cents>1000000000)throw error(400,'Item inválido.');
  return {description,kind,quantity,unit_cents};
 });
 const total_cents=items.reduce((total,item)=>total+item.quantity*item.unit_cents,0);
 if(!Number.isSafeInteger(total_cents)||total_cents>1000000000000)throw error(400,'Total inválido.');
 return {items,total_cents};
}
export function paymentPlan(order,estimate,method){
 if(order.status==='paid')return {alreadyPaid:true};
 assertTransition(order.status,'paid');
 if(!estimate||estimate.order_id!==order.id||estimate.status!=='approved')throw error(409,'O orçamento precisa estar aprovado.');
 const amount_cents=Number(estimate.total_cents);
 if(!Number.isSafeInteger(amount_cents)||amount_cents<0)throw error(400,'Valor inválido.');
 if(!['Pix','Dinheiro','Cartão de crédito','Cartão de débito','Transferência','Outro'].includes(method))throw error(400,'Forma de pagamento inválida.');
 return {alreadyPaid:false,amount_cents,method,category:'Serviços automotivos',description:'OS '+order.number+' - TW & Co'};
}
