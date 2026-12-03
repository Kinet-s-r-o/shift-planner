import { GoogleGenerativeAI } from "@google/generative-ai";

import type { AiProvider, ScheduleDraftInput, ScheduleDraftOutput } from "@/server/ai/contracts";
import { buildScheduleGenerationPrompt, getScheduleGenerationSystemPrompt, parseScheduleGenerationResponse } from "@/server/ai/schedule-generation";
import type { ReasoningEffort } from "@/server/ai/reasoning";

export class GeminiProvider implements AiProvider {
  readonly name = "gemini" as const;
  private readonly client: GoogleGenerativeAI;

  constructor(apiKey: string, private readonly model: string, private readonly reasoningEffort: ReasoningEffort = "default") {
    this.client = new GoogleGenerativeAI(apiKey);
  }

  async generateScheduleDraft(input: ScheduleDraftInput): Promise<ScheduleDraftOutput> {
    const model = this.client.getGenerativeModel({
      model: this.model,
      systemInstruction: getScheduleGenerationSystemPrompt(),
      generationConfig: {
        responseMimeType: "application/json",
        ...(this.reasoningEffort === "default" ? {} : { thinkingConfig: { thinkingLevel: this.reasoningEffort.toUpperCase() } }),
      },
    });

    const result = await model.generateContent(buildScheduleGenerationPrompt(input));
    const content = result.response.text().trim();

    if (!content) {
      throw new Error("Gemini returned an empty schedule response.");
    }

    return parseScheduleGenerationResponse(content);
  }
}
