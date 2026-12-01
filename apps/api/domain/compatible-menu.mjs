// Plain-text pilot menus avoid native interactive payloads unsupported by some linked devices.
export function compatibleReply(reply){
 if(!reply)return {reply,choices:[]};
 const choices=reply.calendarUrl?[{id:'choose_list',label:'Escolher datas por lista'},{id:'human',label:'Falar com atendente'}]:(reply.options||[]);
 if(!choices.length&&!reply.calendarUrl)return {reply,choices};
 const text=[reply.text,reply.calendarUrl?'Selecione o período pelo calendário:\n'+reply.calendarUrl:'',choices.length?choices.map((o,i)=>(i+1)+'. '+o.label).join('\n')+'\n\nDigite o número da opção desejada.':''].filter(Boolean).join('\n\n');
 return {reply:{text},choices:choices.map(o=>({id:o.id,label:o.label}))};
}
export function compatibleInput(state,input){
 const raw=String(input||'').trim(),options=state?.desktopChoices;
 if(!Array.isArray(options)||!options.length)return raw;
 // Quantity menus use position, not the arbitrary amount, except after "Outra quantidade".
 if(/^\d{1,2}$/.test(raw)){const i=Number(raw)-1;if(i>=0&&i<options.length)return options[i].id;}
 const found=options.find(o=>o.label.toLocaleLowerCase('pt-BR')===raw.toLocaleLowerCase('pt-BR'));
 return found?.id||raw;
}
