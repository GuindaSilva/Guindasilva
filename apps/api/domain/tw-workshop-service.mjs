import {paymentPlan,assertTransition} from './tw-workshop.mjs';
const err=(status,message)=>Object.assign(new Error(message),{status});
async function transaction(pool,fn){const c=await pool.connect();try{await c.query('BEGIN');const result=await fn(c);await c.query('COMMIT');return result;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}}
async function locked(c,id){const row=(await c.query('SELECT * FROM tw_work_orders WHERE id=$1 FOR UPDATE',[id])).rows[0];if(!row)throw err(404,'Ordem de serviço não encontrada.');return row;}
async function event(c,id,actor,action,metadata={}){await c.query('INSERT INTO tw_order_events(order_id,actor,action,metadata) VALUES($1,$2,$3,$4)',[id,actor,action,JSON.stringify(metadata)]);}
// Call only after authenticating and authorizing the operator in the isolated TW & Co installation.
export async function registerWorkshopPayment(pool,{orderId,actor,ledgerOwner,method}){
 if(!actor||!ledgerOwner)throw err(403,'Operador ou financeiro inválido.');
 return transaction(pool,async c=>{
  const order=await locked(c,orderId);
  if(order.status==='paid')return {alreadyPaid:true,payment:(await c.query('SELECT * FROM tw_payments WHERE order_id=$1',[orderId])).rows[0]};
  const estimate=(await c.query("SELECT * FROM tw_estimates WHERE order_id=$1 AND status='approved' FOR UPDATE",[orderId])).rows[0];
  const plan=paymentPlan(order,estimate,method);
  let ledgerId=null;
  if(plan.amount_cents>0)ledgerId=(await c.query("INSERT INTO gs_finance_entries(owner_id,description,type,category,amount_cents,entry_date) VALUES($1,$2,'Receita',$3,$4,(now() AT TIME ZONE 'America/Sao_Paulo')::date) RETURNING id",[ledgerOwner,plan.description,plan.category,plan.amount_cents])).rows[0].id;
  const payment=(await c.query('INSERT INTO tw_payments(order_id,estimate_id,ledger_id,amount_cents,method,registered_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',[orderId,estimate.id,ledgerId,plan.amount_cents,method,actor])).rows[0];
  await c.query("UPDATE tw_work_orders SET status='paid',paid_at=now(),updated_at=now() WHERE id=$1",[orderId]);
  await event(c,orderId,actor,'payment.registered',{estimateId:estimate.id,amount_cents:plan.amount_cents,method,ledgerId});
  return {alreadyPaid:false,payment};
 });
}
// Queues notification in the same transaction as the order update. A separate authorized dispatcher
// must claim the row and send through the TW & Co connection, never through the source installation.
export async function markWorkshopReady(pool,{orderId,actor,connectionOwner,connectionId}){
 if(!actor||!connectionOwner||!connectionId)throw err(403,'Operador ou conexão inválida.');
 return transaction(pool,async c=>{
  const order=await locked(c,orderId);
  if(order.status==='ready'||order.status==='paid')return {alreadyReady:true};
  assertTransition(order.status,'ready');
  const conn=(await c.query("SELECT id FROM gs_connections WHERE owner_id=$1 AND id=$2 AND kind='whatsapp' AND enabled",[connectionOwner,connectionId])).rows[0];
  if(!conn)throw err(400,'Selecione o WhatsApp da oficina.');
  const data=(await c.query('SELECT c.name,c.phone,v.plate,v.model FROM customers c JOIN tw_vehicles v ON v.id=$2 WHERE c.id=$1',[order.customer_id,order.vehicle_id])).rows[0];
  if(!data)throw err(404,'Dados do atendimento não encontrados.');
  let phone=String(data.phone||'').replace(/[^0-9]/g,'');if(phone.length===10||phone.length===11)phone='55'+phone;
  if(!/^55[1-9][0-9]{9,10}$/.test(phone))throw err(400,'Confira o WhatsApp do cliente.');
  const text='Olá, '+data.name+'! Seu '+data.model+' ('+data.plate+') está pronto para retirada na TW & Co. Aguardamos você!';
  await c.query("INSERT INTO tw_notification_outbox(order_id,event,connection_id,recipient,payload) VALUES($1,'vehicle_ready',$2,$3,$4)",[orderId,connectionId,phone,JSON.stringify({text})]);
  await c.query("UPDATE tw_work_orders SET status='ready',ready_at=now(),updated_at=now() WHERE id=$1",[orderId]);
  await event(c,orderId,actor,'vehicle.ready',{connectionId});
  return {alreadyReady:false,notification:'pending'};
 });
}
