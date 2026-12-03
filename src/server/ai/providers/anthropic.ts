import Anthropic from "@anthropic-ai/sdk";

import type { AiProvider, ScheduleDraftInput, ScheduleDraftOutput } from "@/server/ai/contracts";
import { buildScheduleGenerationPrompt, getScheduleGenerationSystemPrompt, parseScheduleGenerationResponse } from "@/server/ai/schedule-generation";

export class AnthropicScheduleResponseError extends Error {
  constructor(readonly reason: "empty" | "max_tokens") {
    super(reason === "max_tokens" ? "Anthropic schedule response reached the output token limit." : "Anthropic returned no text for the schedule response.");
    this.name = "AnthropicScheduleResponseError";
  }
}

export class AnthropicProvider implements AiProvider {
  readonly name = "anthropic" as const;
  private readonly client: Anthropic;

  constructor(apiKey: string, private readonly model: string) {
    this.client = new Anthropic({ apiKey });
  }

  async generateScheduleDraft(input: ScheduleDraftInput): Promise<ScheduleDraftOutput> {
    const response = await this.client.messages.create({
      model: this.model,
      max_tokens: 8192,
      system: getScheduleGenerationSystemPrompt(),
      messages: [
        {
          role: "user",
          content: buildScheduleGenerationPrompt(input),
        },
      ],
    });
    if (response.stop_reason === "max_tokens") {
      console.error("[ai:anthropic] Schedule response reached the output token limit.", {
        model: this.model,
        stopReason: response.stop_reason,
        contentTypes: response.content.map((item) => item.type),
      });
      throw new AnthropicScheduleResponseError("max_tokens");
    }

    const content = response.content
      .map((item) => (item.type === "text" ? item.text : ""))
      .filter((item) => item.length > 0)
      .join("\n")
      .trim();

    if (!content) {
      console.error("[ai:anthropic] Schedule response contained no text.", {
        model: this.model,
        stopReason: response.stop_reason,
        contentTypes: response.content.map((item) => item.type),
      });
      throw new AnthropicScheduleResponseError("empty");
    }

    return parseScheduleGenerationResponse(content);
  }
}
