const DAY=86400000;
export function dateKey(v){return typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v?v:null;}
export function rentalDays(start,end){if(!dateKey(start)||!dateKey(end)||start>end)throw Object.assign(Error('Informe um período válido'),{status:400});const n=(Date.parse(end)-Date.parse(start))/DAY+1;if(n>366)throw Object.assign(Error('Período máximo de 366 dias'),{status:400});return n;}
export function addDays(key,n){return new Date(Date.parse(key)+n*DAY).toISOString().slice(0,10);}
export function brazilToday(){return new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());}
export function parseDate(text){const raw=String(text||'').trim();if(raw.startsWith('date_'))return dateKey(raw.slice(5).replaceAll('_','-'));const m=raw.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);return dateKey(m?m[3]+'-'+m[2]+'-'+m[1]:raw);}
export const fmtDate=k=>k.split('-').reverse().join('/');
export const rentalMultiplier=(item,start,end)=>item.unit==='Diária'&&start&&end?rentalDays(start,end):1;
