import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';
import { type AiIntakeAdminClient } from './auth.ts';
import { extractProductsWithGemini } from './gemini.ts';
import { createAiIntakeHandler } from './handler.ts';

const handleRequest = createAiIntakeHandler({
  getEnv: (key) => Deno.env.get(key),
  createAdminClient: (supabaseUrl, serviceRoleKey) =>
    createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    }) as unknown as AiIntakeAdminClient,
  extractWithGemini: extractProductsWithGemini,
});

Deno.serve(handleRequest);
