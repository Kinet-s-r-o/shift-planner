import { z } from "zod";

export const reasoningEffortSchema = z.enum(["default", "none", "minimal", "low", "medium", "high", "xhigh", "max"]);
export type ReasoningEffort = z.infer<typeof reasoningEffortSchema>;
export type ExplicitReasoningEffort = Exclude<ReasoningEffort, "default">;

const explicitEffortSchema = reasoningEffortSchema.exclude(["default"]);

export function getReportedReasoningEfforts(model: unknown): ExplicitReasoningEffort[] | undefined {
  const parsed = z.object({
    supported_reasoning_efforts: z.array(z.string()).optional(),
    capabilities: z.object({
      effort: z.object({
        supported: z.boolean(),
      }).catchall(z.object({ supported: z.boolean() }).nullable()).optional(),
    }).nullable().optional(),
  }).safeParse(model);
  if (!parsed.success) return undefined;
  if (parsed.data.supported_reasoning_efforts) {
    return [...new Set(parsed.data.supported_reasoning_efforts.flatMap((level) => {
      const result = explicitEffortSchema.safeParse(level);
      return result.success ? [result.data] : [];
    }))];
  }
  const effort = parsed.data.capabilities?.effort;
  if (!effort) return undefined;
  if (!effort.supported) return [];
  return explicitEffortSchema.options.filter((level) => effort[level]?.supported);
}

export function getDocumentedReasoningEfforts(provider: "openai" | "gemini", model: string): ExplicitReasoningEffort[] {
  if (provider === "openai") {
    if (/^o3(?:-\d{4}-\d{2}-\d{2})?$/.test(model)) return ["low", "medium", "high"];
    if (/^gpt-5(?:-\d{4}-\d{2}-\d{2})?$/.test(model)) return ["minimal", "low", "medium", "high"];
    if (/^gpt-5\.1(?:-\d{4}-\d{2}-\d{2})?$/.test(model)) return ["none", "low", "medium", "high"];
    if (/^gpt-5\.(?:2|4|5)(?:-\d{4}-\d{2}-\d{2})?$/.test(model) || /^gpt-5\.4-(?:mini|nano)(?:-\d{4}-\d{2}-\d{2})?$/.test(model)) return ["none", "low", "medium", "high", "xhigh"];
    if (["gpt-6-luna", "gpt-6.1-terra"].includes(model)) return ["none", "low", "medium", "high", "xhigh", "max"];
    if (["gpt-6-astra", "gpt-6.1-sol"].includes(model)) return ["low", "medium", "high", "xhigh", "max"];
  } else {
    if (["gemini-4-neon", "gemini-4-hydrogen"].includes(model)) return ["low", "medium", "high", "xhigh"];
    if (["gemini-4-carbon", "gemini-4-argon", "gemini-3.8-flash", "gemini-3.1-pro-preview"].includes(model)) return ["low", "medium", "high"];
    if (["gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3-flash-preview", "gemini-robotics-er-2-preview"].includes(model)) return ["minimal", "low", "medium", "high"];
    if (model === "gemini-3.1-flash-lite-image") return ["minimal", "high"];
    if (model === "gemini-3-pro-preview") return ["low", "high"];
  }
  return [];
}
