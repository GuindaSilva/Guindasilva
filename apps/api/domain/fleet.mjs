export function interval(start,end) {
  if(typeof start!=='string'||typeof end!=='string'||!/(Z|[+-]\d\d:\d\d)$/.test(start)||!/(Z|[+-]\d\d:\d\d)$/.test(end)) throw new Error('Informe início e fim com fuso horário');
  const a=Date.parse(start),b=Date.parse(end);
  if(!Number.isFinite(a)||!Number.isFinite(b)||a>=b) throw new Error('Período inválido');
  return [a,b];
}
export function availableEquipment(equipment,blocks,{category,start,end}) {
  const [a,b]=interval(start,end);
  return equipment.filter(e=>e.active===true&&e.ai_visible===true&&(!category||e.category===category)&&!blocks.some(x=>{
    if(x.equipment_id!==e.id||x.active===false)return false;
    try {const [c,d]=interval(x.start,x.end);return a<d&&c<b;}catch{return true;}
  })).map(({id,name,category,brand,model,description,capacity_t,public_media=[]})=>({id,name,category,brand,model,description,capacity_t,public_media:public_media.filter(m=>m.public_visible===true).map(({url,media_type})=>({url,media_type}))}));
}
