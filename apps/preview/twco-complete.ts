import {SQL} from "bun";
import {createHash} from "node:crypto";
const sql=new SQL(Bun.env.TWCO_DATABASE_URL,{max:1,connectionTimeout:10});
const batch="twco-populate-20261205-v1",marker="twco-complete-20261205-v2";
const files={"Volkswagen Polo 2022":"Volkswagen Polo VI 1.0 TSI (2022) (52721947891).jpg","Honda HR-V 2020":"2020 Honda HR-V EX 1.8L AWD, 1.4.20.jpg","Toyota Corolla 2021":"2021 Toyota Corolla LE, front right, 07-13-2024.jpg","Hyundai HB20 2023":"2023 Hyundai HB20 1.0 T-GDi Platinum Plus (Brazil) front view 02.png","Jeep Renegade 2020":"Jeep Renegade.jpg","Chevrolet Onix 2022":"Chevrolet Onix II front Brazil.jpg","Fiat Argo 2021":"Frente Fiat Argo 1.0 2022.jpg","Nissan Kicks 2023":"Nissan Kicks 1.6 Exclusive 2022.jpg","Ford Ka 2019":"2020 Ford Ka 1.5 SEL, front view (Brazil).jpg","Honda Civic 2020":"2019-2021HondaCivicSedan.jpg","Volkswagen T-Cross 2022":"Volkswagen T-Cross 170 TSi Trendline 2022.jpg","Renault Duster 2021":"Renault Duster (51658579574).jpg","Fiat Toro 2022":"Fiat Toro 2022 1.8 Freedom in Punta del Este (front).jpg"};
function decode(v){for(let i=0;i<3&&typeof v==="string";i++)v=JSON.parse(v);return v}
function cpf(n){const base=String(n).padStart(9,"0"),d=x=>{const a=[...x].reduce((s,c,i)=>s+Number(c)*(x.length+1-i),0)*10%11;return a===10?0:a};const correct=d(base+String(d(base)));return base+String(d(base))+String((correct+1)%10)}
async function picture(file){const name=file.replaceAll(" ","_"),hash=createHash("md5").update(name).digest("hex"),enc=encodeURIComponent(name),base="https://upload.wikimedia.org/wikipedia/commons/",key=hash[0]+"/"+hash.slice(0,2)+"/"+enc,headers={"User-Agent":"TWCoVehicleReference/1.0 (https://tweco.com.br)"};for(const url of [base+"thumb/"+key+"/640px-"+enc,base+"thumb/"+key+"/330px-"+enc,base+key]){try{const r=await fetch(url,{headers,signal:AbortSignal.timeout(5000)});const type=(r.headers.get("content-type")||"").split(";")[0];if(!r.ok||!["image/jpeg","image/png","image/webp"].includes(type))continue;const bytes=Buffer.from(await r.arrayBuffer());if(bytes.length>0&&bytes.length<=500000)return "data:"+type+";base64,"+bytes.toString("base64")}catch{}}return ""}
try{
 const [row]=await sql`SELECT state::text AS state FROM twco_app_state WHERE id=1`;
 const initial=decode(row.state);if(initial._appliedImports?.includes(marker)){console.log("TWCO contact completion already applied");}else{
 const candidates=initial.vehicles.filter(v=>v.importBatch===batch&&!v.photo&&!v.referencePhoto&&files[v.model]);
 const photos=new Map(await Promise.all(candidates.map(async v=>[v.id,await picture(files[v.model])])));
 const result=await sql.begin(async tx=>{
 const [locked]=await tx`SELECT state::text AS state FROM twco_app_state WHERE id=1 FOR UPDATE`;const state=decode(locked.state);
 if(state._appliedImports?.includes(marker))return {alreadyApplied:true};
 let clients=0,phones=0,cpfs=0,stored=0,linked=0;const missing=[];
 for(const c of state.clients.filter(c=>c.importBatch===batch)){const n=Number(c.id.split("-").pop())+1;if(!Number.isInteger(n)||n<1||n>12)continue;clients++;if(!c.phone&&!c.samplePhone){c.samplePhone="0090000"+String(n).padStart(4,"0");phones++}if(!c.cpf&&!c.sampleCpf){c.sampleCpf=cpf(n);cpfs++}}
 for(const v of state.vehicles.filter(v=>v.importBatch===batch)){if(v.photo||v.referencePhoto)continue;const file=files[v.model];if(!file)continue;v.referencePhotoFile=file;linked++;const p=photos.get(v.id);if(p){v.referencePhoto=p;stored++}else missing.push(v.model)}
 state._appliedImports=[...(state._appliedImports||[]),marker];
 const payload=JSON.stringify(state);if(payload.length>15000000)throw Error("Storage limit exceeded");
 const [saved]=await tx`UPDATE twco_app_state SET state=${payload}::jsonb,revision=revision+1,updated_at=now() WHERE id=1 RETURNING state::text AS state`;
 if(!decode(saved.state)._appliedImports.includes(marker))throw Error("Import verification failed");
 return {clients,phones,cpfs,stored,linked,missing};
 });console.log("TWCO contact and photo completion",JSON.stringify(result));
 }
}finally{await sql.close()}
