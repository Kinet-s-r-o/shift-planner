"use server";

import { z } from "zod";

import { listAiModels } from "@/server/ai/models";
import { getCurrentUser } from "@/server/auth";
import { requirePermission } from "@/server/auth/access";
import { getAiSettings } from "@/server/config/ai-settings";

export async function loadAiModels(providerInput: string) {
  requirePermission(await getCurrentUser(), "settings:edit");
  const provider = z.enum(["openai", "anthropic", "gemini", "custom"]).parse(providerInput);
  const settings = await getAiSettings();
  const apiKey = provider === "openai" ? settings.openAiApiKey
    : provider === "anthropic" ? settings.anthropicApiKey
    : provider === "gemini" ? settings.googleApiKey : settings.customApiKey;

  if (!apiKey) return { status: "missing-key" as const };
  if (provider === "custom" && !settings.customBaseUrl) return { status: "missing-url" as const };

  try {
    return { status: "success" as const, models: await listAiModels(provider, apiKey, settings.customBaseUrl) };
  } catch {
    console.error(`Failed to load ${provider} models.`);
    return { status: "error" as const };
  }
}
