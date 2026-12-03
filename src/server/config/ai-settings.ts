import "server-only";

import { z } from "zod";

import { env } from "@/server/config/env";
import { AI_SETTINGS_KEY } from "@/server/config/managed-settings";
import { db } from "@/server/db/client";
import { reasoningEffortSchema } from "@/server/ai/reasoning";
import { anthropicMaxTokensSchema, DEFAULT_ANTHROPIC_MAX_TOKENS } from "@/server/ai/anthropic-settings";

const defaultModels = {
  openai: "gpt-4o-mini",
  anthropic: "claude-3-5-sonnet-latest",
  gemini: "gemini-2.5-flash",
  custom: "",
};

export const customAiUrlSchema = z.string().trim().max(2048).refine((value) => {
  if (!value) return true;
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:")
      && !url.username && !url.password && !url.search && !url.hash;
  } catch {
    return false;
  }
});

const aiSettingsSchema = z.object({
  provider: z.enum(["openai", "anthropic", "gemini", "custom"]).default("openai"),
  openAiApiKey: z.string().default(""),
  anthropicApiKey: z.string().default(""),
  googleApiKey: z.string().default(""),
  customApiKey: z.string().default(""),
  customBaseUrl: customAiUrlSchema.default(""),
  anthropicMaxTokens: anthropicMaxTokensSchema.default(DEFAULT_ANTHROPIC_MAX_TOKENS),
  models: z.object({
    openai: z.string().trim().min(1).max(200).default(defaultModels.openai),
    anthropic: z.string().trim().min(1).max(200).default(defaultModels.anthropic),
    gemini: z.string().trim().min(1).max(200).default(defaultModels.gemini),
    custom: z.string().trim().max(200).default(defaultModels.custom),
  }).default(defaultModels),
  reasoningEfforts: z.object({
    openai: reasoningEffortSchema.default("default"),
    anthropic: reasoningEffortSchema.default("default"),
    gemini: reasoningEffortSchema.default("default"),
    custom: reasoningEffortSchema.default("default"),
  }).default({ openai: "default", anthropic: "default", gemini: "default", custom: "default" }),
});

export type AiSettings = z.infer<typeof aiSettingsSchema>;

const defaultAiSettings: AiSettings = {
  provider: env.AI_PROVIDER,
  openAiApiKey: env.OPENAI_API_KEY ?? "",
  anthropicApiKey: env.ANTHROPIC_API_KEY ?? "",
  googleApiKey: env.GOOGLE_API_KEY ?? "",
  customApiKey: "",
  customBaseUrl: "",
  anthropicMaxTokens: DEFAULT_ANTHROPIC_MAX_TOKENS,
  models: defaultModels,
  reasoningEfforts: { openai: "default", anthropic: "default", gemini: "default", custom: "default" },
};

export async function getAiSettings(): Promise<AiSettings> {
  let setting = null;

  try {
    setting = await db.appSetting.findUnique({
      where: {
        key: AI_SETTINGS_KEY,
      },
    });
  } catch {
    return defaultAiSettings;
  }

  if (!setting) {
    return defaultAiSettings;
  }

  const parsed = aiSettingsSchema.safeParse(setting.value);
  if (!parsed.success) {
    return defaultAiSettings;
  }

  return {
    provider: parsed.data.provider,
    openAiApiKey: parsed.data.openAiApiKey.trim(),
    anthropicApiKey: parsed.data.anthropicApiKey.trim(),
    googleApiKey: parsed.data.googleApiKey.trim(),
    customApiKey: parsed.data.customApiKey.trim(),
    customBaseUrl: parsed.data.customBaseUrl,
    anthropicMaxTokens: parsed.data.anthropicMaxTokens,
    models: parsed.data.models,
    reasoningEfforts: parsed.data.reasoningEfforts,
  };
}

export { aiSettingsSchema, defaultAiSettings };
