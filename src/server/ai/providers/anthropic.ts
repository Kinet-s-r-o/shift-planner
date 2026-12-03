import Anthropic from "@anthropic-ai/sdk";

import type { AiProvider, ScheduleDraftInput, ScheduleDraftOutput } from "@/server/ai/contracts";
import { buildScheduleGenerationPrompt, getScheduleGenerationSystemPrompt, parseScheduleGenerationResponse } from "@/server/ai/schedule-generation";
import type { ReasoningEffort } from "@/server/ai/reasoning";
import { DEFAULT_ANTHROPIC_MAX_TOKENS } from "@/server/ai/anthropic-settings";

export class AnthropicScheduleResponseError extends Error {
  constructor(readonly reason: "empty" | "max_tokens") {
    super(reason === "max_tokens" ? "Anthropic schedule response reached the output token limit." : "Anthropic returned no text for the schedule response.");
    this.name = "AnthropicScheduleResponseError";
  }
}

export class AnthropicProvider implements AiProvider {
  readonly name = "anthropic" as const;
  private readonly client: Anthropic;

  constructor(apiKey: string, private readonly model: string, private readonly reasoningEffort: ReasoningEffort = "default", private readonly maxTokens = DEFAULT_ANTHROPIC_MAX_TOKENS) {
    this.client = new Anthropic({ apiKey });
  }

  async generateScheduleDraft(input: ScheduleDraftInput): Promise<ScheduleDraftOutput> {
    const response = await this.client.messages.stream({
      model: this.model,
      max_tokens: this.maxTokens,
      ...(this.reasoningEffort === "default" ? {} : { output_config: { effort: this.reasoningEffort } }),
      system: getScheduleGenerationSystemPrompt(),
      messages: [
        {
          role: "user",
          content: buildScheduleGenerationPrompt(input),
        },
      ],
    }, this.reasoningEffort === "default" ? undefined : { headers: { "anthropic-version": "2026-10-21" } }).finalMessage();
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
