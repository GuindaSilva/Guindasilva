import {rentalMultiplier} from './rental-period.mjs';
import PDFDocument from 'pdfkit';
const brl=n=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(Number(n||0)/100);
const date=v=>{const m=String(v||'').match(/^(\d{4})-(\d{2})-(\d{2})/);return m?m[3]+'/'+m[2]+'/'+m[1]:'';};
const safe=v=>String(v??'').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g,'').trim();
export function quotePdf(q){return new Promise((resolve,reject)=>{
 const doc=new PDFDocument({size:'A4',margin:42,bufferPages:true,info:{Title:'Guindasilva | Orçamento '+String(q.number).padStart(4,'0'),Author:'Guindasilva'}}),chunks=[];
 doc.on('data',x=>chunks.push(x));doc.on('end',()=>resolve(Buffer.concat(chunks)));doc.on('error',reject);
 try{
 const W=doc.page.width,H=doc.page.height,L=55,R=W-L,C=R-L,B=H-67;
 const ink='#20262F',muted='#55616E',blue='#41649B',pale='#DCE4F2',stripe='#F1F4FA',line='#A8B2C2',white='#FFFFFF';
 const no=String(q.number).padStart(4,'0'),issue=date(q.created_at||q.date)||date(new Date().toISOString());
 let y=0,page=0;
 function font(size=10,bold=false,color=ink){doc.font(bold?'Helvetica-Bold':'Helvetica').fontSize(size).fillColor(color);}
 function txt(v,x,t,w,size=10,bold=false,color=ink,align='left'){font(size,bold,color);const str=safe(v);while(size>6&&doc.widthOfString(str)>w){size-=.25;font(size,bold,color);}const tw=doc.widthOfString(str),px=align==='right'?x+w-tw:align==='center'?x+(w-tw)/2:x;doc.text(str,px,t,{lineBreak:false});}
 function wrap(v,w,size=10,bold=false){font(size,bold);const out=[];for(const para of safe(v).split(/\r?\n/)){let row='';for(const word of para.split(/\s+/).filter(Boolean)){const test=row?row+' '+word:word;if(doc.widthOfString(test)<=w){row=test;continue;}if(row){out.push(row);row='';}if(doc.widthOfString(word)<=w){row=word;continue;}let piece='';for(const ch of word){if(piece&&doc.widthOfString(piece+ch)>w){out.push(piece);piece='';}piece+=ch;}row=piece;}out.push(row);}return out;}
 function rect(x,t,w,h,fill,stroke=null){doc.rect(x,t,w,h);if(stroke)doc.lineWidth(.55).fillAndStroke(fill,stroke);else doc.fill(fill);}
 function rule(t,x=L,w=C){doc.moveTo(x,t).lineTo(x+w,t).lineWidth(.55).strokeColor(line).stroke();}
 function vertical(x,t,h){doc.moveTo(x,t).lineTo(x,t+h).lineWidth(.55).strokeColor(line).stroke();}
 function header(){page++;txt('Orçamento de Serviços',L,55,C,18,true,blue,'center');txt('GUINDASILVA  |  Nº '+no,L,83,C,10,true,ink,'center');y=110;if(q.is_demo||q.status==='paid'){txt([q.is_demo?'DEMONSTRAÇÃO':null,q.status==='paid'?'PAGO':null].filter(Boolean).join('  |  '),L,y,C,8,true,muted,'center');y+=16;}y+=10;}
 function next(){doc.addPage();header();}
 function ensure(h){if(y+h>B)next();}
 function paragraph(v,size=10,color=ink,bold=false){if(!safe(v))return;const ls=wrap(v,C,size,bold),step=size+3;for(const str of ls){ensure(step+2);txt(str,L,y,C,size,bold,color);y+=step;}y+=4;}
 function labelValue(label,value){if(!safe(value))return;paragraph(label+': '+safe(value),9,ink);}
 header();
 const c=q.client||{},w=C/2;
 const emitter=['GUINDASILVA','Locação de equipamentos e transporte pesado','Site: guindasilva.com.br'];
 const addr=[c.address_line,c.address_neighborhood,[c.address_city,c.address_state].filter(Boolean).join(' / '),c.address_zip].filter(Boolean).join(' · ');
 const customer=[c.name||q.customer_name||'—',c.company&&c.company!==(c.name||q.customer_name)?'Empresa: '+c.company:'',c.document?'CPF/CNPJ: '+c.document:'',c.state_registration?'RG/IE: '+c.state_registration:'',(c.phone||q.customer_phone)?'Telefone: '+(c.phone||q.customer_phone):'',(c.email||q.customer_email)?'E-mail: '+(c.email||q.customer_email):'',addr?'Endereço: '+addr:''].filter(Boolean);
 const lines=v=>v.flatMap(s=>wrap(s,w-16,9));
 const el=lines(emitter),cl=lines(customer),ch=Math.max(el.length,cl.length)*12+14;
 if(ch+24>B-y){paragraph('Dados do emissor',10,blue,true);emitter.forEach(s=>paragraph(s,9));paragraph('Informações do cliente',10,blue,true);customer.forEach(s=>paragraph(s,9));}else{
 rect(L,y,C,23,pale,line);vertical(L+w,y,23);txt('Dados do Emissor',L+8,y+7,w-16,10,true);txt('Informações do Cliente',L+w+8,y+7,w-16,10,true);y+=23;rect(L,y,C,ch,white,line);vertical(L+w,y,ch);el.forEach((s,i)=>txt(s,L+8,y+7+i*12,w-16,9));cl.forEach((s,i)=>txt(s,L+w+8,y+7+i*12,w-16,9));y+=ch+14;}
 paragraph('Data: '+issue+(q.valid?'   |   Validade: '+date(q.valid):''),9,ink,true);
 if(q.title)paragraph(q.title,11,ink,true);paragraph(q.description,9,muted);
 if(q.rentalStart&&q.rentalEnd)labelValue('Período de locação',date(q.rentalStart)+' a '+date(q.rentalEnd)+(q.rentalDays?' ('+q.rentalDays+' diárias)':''));
 labelValue('Prazo de entrega',q.deliveryText||date(q.delivery));y+=7;
 const cols=[C-278,45,47,91,95],pos=cols.map((_,i)=>L+cols.slice(0,i).reduce((s,v)=>s+v,0)),aligns=['left','center','center','right','right'];
 function tableHead(){ensure(45);rect(L,y,C,25,blue);['DESCRIÇÃO','QTD.','DIÁRIAS','PREÇO UNIT.','TOTAL'].forEach((v,i)=>txt(v,pos[i]+6,y+8,cols[i]-12,8,true,white,aligns[i]));y+=25;}
 tableHead();
 for(let i=0;i<q.items.length;i++){const it=q.items[i],days=rentalMultiplier(it,q.rentalStart,q.rentalEnd),desc=wrap(it.description,cols[0]-12,9),unit=it.unit&&it.unit!=='Diária'?wrap(it.unit,cols[0]-12,8):[],h=Math.max(29,desc.length*12+unit.length*10+13);
 if(y+h>B){next();tableHead();}
 rect(L,y,C,h,i%2?stripe:white,line);for(let j=1;j<cols.length;j++)vertical(pos[j],y,h);
 let t=y+7;for(const s of desc){txt(s,L+6,t,cols[0]-12,9);t+=12;}for(const s of unit){txt(s,L+6,t,cols[0]-12,8,false,muted);t+=10;}
 const values=[String(it.quantity),it.unit==='Diária'&&q.rentalStart?String(days):'—',brl(it.unit_cents),brl(it.quantity*it.unit_cents*days)];
 values.forEach((s,j)=>txt(s,pos[j+1]+6,y+Math.max(7,(h-11)/2),cols[j+1]-12,9,j===3,ink,aligns[j+1]));y+=h;
 }
 y+=14;const subtotal=q.subtotal??q.items.reduce((n,it)=>n+it.quantity*it.unit_cents*rentalMultiplier(it,q.rentalStart,q.rentalEnd),0),discount=q.discountCents||0;
 ensure(83);const valueW=125,labW=C-valueW;
 function amount(label,v){txt(label,L,y,labW-10,9,true,ink,'right');txt(v,R-valueW,y,valueW-7,10,false,ink,'right');y+=17;}
 amount('SUBTOTAL:',brl(subtotal));amount('DESCONTO:',discount?'- '+brl(discount):brl(0));
 rect(L,y,C,28,pale);txt('Total Orçado:',L+8,y+8,labW-18,11,true,ink,'right');txt(brl(q.total_cents),R-valueW,y+7,valueW-7,12,true,ink,'right');y+=41;
 const payment=safe(q.payment)||'A combinar';labelValue('Forma de pagamento',payment+(payment==='Cartão de crédito'&&q.installments?' · '+q.installments+'x':''));
 if(q.discountLabel&&discount)labelValue('Condição do desconto',q.discountLabel);
 if(q.notes)labelValue('Observações',q.notes);
 paragraph('A contratação e a disponibilidade dos equipamentos estão sujeitas à confirmação comercial e técnica.',8,muted);
 if(q.is_demo)paragraph('Valores de demonstração, sem validade comercial.',8,muted);
 ensure(67);y+=33;const sigW=C*.31,x1=L+C*.06,x2=R-C*.06-sigW;rule(y,x1,sigW);rule(y,x2,sigW);txt('Assinatura do Emissor',x1,y+7,sigW,9,false,ink,'center');txt('Assinatura do Cliente',x2,y+7,sigW,9,false,ink,'center');
 const range=doc.bufferedPageRange();for(let i=0;i<range.count;i++){doc.switchToPage(range.start+i);txt('GUINDASILVA  |  Orçamento nº '+no,L,H-39,C-90,8,false,muted);txt((i+1)+' / '+range.count,R-75,H-39,75,8,false,muted,'right');}
 doc.end();
 }catch(e){reject(e);doc.end();}
});}
