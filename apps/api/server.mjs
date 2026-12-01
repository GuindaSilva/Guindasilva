import {bootstrapMasterPilot} from './domain/master-automation.mjs';
import {runRentalQueue} from './domain/rental-route.mjs';
import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {migrate} from './db.mjs';
import {api} from './routes.mjs';
import {wakgFromEnv} from './integrations/wakg.mjs';
let ready=false, gatewayReady=false;
setInterval(()=>{if(ready)void runRentalQueue();},2000).unref();
async function checkGateway(){try{const wa=wakgFromEnv();const response=await wa.sessions();if(response?.status!==true||!Array.isArray(response.data))throw Error('Gateway response invalid');let session=response.data.find(x=>x.sessionId===process.env.WAKG_SESSION);if(!session){const created=await wa.createSession();if(created?.status!==true)throw Error('Session creation failed');session=created.data;}gatewayReady=true;console.log('WA-AKG API authenticated; Guindasilva session provisioned; pairing required if disconnected');}catch(e){gatewayReady=false;console.warn('WA-AKG API not ready; retry scheduled',e.status||e.code||'network');setTimeout(checkGateway,30000).unref();}}
if(process.env.WAKG_API_KEY)void checkGateway();
if(process.env.DATABASE_URL){
 const run=async()=>{try{ready=await migrate();console.log('Database migrations ready');if(ready)void bootstrapMasterPilot();}catch(e){console.error('Database migration unavailable',e.code||'internal');setTimeout(run,10000).unref();}};
 void run();
}
const port=Number(process.env.PORT||4000);
const routes=new Map([
 ['/', ['../admin/index.html','text/html; charset=utf-8']],
 ['/admin/style.css',['../admin/style.css','text/css; charset=utf-8']],
 ['/admin/app.js',['../admin/app.js','text/javascript; charset=utf-8']],
 ['/domain/fleet.mjs',['./domain/fleet.mjs','text/javascript; charset=utf-8']],
 ['/domain/quote-dispatch.mjs',['./domain/quote-dispatch.mjs','text/javascript; charset=utf-8']]
]);
http.createServer(async(req,res)=>{
 res.setHeader('X-Content-Type-Options','nosniff');
 res.setHeader('Cache-Control','no-store');
 res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
 const url=new URL(req.url,'http://localhost');
 if(url.pathname.startsWith('/api/'))return api(req,res,url,ready);
 if(req.method!=='GET'){res.writeHead(405,{'Allow':'GET'});res.end();return;}
 if(url.pathname==='/health'){res.statusCode=ready?200:503;res.setHeader('Content-Type','application/json');res.end(JSON.stringify({ok:true,service:'guindasilva-api',stage:'operational',database:ready,gatewayProvisioned:gatewayReady,realSendEnabled:process.env.ENABLE_REAL_SEND==='true'}));return;}
 const entry=routes.get(url.pathname);
 if(!entry){res.writeHead(404);res.end('Not found');return;}
 try{const data=await readFile(new URL(entry[0],import.meta.url));res.setHeader('Content-Type',entry[1]);res.end(data);}catch{res.writeHead(500);res.end('Internal error');}
}).listen(port,'0.0.0.0');
