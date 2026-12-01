import assert from 'node:assert/strict';
import http from 'node:http';
import {randomUUID,randomBytes} from 'node:crypto';
import {api} from './routes.mjs';
import {pool,migrate} from './db.mjs';
import {passwordHash} from './domain/accounts.mjs';
const owners=[randomUUID(),randomUUID()],ids=[randomUUID(),randomUUID()],password=randomBytes(24).toString('hex');
const emails=owners.map(x=>'smoke-'+x+'@example.test');
let server;
try{
 await migrate();
 const hash=await passwordHash(password);
 for(let i=0;i<2;i++){
  await pool.query('INSERT INTO gs_users(id,email,name,password_hash) VALUES($1,$2,$3,$4)',[owners[i],emails[i],'Teste temporário',hash]);
  await pool.query("INSERT INTO gs_connections(id,owner_id,kind,name,address,enabled) VALUES($1,$2,'email','Teste temporário',$3,false)",[ids[i],owners[i],emails[i]]);
 }
 server=http.createServer((req,res)=>api(req,res,new URL(req.url,'http://localhost'),true));
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+server.address().port;
 async function request(path,method='GET',data,cookie){return fetch(base+path,{method,headers:{...(data===undefined?{}:{'content-type':'application/json'}),...(cookie?{cookie}:{})},body:data===undefined?undefined:JSON.stringify(data)});}
 const login=async i=>{const r=await request('/api/login','POST',{email:emails[i],password});assert.equal(r.status,200);return r.headers.get('set-cookie').split(';')[0];};
 const c1=await login(0),c2=await login(1);const stored=await pool.query('SELECT token_hash,expires_at FROM gs_login_sessions WHERE owner_id=ANY($1::text[])',[owners]);assert.equal(stored.rowCount,2);assert.ok(stored.rows.every(x=>new Date(x.expires_at).getTime()>Date.now()+29*86400000&&!c1.includes(x.token_hash)&&!c2.includes(x.token_hash)));
 for(const [i,c] of [[0,c1],[1,c2]]){
  const me=await request('/api/me','GET',undefined,c);assert.equal((await me.json()).id,owners[i]);
  const list=await request('/api/user-connections','GET',undefined,c);assert.equal(list.status,200);const rows=await list.json();assert.deepEqual(rows.email.map(x=>x.id),[ids[i]]);assert.equal(rows.whatsapp.length,0);
  const cross=await request('/api/user-connections/email/'+ids[1-i]+'/remove','POST',{},c);assert.equal(cross.status,404);
  const admin=await request('/api/users','GET',undefined,c);assert.equal(admin.status,403);
 }
 const inbox=await request('/api/inbox','GET',undefined,c1);assert.equal(inbox.status,200);assert.deepEqual((await inbox.json()).connections,[]);
 const denied=await request('/api/inbox/legacy-wa/chats','GET',undefined,c1);assert.equal(denied.status,404);
 const unauthInbox=await request('/api/inbox');assert.equal(unauthInbox.status,401);
 const example={title:'Teste temporário',client:{name:'Teste temporário',email:'example@example.test',phone:'5515999990000'},items:[{description:'Diária',quantity:2,unit_cents:10000}],discountType:'percent',discount:10};
 const created=await request('/api/sales-quotes','POST',example,c1);assert.equal(created.status,200);const quote=await created.json();assert.equal(quote.total,180);
 const list1=await request('/api/sales-quotes','GET',undefined,c1);assert.deepEqual((await list1.json()).quotes.map(x=>x.id),[quote.id]);
 const list2=await request('/api/sales-quotes','GET',undefined,c2);assert.deepEqual((await list2.json()).quotes,[]);
 const blocked=await request('/api/sales-quotes/'+quote.id+'/pdf','GET',undefined,c2);assert.equal(blocked.status,404);
 const pdf=await request('/api/sales-quotes/'+quote.id+'/pdf','GET',undefined,c1);assert.equal(pdf.status,200);assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0,5).toString(),'%PDF-');
 const same=await request('/api/sales-quotes/'+quote.id,'POST',{...example,revision:quote.revision},c1);assert.equal(same.status,200);assert.equal((await same.json()).revision,quote.revision);
 const dup=await request('/api/sales-quotes/'+quote.id+'/duplicate','POST',{},c1);assert.equal(dup.status,200);assert.notEqual((await dup.json()).id,quote.id);
 const removeQuote=await request('/api/sales-quotes/'+quote.id+'/delete','POST',{},c1);assert.equal(removeQuote.status,200);
 console.log('Sales quote smoke passed: create, totals, isolation, PDF, unchanged revision, duplicate, delete.');
 const rate={equipment_id:'test-fleet',name:'Guindaste de teste',category:'Hidráulico',unit:'Diária',unit_cents:150000,active:true};
 const rateSave=await request('/api/fleet-rates','POST',rate,c1);assert.equal(rateSave.status,200);
 const rateList=await request('/api/fleet-rates','GET',undefined,c1);assert.equal((await rateList.json()).rates[0].unit_cents,'150000');
 const otherRates=await request('/api/fleet-rates','GET',undefined,c2);assert.deepEqual((await otherRates.json()).rates,[]);
 const equipQuote={...example,items:[{equipment_id:rate.equipment_id,description:rate.name,unit:rate.unit,quantity:3,unit_cents:rate.unit_cents}],discountType:'',discount:0};
 const wrongRate=await request('/api/sales-quotes','POST',{...equipQuote,items:[{...equipQuote.items[0],unit_cents:1}]},c1);assert.equal(wrongRate.status,409);
 const foreignRate=await request('/api/sales-quotes','POST',equipQuote,c2);assert.equal(foreignRate.status,400);
 const resultEquip=await request('/api/sales-quotes','POST',equipQuote,c1);assert.equal(resultEquip.status,200);const equipmentQuote=await resultEquip.json();assert.equal(equipmentQuote.total,4500);assert.equal(equipmentQuote.items[0].equipment_id,rate.equipment_id);
 const changeRate=await request('/api/fleet-rates','POST',{...rate,unit_cents:200000},c1);assert.equal(changeRate.status,200);
 const savedRate=await request('/api/sales-quotes/'+equipmentQuote.id,'POST',{...equipQuote,revision:equipmentQuote.revision,items:[{...equipQuote.items[0],quantity:4}]},c1);assert.equal(savedRate.status,200);assert.equal((await savedRate.json()).total,6000);
 console.log('Fleet rates smoke passed: owner isolation, price validation, equipment selection, quantity calculation and historical quote rate.');
 const rentalQuote=await request('/api/sales-quotes','POST',{...equipQuote,rentalStart:'2026-12-01',rentalEnd:'2026-12-10',items:[{...equipQuote.items[0],unit_cents:200000}]},c1);assert.equal(rentalQuote.status,200);const rq=await rentalQuote.json();assert.equal(rq.rentalDays,10);assert.equal(rq.total,60000);
 const av={category:'Hidráulico',start:'2026-12-01',end:'2026-12-10',quantity:1};
 const pending=await request('/api/rental-flow/availability','POST',av,c1);assert.equal((await pending.json()).confirmed,false);
 await pool.query('INSERT INTO gs_rental_settings(owner_id,enabled,verified_at) VALUES($1,false,now())',[owners[0]]);
 const avail=await request('/api/rental-flow/availability','POST',av,c1);assert.equal((await avail.json()).count,1);
 const booking=await request('/api/rental-flow/blocks','POST',{id:'test-block',equipment:'test-fleet',start:'2026-12-05',end:'2026-12-06',kind:'Reserva'},c1);assert.equal(booking.status,200);
 const blockedRental=await request('/api/rental-flow/availability','POST',av,c1);assert.equal((await blockedRental.json()).count,0);
 const otherRental=await request('/api/rental-flow/availability','POST',av,c2);assert.equal((await otherRental.json()).confirmed,false);
 const requestState={step:'human',category:'Hidráulico',quantity:3,start:'2026-12-01',end:'2026-12-10',days:10};
 await pool.query('INSERT INTO gs_rental_requests(owner_id,connection_id,jid,state) VALUES($1,$2,$3,$4)',[owners[0],'test-connection','5515999990000@s.whatsapp.net',JSON.stringify(requestState)]);
 const query='?connection=test-connection&jid='+encodeURIComponent('5515999990000@s.whatsapp.net');
 const state=await request('/api/rental-flow/request'+query,'GET',undefined,c1);assert.deepEqual((await state.json()).request,requestState);
 const otherState=await request('/api/rental-flow/request'+query,'GET',undefined,c2);assert.equal((await otherState.json()).request,null);
 const unsigned=await request('/api/rental-webhook','POST',{sessionId:'test'});assert.equal(unsigned.status,401);
 console.log('Rental flow smoke passed: inclusive period, price, real blocks, owner isolation, request prefill, unsigned webhook rejected.');
 const def=await request('/api/rental-flow/definition','GET',undefined,c1);assert.equal(def.status,200);assert.equal((await def.json()).steps.length,6);
 const {issueCalendar}=await import('./domain/rental-calendar.mjs');
 const {brazilToday,addDays}=await import('./domain/rental-period.mjs');
 const testConnection=randomUUID(),testSession='smoke-'+randomUUID(),testJid='5515999990000@s.whatsapp.net';
 await pool.query("INSERT INTO gs_connections(id,owner_id,kind,name,gateway_session,enabled) VALUES($1,$2,'whatsapp','Teste temporário',$3,true)",[testConnection,owners[0],testSession]);
 await pool.query('UPDATE gs_rental_settings SET enabled=true WHERE owner_id=$1',[owners[0]]);
 await pool.query('INSERT INTO gs_rental_requests(owner_id,connection_id,jid,state) VALUES($1,$2,$3,$4)',[owners[0],testConnection,testJid,JSON.stringify({step:'start',category:'Hidráulico',quantity:3})]);
 const cal=await issueCalendar(pool,{owner_id:owners[0],connection_id:testConnection,session_id:testSession,jid:testJid});
 const token=new URL(cal).hash.slice(1),start=addDays(brazilToday(),1),end=addDays(start,9);
 const invalid=await request('/api/rental-calendar/submit','POST',{token:'z'.repeat(43),start,end});assert.equal(invalid.status,410);
 const submit=await request('/api/rental-calendar/submit','POST',{token,start,end});assert.equal(submit.status,200);assert.equal((await submit.json()).days,10);
 const repeat=await request('/api/rental-calendar/submit','POST',{token,start,end});assert.equal(repeat.status,410);
 const queued=await pool.query('SELECT payload,owner_id,connection_id FROM gs_rental_events WHERE session_id=$1',[testSession]);assert.equal(queued.rowCount,1);assert.equal(queued.rows[0].payload.text,'range_'+start+'_'+end);assert.equal(queued.rows[0].owner_id,owners[0]);assert.equal(queued.rows[0].connection_id,testConnection);
 await pool.query('DELETE FROM gs_rental_events WHERE session_id=$1',[testSession]);
 await pool.query('DELETE FROM gs_rental_calendar_links WHERE owner_id=$1',[owners[0]]);
 await pool.query('DELETE FROM gs_rental_requests WHERE connection_id=$1',[testConnection]);
 await pool.query('DELETE FROM gs_connections WHERE id=$1',[testConnection]);
 await pool.query('UPDATE gs_rental_settings SET enabled=false WHERE owner_id=$1',[owners[0]]);
 console.log('Calendar workflow smoke passed: registered definition, valid link, ten days, replay rejected, queued to original owner and chat.');
 const noauth=await request('/api/user-connections');assert.equal(noauth.status,401);
 const remove=await request('/api/user-connections/email/'+ids[0]+'/remove','POST',{},c1);assert.equal(remove.status,200);
 const q=await pool.query('SELECT id FROM gs_connections WHERE id=ANY($1::text[])',[ids]);assert.deepEqual(q.rows.map(x=>x.id),[ids[1]]);
 console.log('User connection integration smoke passed: independent login, lists, ownership, unauthorized access, own removal, inbox isolation.');
 // Read-only verification of actual paired accounts. Do not log identities or message contents.
 const {userInbox}=await import('./integrations/user-connections.mjs');
 const existing=await pool.query("SELECT DISTINCT owner_id FROM gs_connections WHERE kind='whatsapp' AND enabled");
 let active=0,loaded=0,chats=0,history=0,errors=0;
 for(const {owner_id:owner} of existing.rows){try{const x=await userInbox({p:'/api/inbox',m:'GET',owner});for(const c of x.connections.filter(c=>c.status==='connected')){active++;try{const list=await userInbox({p:'/api/inbox/'+c.id+'/chats',m:'GET',owner});loaded++;chats+=list.chats.length;if(list.chats.length){const messages=await userInbox({p:'/api/inbox/'+c.id+'/messages',m:'GET',owner,query:new URLSearchParams({jid:list.chats[0].jid})});history+=messages.messages.length;}}catch{errors++;}}}catch{errors++;}}
 console.log('Live inbox check: active='+active+' loaded='+loaded+' conversations='+chats+' history_sample='+history+' errors='+errors);
}finally{if(server)await new Promise(resolve=>server.close(resolve));await pool.query('DELETE FROM gs_rental_events WHERE owner_id=ANY($1::text[])',[owners]);await pool.query('DELETE FROM gs_rental_calendar_links WHERE owner_id=ANY($1::text[])',[owners]);await pool.query('DELETE FROM gs_rental_requests WHERE owner_id=ANY($1::text[])',[owners]);await pool.query('DELETE FROM gs_rental_blocks WHERE owner_id=ANY($1::text[])',[owners]);await pool.query('DELETE FROM gs_rental_settings WHERE owner_id=ANY($1::text[])',[owners]);await pool.query('DELETE FROM gs_fleet_rates WHERE owner_id=ANY($1::text[])',[owners]);await pool.query('DELETE FROM gs_sales_quotes WHERE owner_id=ANY($1::text[])',[owners]);await pool.query('DELETE FROM gs_login_sessions WHERE owner_id=ANY($1::text[])',[owners]);await pool.query('DELETE FROM gs_connections WHERE owner_id=ANY($1::text[])',[owners]);await pool.query('DELETE FROM gs_users WHERE id=ANY($1::text[])',[owners]);await pool.end();}
