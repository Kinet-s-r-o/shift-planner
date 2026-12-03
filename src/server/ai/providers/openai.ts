import OpenAI from "openai";

import type { AiProvider, ScheduleDraftInput, ScheduleDraftOutput } from "@/server/ai/contracts";
import { buildScheduleGenerationPrompt, getScheduleGenerationSystemPrompt, parseScheduleGenerationResponse } from "@/server/ai/schedule-generation";
import type { ReasoningEffort } from "@/server/ai/reasoning";

export const customOpenAiFetch: typeof fetch = (input, init) => fetch(input, { ...init, redirect: "error" });

export class OpenAiProvider implements AiProvider {
  readonly name: "openai" | "custom";
  private readonly client: OpenAI;

  constructor(apiKey: string, private readonly model: string, baseURL?: string, private readonly reasoningEffort: ReasoningEffort = "default") {
    this.name = baseURL ? "custom" : "openai";
    this.client = new OpenAI({ apiKey, ...(baseURL ? { baseURL, fetch: customOpenAiFetch } : {}) });
  }

  async generateScheduleDraft(input: ScheduleDraftInput): Promise<ScheduleDraftOutput> {
    const request = {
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
      ] satisfies OpenAI.Chat.Completions.ChatCompletionMessageParam[],
    };
    const response = this.reasoningEffort === "default"
      ? await this.client.chat.completions.create(request)
      : await this.client.post<typeof request & { reasoning_effort: Exclude<ReasoningEffort, "default"> }, OpenAI.Chat.Completions.ChatCompletion>("/chat/completions", {
        body: { ...request, reasoning_effort: this.reasoningEffort },
      });
    const content = response.choices[0]?.message?.content;

    if (!content) {
      throw new Error("OpenAI returned an empty schedule response.");
    }

    return parseScheduleGenerationResponse(content);
  }
}
