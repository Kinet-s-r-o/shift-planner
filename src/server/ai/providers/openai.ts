import OpenAI from "openai";
import { z } from "zod";

import type { AiProvider, ScheduleDraftInput, ScheduleDraftOutput } from "@/server/ai/contracts";
import { buildScheduleGenerationPrompt, getScheduleGenerationSystemPrompt, parseScheduleGenerationResponse } from "@/server/ai/schedule-generation";
import type { ReasoningEffort } from "@/server/ai/reasoning";

export const customOpenAiFetch: typeof fetch = (input, init) => fetch(input, { ...init, redirect: "error" });

const completionResponseSchema = z.object({
  choices: z.array(z.object({
    message: z.object({ content: z.string().nullable().optional() }).nullable().optional(),
    finish_reason: z.string().nullable().optional(),
  })).min(1),
});

export class OpenAiScheduleResponseError extends Error {
  constructor(readonly reason: "invalid" | "empty" | "length") {
    super(`OpenAI-compatible schedule response error: ${reason}.`);
    this.name = "OpenAiScheduleResponseError";
  }
}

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
    const response: unknown = this.reasoningEffort === "default"
      ? await this.client.chat.completions.create(request)
      : await this.client.post<typeof request & { reasoning_effort: Exclude<ReasoningEffort, "default"> }, OpenAI.Chat.Completions.ChatCompletion>("/chat/completions", {
        body: { ...request, reasoning_effort: this.reasoningEffort },
      });
    let payload: unknown = response;
    if (typeof response === "string") {
      try {
        payload = JSON.parse(response);
      } catch {
        console.error("[ai:openai] Schedule response was not valid JSON.", { provider: this.name, model: this.model });
        throw new OpenAiScheduleResponseError("invalid");
      }
    }

    const parsed = completionResponseSchema.safeParse(payload);
    if (!parsed.success) {
      console.error("[ai:openai] Schedule response had an invalid completion structure.", {
        provider: this.name,
        model: this.model,
        responseType: payload === null ? "null" : Array.isArray(payload) ? "array" : typeof payload,
        choicesType: typeof payload === "object" && payload !== null && "choices" in payload
          ? Array.isArray(payload.choices) ? "array" : typeof payload.choices
          : "missing",
      });
      throw new OpenAiScheduleResponseError("invalid");
    }

    const choice = parsed.data.choices[0];
    if (choice.finish_reason === "length") {
      console.error("[ai:openai] Schedule response reached the output token limit.", { provider: this.name, model: this.model });
      throw new OpenAiScheduleResponseError("length");
    }

    const content = choice.message?.content;
    if (!content?.trim()) {
      console.error("[ai:openai] Schedule response contained no text.", { provider: this.name, model: this.model });
      throw new OpenAiScheduleResponseError("empty");
    }

    return parseScheduleGenerationResponse(content);
  }
}
