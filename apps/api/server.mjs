import http from 'node:http';
const port = Number(process.env.PORT || 4000);
http.createServer((req,res)=>{
 res.setHeader('Content-Type','application/json; charset=utf-8');
 res.setHeader('X-Content-Type-Options','nosniff');
 if(req.method==='GET' && req.url==='/health') {res.end(JSON.stringify({ok:true,service:'guindasilva-api',stage:'bootstrap'}));return;}
 res.statusCode=404;res.end(JSON.stringify({error:'not_found'}));
}).listen(port,'0.0.0.0');
