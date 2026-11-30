import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {migrate} from './db.mjs';
import {api} from './routes.mjs';
let ready=false;
if(process.env.DATABASE_URL){
 const run=async()=>{try{ready=await migrate();console.log('Database migrations ready');}catch(e){console.error('Database migration unavailable',e.code||'internal');setTimeout(run,10000).unref();}};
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
 if(req.url==='/health'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({ok:true,service:'guindasilva-api',stage:'operational',database:ready,realSendEnabled:process.env.ENABLE_REAL_SEND==='true'}));return;}
 const entry=routes.get(req.url);
 if(!entry){res.writeHead(404);res.end('Not found');return;}
 try{const data=await readFile(new URL(entry[0],import.meta.url));res.setHeader('Content-Type',entry[1]);res.end(data);}catch{res.writeHead(500);res.end('Internal error');}
}).listen(port,'0.0.0.0');
