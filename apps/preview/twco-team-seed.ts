import {SQL} from "bun";
const sql=new SQL(Bun.env.TWCO_DATABASE_URL,{max:1,connectionTimeout:10});
const entries=[
 {id:"twco-demo-attendant-20261206",name:"Atendente TW & Co",username:"atendente.twco",email:"atendente.twco@example.invalid",role:"attendant",hash:Bun.env.TWCO_DEMO_ATTENDANT_HASH},
 {id:"twco-demo-mechanic-20261206",name:"Mecânico TW & Co",username:"mecanico.twco",email:"mecanico.twco@example.invalid",role:"mechanic",hash:Bun.env.TWCO_DEMO_MECHANIC_HASH}
];
try{
 await sql`CREATE TABLE IF NOT EXISTS twco_team_users (id text PRIMARY KEY,name text NOT NULL,username text UNIQUE NOT NULL,email text UNIQUE NOT NULL,password_hash text NOT NULL,role text NOT NULL CHECK(role IN ('attendant','mechanic')),active boolean NOT NULL DEFAULT true,version integer NOT NULL DEFAULT 1,created_at timestamptz NOT NULL DEFAULT now())`;
 const result=await sql.begin(async tx=>{
 const result=[];
 for(const u of entries){
  if(!u.hash||!/^[a-f0-9]{32}:[a-f0-9]{64}$/.test(u.hash))throw Error("Missing test account hash");
  const [inserted]=await tx`INSERT INTO twco_team_users(id,name,username,email,password_hash,role,active) VALUES(${u.id},${u.name},${u.username},${u.email},${u.hash},${u.role},true) ON CONFLICT DO NOTHING RETURNING id`;
  const [row]=await tx`SELECT id,username,role,active,password_hash FROM twco_team_users WHERE id=${u.id}`;
  result.push({username:u.username,role:u.role,created:!!inserted,exists:!!row,active:!!row?.active,credentialsMatch:!!row&&row.username===u.username&&row.role===u.role&&row.password_hash===u.hash});
 }
 return result
 });
 console.log("TWCO test team accounts",JSON.stringify(result));
}finally{await sql.close()}
