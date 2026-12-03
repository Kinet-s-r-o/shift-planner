import "server-only";

import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { z } from "zod";

import type { AiSettings } from "@/server/config/ai-settings";
import { customOpenAiFetch } from "@/server/ai/providers/openai";
import { getDocumentedReasoningEfforts, getReportedReasoningEfforts, type ExplicitReasoningEffort } from "@/server/ai/reasoning";

export type AiModelOption = { value: string; label: string; reasoningEfforts: ExplicitReasoningEffort[] };

const geminiResponseSchema = z.object({
  models: z.array(z.object({
    name: z.string().startsWith("models/"),
    displayName: z.string().optional(),
    supportedGenerationMethods: z.array(z.string()),
  })).optional(),
  nextPageToken: z.string().optional(),
});

export async function listAiModels(provider: AiSettings["provider"], apiKey: string, customBaseUrl?: string): Promise<AiModelOption[]> {
  const models: AiModelOption[] = [];

  if (provider === "openai" || provider === "custom") {
    if (provider === "custom" && !customBaseUrl) throw new Error("Custom API URL is missing.");
    const client = new OpenAI({
      apiKey,
      ...(provider === "custom" ? { baseURL: customBaseUrl, fetch: customOpenAiFetch } : { fetch: globalThis.fetch }),
    });
    for await (const model of client.models.list()) {
      const reported = getReportedReasoningEfforts(model);
      models.push({ value: model.id, label: model.id, reasoningEfforts: reported ?? (provider === "openai" ? getDocumentedReasoningEfforts("openai", model.id) : []) });
    }
  } else if (provider === "anthropic") {
    const client = new Anthropic({ apiKey, fetch: globalThis.fetch });
    for await (const model of client.models.list({ limit: 100 }, { headers: { "anthropic-version": "2026-10-21" } })) {
      models.push({ value: model.id, label: `${model.display_name} (${model.id})`, reasoningEfforts: getReportedReasoningEfforts(model) ?? [] });
    }
  } else {
    let pageToken: string | undefined;
    do {
      const url = new URL("https://generativelanguage.googleapis.com/v1beta/models");
      url.searchParams.set("pageSize", "100");
      if (pageToken) url.searchParams.set("pageToken", pageToken);
      const response = await fetch(url, { headers: { "x-goog-api-key": apiKey }, cache: "no-store" });
      if (!response.ok) throw new Error(`Gemini model listing failed with status ${response.status}.`);
      const page = geminiResponseSchema.parse(await response.json());
      for (const model of page.models ?? []) {
        if (model.supportedGenerationMethods.includes("generateContent")) {
          const value = model.name.slice("models/".length);
          models.push({ value, label: model.displayName ? `${model.displayName} (${value})` : value, reasoningEfforts: getDocumentedReasoningEfforts("gemini", value) });
        }
      }
      pageToken = page.nextPageToken;
    } while (pageToken);
  }

  return models.sort((a, b) => a.label.localeCompare(b.label));
}
