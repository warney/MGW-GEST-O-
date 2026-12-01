# Publicação de Produção — MGW AI (Assistente de Cadastro de Produtos)

Este documento reúne o checklist técnico para publicar o módulo **MGW AI** (Fases 1 a 4) sem impactar os demais módulos do **MGW Gestão**.

## 1. Alvos oficiais
- **Repositório GitHub**: `warney/MGW-GEST-O-` (branch `main`)
- **Frontend (Vercel)**: build padrão `npm run build` (`vite build`)
- **Projeto Supabase**: `rlinibriiwbkdqjrfapd`
- **Edge Function**: `mgw-ai-product-intake` (`verify_jwt = false` em `supabase/config.toml`; a função exige JWT válido, e-mail confirmado, vínculo ativo em `tenant_members` com role `owner | admin | manager`, tenant `active` e assinatura/isenção válida)

## 2. Arquivos incluídos na entrega
- **Backend / Edge Function**:
  - `supabase/functions/mgw-ai-product-intake/index.ts`
  - `supabase/functions/mgw-ai-product-intake/handler.ts`
  - `supabase/functions/mgw-ai-product-intake/auth.ts`
  - `supabase/functions/mgw-ai-product-intake/validator.ts`
  - `supabase/functions/mgw-ai-product-intake/geminiCore.ts`
  - `supabase/functions/mgw-ai-product-intake/gemini.ts`
  - `supabase/config.toml` (seção `[functions.mgw-ai-product-intake]`)
- **Frontend**:
  - `src/services/mgwAiProductIntakeService.ts`
  - `src/utils/mgwAiProductIntake.ts`
  - `src/utils/mgwAiProductIntelligence.ts`
  - `src/components/MgwAiProductIntakeModal.tsx`
  - `src/components/ProductsCombosManager.tsx` (botão `Cadastrar com IA` condicionado a `canWriteCatalog`)
  - `src/components/SettingsView.tsx` (repassa `canWriteCatalog`)
  - `metadata.json` (`MAJOR_CAPABILITY_SERVER_SIDE_GEMINI_API`)
- **Testes automatizados**:
  - `supabase/functions/mgw-ai-product-intake/intake.test.ts`
  - `src/services/mgwAiProductIntake.test.ts`
  - `src/services/mgwAiProductIntelligence.test.ts`

## 3. Migrations e pré-requisitos de banco
- **O MGW AI não cria nenhuma migration SQL nova** nem tabelas paralelas de produtos.
- Utiliza exclusivamente as tabelas oficiais existentes (`tenants`, `tenant_members`, `subscriptions`, `product_categories`, `products`) em modo **somente leitura** na Edge Function e os fluxos oficiais de gravação já existentes no frontend após aprovação humana explícita.
- **Pré-requisito já documentado fora do escopo do MGW AI**: para estabelecimentos do segmento **Adega** utilizarem `business_segment` e o fluxo integrado (`adega_upsert_integrated_product`), as migrations das Etapas 2+ e `20261130120000_adega_integrated_product_inventory.sql` precisam estar aplicadas no projeto `rlinibriiwbkdqjrfapd`. Para **Lanchonete**, o fluxo usa `products` oficial com retrocompatibilidade.

## 4. Secrets obrigatórios no Supabase (`rlinibriiwbkdqjrfapd`)
Configurar exclusivamente via painel do Supabase ou CLI (`supabase secrets set`) antes ou no momento do deploy da Edge Function:
- `GEMINI_API_KEY` **(obrigatório)**: chave de servidor da Gemini API. Sem ela, a função responde explicitamente com HTTP `503` (`ai_not_configured`).
  - Nunca colocar `GEMINI_API_KEY` no frontend, em `VITE_*` ou em arquivos versionados no GitHub.
  - Não alterar `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` já provisionados pelo ambiente Supabase Edge Functions.
- `ALLOWED_ORIGINS` *(opcional recomendado)*: caso utilize domínios customizados adicionais além de `https://mgwgestao.com.br`, `https://app.mgwgestao.com.br`, `https://www.mgwgestao.com.br`, `https://mgw-gest-o.vercel.app` e previews `*.run.app` / `mgw-gest-*-warney-fernandes-projects.vercel.app`.

## 5. Ordem segura de publicação (quando autorizada)
1. Confirmar que não existem secrets sensíveis no diff do GitHub (`warney/MGW-GEST-O-`, branch `main`).
2. Configurar `GEMINI_API_KEY` no projeto Supabase `rlinibriiwbkdqjrfapd`.
3. Publicar a Edge Function:
   ```bash
   supabase functions deploy mgw-ai-product-intake --project-ref rlinibriiwbkdqjrfapd
   ```
4. Publicar o frontend via push na branch `main` (Vercel conectado a `warney/MGW-GEST-O-`).
5. Smoke test pós-publicação:
   - Conta **Lanchonete** (owner/manager): abrir Catálogo -> `Cadastrar com IA` -> testar texto, imagem, planilha e áudio -> revisar e salvar 2 itens.
   - Conta **Adega** (owner/manager): abrir Catálogo -> `Cadastrar com IA` -> validar campos de Adega, duplicidades, sugestões e salvamento com `initialStock = null` sem alterar estoque existente.
   - Conta **staff** (sem `catalog:write`): confirmar que o botão `Cadastrar com IA` não aparece e que chamadas diretas retornam HTTP `403`.
