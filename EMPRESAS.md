# GlobalTools Empresas — implantação
O produto acrescenta a área `empresas.html` ao **mesmo** projeto financeiro, com autenticação e empresas existentes. Não altera os produtos legados, a venda das planilhas ou o webhook financeiro anterior. O aplicativo Android/iOS por enquanto é uma PWA instalável pelo navegador (não um APK/AAB de loja).

## Banco
Aplicar `supabase/enterprise.sql` após confirmar a estrutura do projeto Supabase original. O script cria as tabelas e políticas RLS, bucket privado para PDF/imagem, limites transacionais por plano e auditoria de registro. Não execute o schema financeiro inicial sobre o banco já existente.
- Free: 1 empresa, 1 usuário, 10 documentos, 5 fornecedores, 5 compras, 20 materiais, 5 ordens, 5 indicadores, 30 lançamentos financeiros, 10 contas a pagar, 2 cadastros por tipo de conta/cartão/centro de custos.
- Básico: R$ 79/mês; 1 empresa, 3 usuários; 100 documentos, 50 fornecedores, 100 compras, 200 materiais, 100 ordens, 30 indicadores.
- Pro: R$ 149/mês; 3 empresas, 10 usuários por empresa; 500 documentos, 300 fornecedores, 1.000 compras e materiais, 1.000 ordens, 100 indicadores.
- Empresarial: R$ 299/mês; 10 empresas, 25 usuários por empresa; 3.000 documentos, 2.000 fornecedores, 5.000 compras/materiais/ordens, 500 indicadores.
- Assinaturas legadas válidas mantêm os benefícios financeiros. Downgrade mantém os registros; novas inclusões obedecem aos limites.
- A equipe utiliza contas previamente cadastradas e confirmadas. O proprietário concede acesso por e-mail, com papéis de operador, gestor e consulta. 
- A área Financeiro existente ainda abre a empresa principal do proprietário, não a filial selecionada em Empresas.

## Stripe: preparação segura
A função nova `gt-billing` tem autenticação própria (JWT validado com Auth), checkout e portal, reconciliação por webhook assinado e bloqueio para revisão de chargebacks/reembolsos. **Não habilitar em produção antes de testes de ponta a ponta.** A cobrança antiga não é afetada.
1. Use um sandbox Stripe isolado. Crie produtos separados, GlobalTools Básico (7900 BRL), Profissional (14900 BRL) e Empresarial (29900 BRL), preços mensais recorrentes. Configure o Customer Portal com trocas e cancelamento e os preços permitidos.
2. Configure secrets Supabase: `GT_PUBLIC_URL` (domínio real, sem barra final), `GT_STRIPE_API_KEY` (chave restrita do ambiente), `GT_STRIPE_PRICE_BASIC`, `GT_STRIPE_PRICE_PRO`, `GT_STRIPE_PRICE_BUSINESS`, `GT_STRIPE_WEBHOOK_SECRET`, `GT_BILLING_MODE=test`. Não use segredos no Git. Configure também os redirecionamentos no Supabase Auth.
3. Publique a função `gt-billing` com a verificação JWT do gateway desligada, pois o código valida o JWT em rotas do usuário e a assinatura Stripe no webhook. A URL do webhook é /functions/v1/gt-billing. Eventos: checkout.session.completed, checkout.session.async_payment_succeeded, customer.subscription.created/updated/deleted, invoice.paid, invoice.payment_failed, invoice.payment_action_required, charge.dispute.created, charge.refunded, radar.early_fraud_warning.created.
4. Teste checkout, renovação, falha de pagamento, cancelamento, reembolso, troca via portal e limites pagos no banco. Valide assinaturas, isolamento dos dados e cadastro de usuários. Em especial, sandbox deve usar base de staging separada; nunca dar privilégios de produção por pagamentos de teste. Só então repetir com secrets live e `GT_BILLING_MODE=live`.
5. Revise os impostos e Stripe Tax com contador antes de ativar cobrança. Não está ativada coleta automática de impostos.

## Alertas e próximos passos
Painel de alertas por vencimento (até 30 dias), estoque mínimo, compartilhamento manual no WhatsApp, exportação CSV e impressão em PDF já disponíveis. Disparo automático de WhatsApp/e-mail e leitura de PDF por IA exigem provedores autorizados, consentimento apropriado, configuração de secrets, limites de uso e testes; não são anunciados como ativos.

## Publicação
O Node serve a rota `/empresas.html` e manifest PWA. O deploy deve aplicar o commit ao aplicativo existente no iContainer e conservar as variáveis e volumes atuais. O GitHub Pages não substitui o servidor das planilhas nem o domínio do VPS. Não publicar arquivos privados ou segredos.

## Extensões de automação
Aplique também `supabase/enterprise-automation.sql`. A análise de texto de documentos (sem OCR) possui confirmação explícita e cota mensal por empresa: 20/100/300 nos planos Básico/Pro/Empresarial; o plano gratuito não envia texto ao provedor. Publique `gt-assistant` (com JWT validado na própria função) e configure `GT_GROQ_API_KEY` e `GT_GROQ_MODEL`. Revise privacidade e quais dados podem ser enviados antes de ativar.
A função `gt-reminders` envia um único resumo diário para o proprietário das empresas pagas que aceitam receber e-mail. Requer `GT_REMINDER_JOB_SECRET`, `RESEND_API_KEY`, `GT_REMINDER_FROM` (remetente verificado) e `GT_PUBLIC_URL`; configure um agendamento diário autenticado, com o segredo em cofre, chamando POST /functions/v1/gt-reminders. O código não dispara mensagens sem configuração e opt-in. O WhatsApp continua compartilhamento manual; disparo automático exige WhatsApp Business API e modelos de mensagem aprovados.
