-- Update the saved master workflow without changing its connections or activation.
WITH changed AS (
 SELECT w.id,w.revision,jsonb_set(w.definition,'{nodes}',(
  SELECT jsonb_agg(CASE
   WHEN n->>'type'='human' THEN n || jsonb_build_object('title','Transferir para atendente','message','Estamos te transferindo para um atendente, que dará continuidade ao seu atendimento.')
   WHEN n->>'type'='check' THEN n || jsonb_build_object('available','Perfeito! Acabei de verificar que temos a quantidade de equipamentos solicitada disponível para locação no período informado.','unavailable','Infelizmente, não temos a quantidade solicitada para esse período. Temos apenas {disponiveis} para locação. Você gostaria de alterar o período ou a quantidade?','zero','Infelizmente, não temos nenhum equipamento disponível para esse período. Você gostaria de escolher outro período de locação?','unverified','Não consegui confirmar a disponibilidade para o período solicitado no sistema.')
   ELSE n END ORDER BY ord)
  FROM jsonb_array_elements(w.definition->'nodes') WITH ORDINALITY AS x(n,ord)
 )) AS definition
 FROM gs_workflows w WHERE w.owner_id='admin' AND w.name='Atendimento principal'
), updated AS (
 UPDATE gs_workflows w SET definition=c.definition,revision=w.revision+1,updated_at=now()
 FROM changed c WHERE w.id=c.id RETURNING w.id,w.revision
)
UPDATE gs_rental_requests r SET state=jsonb_set(r.state,'{workflowRevision}',to_jsonb(u.revision))
FROM updated u WHERE r.state->>'workflowId'=u.id::text AND r.state->>'workflowRevision'=(u.revision-1)::text;
