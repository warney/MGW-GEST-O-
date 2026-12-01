import { GoogleGenAI, ThinkingLevel, Type } from 'npm:@google/genai@2.32.0';
import { type AuthoritativeSegment } from './auth.ts';
import {
  type GeminiExtractionOutput,
  runGeminiExtractionPipeline,
} from './geminiCore.ts';
import { type ValidatedIntakeRequest } from './validator.ts';

export async function extractProductsWithGemini(params: {
  apiKey: string;
  request: ValidatedIntakeRequest;
  segment: AuthoritativeSegment;
  existingCategories: readonly string[];
}): Promise<GeminiExtractionOutput> {
  return runGeminiExtractionPipeline({
    request: params.request,
    segment: params.segment,
    existingCategories: params.existingCategories,
    deps: {
      apiKey: params.apiKey,
      createClient: ({ apiKey, httpOptions }) =>
        new GoogleGenAI({
          apiKey,
          httpOptions,
        }) as unknown as {
          models: {
            generateContent(req: Record<string, unknown>): Promise<{ text?: string }>;
          };
        },
      schemaTypes: Type,
      thinkingLevelLow: ThinkingLevel.LOW,
    },
  });
}
