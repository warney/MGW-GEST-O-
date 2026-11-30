# Auditoria técnica MGW — Fase 1: reconciliação GitHub / Supabase

Data da verificação: 30/11/2026  
Repositório: `warney/MGW-GEST-O-`  
Projeto Supabase: `rlinibriiwbkdqjrfapd`  
Branch de trabalho: `audit/phase1-supabase-reconciliation`

## Escopo e segurança

- Nenhuma migration histórica foi reaplicada em lote.
- Nenhum registro de cliente, estabelecimento, produto, pedido ou assinatura foi alterado.
- Não houve deploy na Vercel.
- As quatro funções listadas adiante foram reconciliadas diretamente no Supabase.
- A migration de Web Push foi aplicada de forma idempotente e registrada no histórico com o nome `web_push_reliability_and_logs_reconciled`.

## Inventário de migrations

- Arquivos no GitHub `main`: 64.
- Registros no histórico Supabase antes da reconciliação: 72.
- Nomes presentes nos dois lados: 56.
- Nomes comuns com versão diferente: 33.
- Mesma versão e mesmo nome: 23.
- Arquivos somente no GitHub: 8.
- Registros somente no Supabase: 16.
- Após aplicar a migration reconciliada, o histórico Supabase passou a ter 73 registros.

**Interpretação:** diferenças de nome/versão não significam automaticamente que o SQL esteja ausente. Foram consultados objetos reais do banco antes de qualquer ação. Não se deve executar os 8 arquivos locais em lote nem alterar manualmente o histórico para forçar igualdade.

### Arquivos locais sem nome correspondente no histórico remoto

1. `20261118202000_web_push_order_notifications.sql`
2. `20261119000001_etapa2_multi_tenant_hardening_and_saas_alignment.sql`
3. `20261119000002_etapa2_1_security_and_consistency_fixes.sql`
4. `20261119000003_etapa2_manaus_timezone_and_final_consistency.sql`
5. `20261122170000_complete_categories_addons_order_validation.sql`
6. `20261124120000_web_push_reliability_and_logs.sql`
7. `20261125120000_billing_super_admin_consistency.sql`
8. `20261126160000_mgw_partner_pix_plain_storage.sql`

As consultas de produção confirmaram a presença de objetos centrais desses conjuntos: funções de onboarding e pedidos, validação de fuso horário, funções de cobrança e Super Admin, snapshot de adicionais, ordenação de categorias, tabela de inscrições push e coluna Pix. Isso não substitui uma comparação completa de cada definição SQL.

### Registros remotos sem arquivo com o mesmo nome no GitHub

- `20261122184923 public_menu_addon_validation_and_order_snapshots`
- `20261122185413 validate_only_active_product_addon_groups`
- `20261123232150 mgw_subscription_environment_isolation`
- `20261124164208 restore_is_tenant_billing_active_for_public_orders`
- `20261124200851 mgw_subscription_cancel_paid_through`
- `20261124203828 admin_flexible_subscription_expiry`
- `20261125034835 restore_owner_billing_recovery_after_trial_expiry`
- `20261125041922 billing_super_admin_consistency_and_payment_recovery`
- `20261125041949 billing_admin_pending_and_exemption_safety`
- `20261126045633 establishment_reviews_foundation`
- `20261126045908 establishment_reviews_tenant_policy_hardening`
- `20261126045952 establishment_reviews_immutable_submission`
- `20261126050813 public_review_invitation_flow`
- `20261126051250 review_invitation_reissue_hardening`
- `20261126052145 public_establishment_reviews_read`
- `20261126141120 quick_sales_customer_and_receipt`

O banco contém as tabelas e RPCs de avaliações/reconvites, além de tabelas de recebimento de compras. Esses recursos precisam de rastreabilidade de origem e comparação com a aplicação antes de serem considerados concluídos ou removidos.

## Edge Functions — reconciliação executada

Inventário remoto: 9 funções ativas. O repositório continha 8 diretórios de função; faltava o arquivo da função de cancelamento.

| Função | Antes | Ação |
|---|---:|---|
| `send-order-push` | v15 | Implantada versão do GitHub com diagnóstico, teste e logs |
| `menu-storage` | v20 | Implantada versão do GitHub com validação de tenant e CORS |
| `get-mp-subscription-status` | v13 | Implantada versão do GitHub, incluindo `current_period_start` |
| `cancel-mp-subscription` | v10 | Código recuperado da função ativa, salvo no GitHub e redeploy idêntico |

Versões após a reconciliação:

- `send-order-push`: v16, ACTIVE, JWT desativado (webhook autenticado pelo segredo próprio).
- `menu-storage`: v21, ACTIVE, JWT desativado (valida sessão e papel internamente).
- `get-mp-subscription-status`: v14, ACTIVE, JWT obrigatório.
- `cancel-mp-subscription`: v11, ACTIVE, JWT obrigatório.

As outras cinco funções já tinham código idêntico entre produção e GitHub e não foram alteradas.

## Web Push — migration aplicada

Arquivo de referência: `20261124120000_web_push_reliability_and_logs.sql`.

Nome registrado no Supabase: `web_push_reliability_and_logs_reconciled`.

Verificações posteriores:
- `order_push_delivery_logs` existe.
- Política `tenant_push_subscriptions_manage_own_by_role` existe.
- RPC `get_tenant_push_devices` existe.
- Dispatcher `dispatch_new_order_push()` usa timeout de 10.000 ms.
- Histórico Supabase contém a nova migration.

A tabela de logs não foi adicionada à publicação Realtime por essa migration; o SQL de referência não solicita essa publicação. Não é uma falha da aplicação desta migration.

**Limitação:** não foi disparado pedido artificial em estabelecimento real. A implantação da função foi confirmada, mas o fluxo ponta a ponta de entrega de push ainda requer teste controlado com dispositivo de homologação.

## Pendências para encerrar a Fase 1

1. Comparar integralmente os 33 pares de migrations com versões diferentes, incluindo hashes/conteúdo de origem quando recuperáveis.
2. Identificar a origem e o SQL exato dos 16 registros remotos sem arquivo correspondente.
3. Determinar se avaliações, convites de avaliação e recebimento de compras são recursos ativos da aplicação ou apenas estruturas de banco.
4. Validar nomes e presença dos secrets de Edge Functions sem revelar valores. Em especial, o dispatcher lê `mgw_push_webhook_secret` do Vault e a Edge Function valida `PUSH_WEBHOOK_SECRET`; confirmar que os valores configurados correspondem.
5. Rodar validação Deno/TypeScript das quatro funções e teste integrado controlado de Web Push.
6. Adicionar lockfile próprio do projeto `apps/mgw-admin` e CI obrigatório para build/testes.

## Decisão

A reconciliação inicial de Edge Functions e Web Push foi executada. A sincronização completa do histórico de migrations **não está concluída** e não deve ser forçada por renomeação ou replay cego. Nenhuma alteração foi feita em `main`; as alterações versionadas desta etapa ficam na branch de auditoria até revisão.
