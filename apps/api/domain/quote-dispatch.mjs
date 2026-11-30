export function planDispatch({quoteId,revision,documentKey,email,phone}) {
 if(!quoteId||!revision||!documentKey) throw new Error('Orçamento e revisão obrigatórios');
 const jobs=[],issues=[];
 const mail=String(email||'').trim();
 const raw=String(phone||'').trim();
 let digits=/^\+?[\d\s().-]+$/.test(raw)?raw.replace(/\D/g,''):'';
 if(digits.length===10||digits.length===11)digits='55'+digits;
 const job=(channel,recipient)=>({quote_id:quoteId,revision,document_key:documentKey,channel,recipient,state:'queued'});
 if(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail))jobs.push(job('email',mail));else issues.push({channel:'email',reason:'E-mail inválido ou ausente'});
 if(/^55[1-9]\d{9,10}$/.test(digits))jobs.push(job('whatsapp',digits));else issues.push({channel:'whatsapp',reason:'Telefone inválido ou ausente'});
 return {jobs,issues};
}
export function retryable(job){return job.state==='failed';}
// Persist both jobs transactionally with UNIQUE(quote_id,revision,channel,recipient).
// A worker must claim rows atomically; ambiguous provider responses require reconciliation, not automatic retry.
