# Plano técnico inicial

Fontes analisadas: pesmetalsite/pesmetal-api (src/index.ts, routes/quotes.ts, contacts.ts, appointments.ts e package.json); pesmetalsite/Pesmetal-site (package.json e README). Reuso condicionado à autorização de licenciamento e revisão de segurança. Não copiar dados, credenciais, identidade, instâncias ou banco de origem.

## Prioridades
1. Migrar autenticação, contatos, Kanban, conversas, orçamento PDF e agenda; verificar dependências e testes.
2. Frota: cadastro, fotos, placa, categoria, descrição, capacidade, documentos, operações, manutenção e disponibilidade por intervalo. Reservas concorrentes bloqueadas no PostgreSQL.
3. Orçamento: gerar PDF imutável por revisão; criar dois jobs independentes (WhatsApp/e-mail), chave idempotente por revisão/canal/destinatário; registrar estado, tentativa, identificador do provedor e falhas. Reenviar apenas canal falho. Validar destinatários e autorização. Não confundir aceitação pelo provedor com entrega.
4. IA: consultar somente catálogo autorizado e disponibilidade na data pedida; não inventar especificações, não selecionar equipamento como tecnicamente seguro, encaminhar à equipe técnica. Sem disponibilidade, oferecer consulta humana. Não expor placas ou documentos internos.
5. Site separado com catálogo público e formulários; SEO inicial. Não criar guias próprias para site ou SEO.
6. Permissões por ação, auditoria, isolamento de dados, autenticação sem senha padrão, backup e testes antes de deploy.

## Aceite mínimo
- Cadastro de equipamento e bloqueio de manutenção.
- Consulta exclui reservas conflitantes e equipamentos inativos.
- Duplo clique não duplica envio de orçamento; falha parcial permite retry independente.
- IA transfere atendimento e não confirma capacidade técnica.
- Nenhum dado ou segredo da Pesmetal presente.
