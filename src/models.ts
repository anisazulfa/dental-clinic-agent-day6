import { OpenAIClient } from "@anvia/openai";

const baseUrl = Bun.env.OPENAI_API_BASE_URL;
const apiKey = Bun.env.OPENAI_API_KEY;

if (!baseUrl || !apiKey) {
    throw new Error("Set OPENAI_API_BASE_URL and OPENAI_API_KEY in .env");
}

const client = new OpenAIClient({ baseUrl, apiKey });
const ALLOWED_MODELS = new Set(["gpt-6-luna", "gpt-5.6-sol"]);

export function getSafeModel(modelId: string) {
    if (!ALLOWED_MODELS.has(modelId)) {
        throw new Error(`Model not allowed: ${modelId}`);
    }
    return client.completionModel({ modelId, api: "responses" });
}

export const model = getSafeModel("gpt-6-luna");
