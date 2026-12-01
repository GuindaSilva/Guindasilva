import pg from 'pg';
import {readFile} from 'node:fs/promises';
const {Pool}=pg;
export const pool=process.env.DATABASE_URL?new Pool({connectionString:process.env.DATABASE_URL,max:5,connectionTimeoutMillis:5000}):null;
if(pool)pool.on('error',()=>console.error('PostgreSQL pool error'));
export async function migrate(){
 if(!pool)return false;
 const c=await pool.connect();
 try {
  await c.query('BEGIN');
  await c.query('SELECT pg_advisory_xact_lock(172311)');
  await c.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  for(const name of ['001_fleet.sql','002_quote_dispatch.sql','003_commercial.sql','004_connections.sql','005_user_connections.sql','006_google_oauth.sql','007_sessions.sql','008_chat_metadata.sql','009_sales_quotes.sql','010_fleet_rates.sql','011_rental_flow.sql','012_rental_calendar.sql','013_workflows.sql','014_quote_payments.sql','015_demo_catalog.sql','016_quote_numbers.sql','017_financial_ledger.sql','018_reservation_customer.sql','019_quote_reservation.sql','020_master_automation.sql','021_appointments.sql','022_workflow_availability_retry.sql']){
   const done=await c.query('SELECT name FROM schema_migrations WHERE name=$1',[name]);
   if(done.rowCount)continue;
   const sql=(await readFile(new URL('../../db/'+name,import.meta.url),'utf8')).replace(/^BEGIN;\s*$/gm,'').replace(/^COMMIT;\s*$/gm,'');
   await c.query(sql);
   await c.query('INSERT INTO schema_migrations(name) VALUES($1)',[name]);
  }
  await c.query('COMMIT');return true;
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
