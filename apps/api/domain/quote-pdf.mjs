import {rentalMultiplier} from './rental-period.mjs';
import PDFDocument from 'pdfkit';
const brl=n=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(Number(n||0)/100);
const date=v=>{const m=String(v||'').match(/^(\d{4})-(\d{2})-(\d{2})/);return m?m[3]+'/'+m[2]+'/'+m[1]:'';};
const safe=v=>String(v??'').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g,'').trim();
export function quotePdf(q){return new Promise((resolve,reject)=>{
 const doc=new PDFDocument({size:'A4',margin:42,bufferPages:true,info:{Title:'Guindasilva | Orçamento '+q.number,Author:'Guindasilva',Subject:'Proposta comercial de locação e transporte pesado'}}),chunks=[];
 doc.on('data',x=>chunks.push(x));doc.on('end',()=>resolve(Buffer.concat(chunks)));doc.on('error',reject);
 try{
 const W=doc.page.width,H=doc.page.height,L=42,R=W-L,C=R-L,B=H-69;
 const ink='#20272D',muted='#617078',line='#E0E4E7',soft='#F4F6F7',yellow='#F5BE27',green='#147448';
 const quoteNo=safe(q.number),issue=date(q.created_at||q.date)||date(new Date().toISOString());
 let y=0,page=0;
 function font(size=10,bold=false,color=ink){doc.font(bold?'Helvetica-Bold':'Helvetica').fontSize(size).fillColor(color);}
 function txt(v,x,t,w,size=10,bold=false,color=ink,align='left'){font(size,bold,color);const str=safe(v),tw=doc.widthOfString(str),px=align==='right'?x+w-tw:align==='center'?x+(w-tw)/2:x;doc.text(str,px,t,{lineBreak:false});}
 function wrap(v,w,size=10,bold=false){font(size,bold);const out=[];for(const para of safe(v).split(/\r?\n/)){let row='';for(const word of para.split(/\s+/).filter(Boolean)){const test=row?row+' '+word:word;if(doc.widthOfString(test)<=w){row=test;continue;}if(row){out.push(row);row='';}if(doc.widthOfString(word)<=w){row=word;continue;}let piece='';for(const ch of word){if(piece&&doc.widthOfString(piece+ch)>w){out.push(piece);piece='';}piece+=ch;}row=piece;}out.push(row);}return out;}
 function rect(x,t,w,h,fill,stroke=null,r=9){doc.roundedRect(x,t,w,h,r);if(stroke)doc.fillAndStroke(fill,stroke);else doc.fill(fill);}
 function rule(t,x=L,w=C){doc.moveTo(x,t).lineTo(x+w,t).lineWidth(.65).strokeColor(line).stroke();}
 function header(){page++;doc.rect(0,0,W,91).fill(ink);doc.rect(0,91,W,5).fill(yellow);txt('GUINDA',L,27,120,24,true,'#FFFFFF');font(24,true);const brandWidth=doc.widthOfString('GUINDA');txt('SILVA',L+brandWidth+1,27,100,24,true,yellow);txt('LOCAÇÃO DE EQUIPAMENTOS  /  TRANSPORTE PESADO',L,58,330,8,true,'#CDD2D5');txt('PROPOSTA COMERCIAL',R-177,23,177,8,true,'#CED3D6','right');txt('Nº '+quoteNo,R-177,37,177,21,true,'#FFFFFF','right');txt('Emissão  '+issue,R-177,65,177,9,false,'#E4E8EA','right');y=116;}
 function next(){doc.addPage();header();}
 function ensure(h){if(y+h>B)next();}
 function heading(s){ensure(36);txt(s,L,y,C,12,true);y+=19;}
 function paragraph(v,size=10,color=muted,bold=false){if(!safe(v))return;const ls=wrap(v,C,size,bold),step=size+4;for(const str of ls){ensure(step+2);txt(str,L,y,C,size,bold,color);y+=step;}y+=5;}
 function field(label,value){return {label,value:safe(value)||'—'};}
 function cardFields(fields,x,top,w){const inner=w-26,blocks=fields.map(f=>({label:f.label,lines:wrap(f.value,inner,10)}));let t=top+14;for(const b of blocks){txt(b.label.toUpperCase(),x+13,t,inner,7.3,true,muted);t+=12;for(const l of b.lines){txt(l,x+13,t,inner,10,false,ink);t+=13;}t+=8;}}
 function cardHeight(fields,w){return 20+fields.reduce((n,f)=>n+20+wrap(f.value,w-26,10).length*13,0);}
 function pair(left,right){const gap=12,w=(C-gap)/2,h=Math.max(cardHeight(left,w),cardHeight(right,w));if(h>B-116){for(const f of [...left,...right]){heading(f.label);paragraph(f.value,10,ink);}return;}ensure(h+8);rect(L,y,w,h,soft,line);rect(L+w+gap,y,w,h,soft,line);cardFields(left,L,y,w);cardFields(right,L+w+gap,y,w);y+=h+17;}
 header();
 if(q.is_demo||q.status==='paid'){const label=q.is_demo?'DEMONSTRAÇÃO': 'PAGO';const color=q.is_demo?'#93620A':green;rect(L,y,116,20,q.is_demo?'#FFF3D4':'#E4F3E9',null,6);txt(label,L+8,y+5,100,8,true,color,'center');if(q.is_demo&&q.status==='paid')txt('Recebimento de teste registrado',L+126,y+5,C-126,9,false,muted);y+=29;}
 paragraph(q.title||'Proposta de locação',19,ink,true);paragraph(q.description,10,muted);y+=8;
 heading('01  /  Dados do cliente');
 const c=q.client||{};const left=[field('Nome / Razão social',c.name||q.customer_name),...(c.company&&c.company!==c.name?[field('Empresa',c.company)]:[]),...(c.document?[field('CPF / CNPJ',c.document)]:[]),...(c.state_registration?[field('RG / IE',c.state_registration)]:[])];
 const address=[c.address_line,c.address_neighborhood,[c.address_city,c.address_state].filter(Boolean).join(' / '),c.address_zip].filter(Boolean).join(' · ');
 const right=[field('Telefone / WhatsApp',c.phone||q.customer_phone),field('E-mail',c.email||q.customer_email),...(address?[field('Endereço',address)]:[])];pair(left,right);
 heading('02  /  Condições da proposta');
 const payment=safe(q.payment)||'A combinar',pay=payment+(payment==='Cartão de crédito'&&q.installments?' · '+q.installments+'x':'');
 const period=q.rentalStart&&q.rentalEnd?date(q.rentalStart)+' a '+date(q.rentalEnd):'A combinar';
 pair([field('Período de locação',period),...(q.rentalDays?[field('Total de diárias',String(q.rentalDays))]:[])],[field('Prazo de entrega',q.deliveryText||date(q.delivery)||'A combinar'),field('Forma de pagamento',pay),...(q.valid?[field('Validade',date(q.valid))]:[])]);
 heading('03  /  Equipamentos e serviços');
 const cols=[C-315,43,55,107,110],pos=cols.map((_,i)=>L+cols.slice(0,i).reduce((s,v)=>s+v,0)),aligns=['left','center','center','right','right'];
 function tableHead(){rect(L,y,C,30,ink,null,6);['EQUIPAMENTO / SERVIÇO','QTD.','DIÁRIAS','VALOR UNIT.','TOTAL'].forEach((v,i)=>txt(v,pos[i]+8,y+11,cols[i]-16,7.3,true,'#FFFFFF',aligns[i]));y+=30;}
 tableHead();
 for(let i=0;i<q.items.length;i++){const item=q.items[i],days=rentalMultiplier(item,q.rentalStart,q.rentalEnd),desc=wrap(item.description,cols[0]-16,10,true),unit=wrap(item.unit||'Unidade',cols[0]-16,8,false),h=Math.max(44,desc.length*13+unit.length*10+15);if(y+h>B){next();heading('03  /  Equipamentos e serviços (continuação)');tableHead();}doc.rect(L,y,C,h).fill(i%2===0?'#FFFFFF':soft);let t=y+9;for(const v of desc){txt(v,L+8,t,cols[0]-16,10,true);t+=13;}for(const v of unit){txt(v,L+8,t,cols[0]-16,8,false,muted);t+=10;}const vals=[String(item.quantity),item.unit==='Diária'&&q.rentalStart?String(days):'—',brl(item.unit_cents),brl(item.quantity*item.unit_cents*days)];vals.forEach((v,j)=>txt(v,pos[j+1]+8,y+13,cols[j+1]-16,9.5,j===3,ink,aligns[j+1]));rule(y+h);y+=h;}
 y+=16;
 const subtotal=q.subtotal??q.items.reduce((n,it)=>n+it.quantity*it.unit_cents*rentalMultiplier(it,q.rentalStart,q.rentalEnd),0);
 const discount=q.discountCents||0,summaryH=discount?117:96;
 ensure(summaryH+20);const sx=R-240,sw=240;rect(sx,y,sw,summaryH,soft,line,10);let sy=y+13;
 txt('Subtotal',sx+14,sy,96,10,false,muted);txt(brl(subtotal),sx+104,sy,sw-118,10,false,ink,'right');sy+=20;
 if(discount){txt('Desconto',sx+14,sy,96,10,false,muted);txt('- '+brl(discount),sx+104,sy,sw-118,10,false,ink,'right');sy+=20;}
 rect(sx+8,sy+3,sw-16,45,ink,null,7);txt('TOTAL DA PROPOSTA',sx+18,sy+11,sw-36,8,true,yellow);txt(brl(q.total_cents),sx+18,sy+23,sw-36,17,true,'#FFFFFF','right');
 if(q.status==='paid'){txt('RECEBIMENTO REGISTRADO',L,y+12,sx-L-14,9,true,green);}
 y+=summaryH+18;
 if(q.discountLabel){paragraph('Desconto: '+q.discountLabel,9,muted);}
 if(q.notes){heading('04  /  Observações');paragraph(q.notes,10,ink);}
 paragraph('A contratação e a disponibilidade dos equipamentos estão sujeitas à confirmação comercial e técnica.',9,muted);
 if(q.is_demo)paragraph('Documento de demonstração. Valores ilustrativos, sem validade comercial.',9,muted);
 const range=doc.bufferedPageRange();for(let i=0;i<range.count;i++){doc.switchToPage(range.start+i);rule(H-51);txt('GUINDASILVA  |  guindasilva.com.br',L,H-39,C-90,8,true,muted);txt('PÁGINA '+(i+1)+' / '+range.count,R-100,H-39,100,8,false,muted,'right');}
 doc.end();
 }catch(e){reject(e);doc.end();}
});}
