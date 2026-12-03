import OpenAI from "openai";

import type { AiProvider, ScheduleDraftInput, ScheduleDraftOutput } from "@/server/ai/contracts";
import { buildScheduleGenerationPrompt, getScheduleGenerationSystemPrompt, parseScheduleGenerationResponse } from "@/server/ai/schedule-generation";

export const customOpenAiFetch: typeof fetch = (input, init) => fetch(input, { ...init, redirect: "error" });

export class OpenAiProvider implements AiProvider {
  readonly name: "openai" | "custom";
  private readonly client: OpenAI;

  constructor(apiKey: string, private readonly model: string, baseURL?: string) {
    this.name = baseURL ? "custom" : "openai";
    this.client = new OpenAI({ apiKey, ...(baseURL ? { baseURL, fetch: customOpenAiFetch } : {}) });
  }

  async generateScheduleDraft(input: ScheduleDraftInput): Promise<ScheduleDraftOutput> {
    const response = await this.client.chat.completions.create({
      model: this.model,
      ...(this.name === "openai" ? { response_format: {
        type: "json_object",
      } as const } : {}),
      messages: [
        {
          role: "system",
          content: getScheduleGenerationSystemPrompt(),
        },
        {
          role: "user",
          content: buildScheduleGenerationPrompt(input),
        },
      ],
    });
    const content = response.choices[0]?.message?.content;

    if (!content) {
      throw new Error("OpenAI returned an empty schedule response.");
    }

    return parseScheduleGenerationResponse(content);
  }
}
