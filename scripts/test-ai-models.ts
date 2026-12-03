import assert from "node:assert/strict";
import { after, test } from "node:test";

import type { ScheduleDraftInput } from "../src/server/ai/contracts";

const originalFetch = globalThis.fetch;
after(() => { globalThis.fetch = originalFetch; });

function anthropicStreamResponse(stopReason = "end_turn", complete = true) {
  const events = [
    { type: "message_start", message: { id: "msg-test", type: "message", role: "assistant", content: [], model: "claude-test", stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: '{"events":' } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "[]}" } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: 10 } },
    ...(complete ? [{ type: "message_stop" }] : []),
  ];
  return new Response(events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""), {
    headers: { "content-type": "text/event-stream" },
  });
}

test("lists provider models and follows Gemini pagination", async () => {
  const requests: string[] = [];
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    requests.push(url.toString());
    if (url.hostname === "api.openai.com") {
      return Response.json({ object: "list", data: [{ id: "gpt-test", object: "model", created: 0, owned_by: "test" }] });
    }
    if (url.hostname === "api.anthropic.com") {
      return Response.json({ data: [{ id: "claude-test", display_name: "Claude Test", created_at: "2025-01-01", type: "model", capabilities: { effort: { supported: true, low: { supported: true }, high: { supported: true }, max: { supported: false } } } }], has_more: false, first_id: "claude-test", last_id: "claude-test" });
    }
    if (url.searchParams.has("pageToken")) {
      return Response.json({ models: [{ name: "models/gemini-second", supportedGenerationMethods: ["generateContent"] }] });
    }
    return Response.json({
      models: [
        { name: "models/gemini-first", displayName: "Gemini First", supportedGenerationMethods: ["generateContent"] },
        { name: "models/embedding", supportedGenerationMethods: ["embedContent"] },
      ],
      nextPageToken: "next",
    });
  };
  const { listAiModels } = await import("../src/server/ai/models");
  assert.deepEqual(await listAiModels("openai", "test-key"), [{ value: "gpt-test", label: "gpt-test", reasoningEfforts: [] }]);
  assert.deepEqual(await listAiModels("anthropic", "test-key"), [{ value: "claude-test", label: "Claude Test (claude-test)", reasoningEfforts: ["low", "high"] }]);
  assert.deepEqual((await listAiModels("gemini", "test-key")).map((model) => model.value).sort(), ["gemini-first", "gemini-second"]);
  assert.equal(requests.filter((request) => request.includes("generativelanguage.googleapis.com")).length, 2);
});

test("surfaces provider errors instead of returning an empty list", async () => {
  globalThis.fetch = async () => new Response(null, { status: 401 });
  const { listAiModels } = await import("../src/server/ai/models");
  await assert.rejects(listAiModels("gemini", "invalid-key"), /status 401/);
});

test("preserves default models for existing settings", async () => {
  process.env.APP_URL = "http://localhost:3000";
  process.env.DATABASE_URL = "postgresql://test:test@localhost:5432/test";
  process.env.AUTH_SECRET = "test-secret-with-at-least-32-characters";
  const { aiSettingsSchema } = await import("../src/server/config/ai-settings");
  assert.deepEqual(aiSettingsSchema.parse({ provider: "gemini" }).models, {
    openai: "gpt-4o-mini",
    anthropic: "claude-3-5-sonnet-latest",
    gemini: "gemini-2.5-flash",
    custom: "",
  });
  assert.deepEqual(aiSettingsSchema.parse({ provider: "gemini" }).reasoningEfforts, {
    openai: "default", anthropic: "default", gemini: "default", custom: "default",
  });
  assert.equal(aiSettingsSchema.parse({ provider: "gemini" }).anthropicMaxTokens, 8192);
});

test("validates and uses the configured Anthropic output token limit", async (context) => {
  const { aiSettingsSchema } = await import("../src/server/config/ai-settings");
  const { db } = await import("../src/server/db/client");
  const { createAiProvider } = await import("../src/server/ai");
  for (const value of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, "8192"]) {
    assert.equal(aiSettingsSchema.safeParse({ anthropicMaxTokens: value }).success, false);
  }
  assert.equal(aiSettingsSchema.parse({ anthropicMaxTokens: 32768 }).anthropicMaxTokens, 32768);

  const originalFindUnique = db.appSetting.findUnique;
  Reflect.set(db.appSetting, "findUnique", async () => ({
    value: { provider: "anthropic", anthropicApiKey: "test-key", anthropicMaxTokens: 32768 },
  }));
  context.after(() => Reflect.set(db.appSetting, "findUnique", originalFindUnique));

  const provider = await createAiProvider();
  let request: Record<string, unknown> | undefined;
  Reflect.set(Reflect.get(provider, "client"), "fetch", async (_input: unknown, init: RequestInit) => {
    request = JSON.parse(String(init.body));
    return anthropicStreamResponse();
  });
  await provider.generateScheduleDraft({
    startDate: "2025-01-01", endDate: "2025-01-01", fairnessLookbackDays: 0,
    calendarDays: [], users: [], shiftTypes: [], conditions: [], holidays: [],
    vacations: [], lockedEntries: [], historicalAssignments: [],
  });
  assert.equal(request?.max_tokens, 32768);
  assert.equal(request?.stream, true);
});

test("rejects interrupted and token-limited Anthropic streams", async (context) => {
  const { AnthropicProvider, AnthropicScheduleResponseError } = await import("../src/server/ai/providers/anthropic");
  context.mock.method(console, "error", () => {});
  const provider = new AnthropicProvider("test-key", "claude-test", "default", 32768);
  const input: ScheduleDraftInput = {
    startDate: "2025-01-01", endDate: "2025-01-01", fairnessLookbackDays: 0,
    calendarDays: [], users: [], shiftTypes: [], conditions: [], holidays: [],
    vacations: [], lockedEntries: [], historicalAssignments: [],
  };
  let response = () => anthropicStreamResponse("end_turn", false);
  Reflect.set(Reflect.get(provider, "client"), "fetch", async () => response());
  await assert.rejects(provider.generateScheduleDraft(input), /stream ended without producing a Message/);
  response = () => anthropicStreamResponse("max_tokens");
  await assert.rejects(provider.generateScheduleDraft(input), (error) =>
    error instanceof AnthropicScheduleResponseError && error.reason === "max_tokens");
});

test("loads and uses a custom OpenAI-compatible endpoint", async () => {
  const requests: Array<{ url: string; authorization: string | null; body: string; redirect: RequestRedirect | undefined }> = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    requests.push({
      url,
      authorization: new Headers(init?.headers).get("authorization"),
      body: String(init?.body ?? ""),
      redirect: init?.redirect,
    });
    if (url.endsWith("/models")) {
      return Response.json({ object: "list", data: [{ id: "local-model", object: "model", created: 0, owned_by: "local" }] });
    }
    return Response.json({ choices: [{ message: { content: '{"events":[]}' } }] });
  };
  const { listAiModels } = await import("../src/server/ai/models");
  const { OpenAiProvider } = await import("../src/server/ai/providers/openai");
  assert.deepEqual(await listAiModels("custom", "custom-key", "http://localhost:9000/v1"), [{ value: "local-model", label: "local-model", reasoningEfforts: [] }]);
  const provider = new OpenAiProvider("custom-key", "local-model", "http://localhost:9000/v1");
  assert.equal(provider.name, "custom");
  await provider.generateScheduleDraft({
    startDate: "2025-01-01", endDate: "2025-01-01", fairnessLookbackDays: 0,
    calendarDays: [], users: [], shiftTypes: [], conditions: [], holidays: [],
    vacations: [], lockedEntries: [], historicalAssignments: [],
  });
  assert.deepEqual(requests.map((request) => request.url), [
    "http://localhost:9000/v1/models",
    "http://localhost:9000/v1/chat/completions",
  ]);
  assert.ok(requests.every((request) => request.authorization === "Bearer custom-key" && request.redirect === "error"));
  const body = JSON.parse(requests[1].body);
  assert.equal(body.model, "local-model");
  assert.equal(body.response_format, undefined);
  assert.equal(body.reasoning_effort, undefined);
});

test("accepts a chat completion returned as text by a custom endpoint", async () => {
  const { OpenAiProvider } = await import("../src/server/ai/providers/openai");
  const provider = new OpenAiProvider("test-key", "local-model", "http://localhost:9000/v1");
  Reflect.set(Reflect.get(provider, "client"), "fetch", async () => new Response(
    JSON.stringify({ choices: [{ message: { content: '{"events":[]}' } }] }),
    { headers: { "content-type": "text/plain" } },
  ));
  const result = await provider.generateScheduleDraft({
    startDate: "2025-01-01", endDate: "2025-01-01", fairnessLookbackDays: 0,
    calendarDays: [], users: [], shiftTypes: [], conditions: [], holidays: [],
    vacations: [], lockedEntries: [], historicalAssignments: [],
  });
  assert.deepEqual(result.events, []);
});

test("reports invalid, empty and truncated OpenAI-compatible responses without logging their contents", async (context) => {
  const { OpenAiProvider, OpenAiScheduleResponseError } = await import("../src/server/ai/providers/openai");
  const log = context.mock.method(console, "error", () => {});
  const provider = new OpenAiProvider("test-key", "local-model", "http://localhost:9000/v1");
  const input: ScheduleDraftInput = {
    startDate: "2025-01-01", endDate: "2025-01-01", fairnessLookbackDays: 0,
    calendarDays: [], users: [], shiftTypes: [], conditions: [], holidays: [],
    vacations: [], lockedEntries: [], historicalAssignments: [],
  };
  let response: unknown;
  Reflect.set(provider, "client", { chat: { completions: { create: async () => response } } });

  for (const [value, reason] of [
    [{ error: "private content" }, "invalid"],
    [null, "invalid"],
    ["private content", "invalid"],
    [{ choices: [] }, "invalid"],
    [{ choices: [{ message: { content: null } }] }, "empty"],
    [{ choices: [{ message: { content: '{"events":[]}' }, finish_reason: "length" }] }, "length"],
  ] as const) {
    response = value;
    await assert.rejects(provider.generateScheduleDraft(input), (error) =>
      error instanceof OpenAiScheduleResponseError && error.reason === reason);
  }
  assert.equal(JSON.stringify(log.mock.calls).includes("private content"), false);
});

test("validates custom endpoint URLs without embedding credentials or query data", async () => {
  const { customAiUrlSchema } = await import("../src/server/config/ai-settings");
  for (const url of ["https://example.com/v1", "http://localhost:9000/v1", ""]) {
    assert.equal(customAiUrlSchema.safeParse(url).success, true);
  }
  for (const url of ["file:///tmp/api", "https://user:password@example.com/v1", "https://example.com/v1?key=secret", "https://example.com/v1#fragment"]) {
    assert.equal(customAiUrlSchema.safeParse(url).success, false);
  }
});

test("passes selected models to schedule generation for each provider", async () => {
  const { OpenAiProvider } = await import("../src/server/ai/providers/openai");
  const { AnthropicProvider } = await import("../src/server/ai/providers/anthropic");
  const { GeminiProvider } = await import("../src/server/ai/providers/gemini");
  const input: ScheduleDraftInput = {
    startDate: "2025-01-01", endDate: "2025-01-01", fairnessLookbackDays: 0,
    calendarDays: [], users: [], shiftTypes: [], conditions: [], holidays: [],
    vacations: [], lockedEntries: [], historicalAssignments: [],
  };
  const selected: string[] = [];
  const openai = new OpenAiProvider("test-key", "chosen-openai");
  Reflect.set(openai, "client", { chat: { completions: { create: async (request: { model: string }) => {
    selected.push(request.model);
    return { choices: [{ message: { content: '{"events":[]}' } }] };
  } } } });
  const anthropic = new AnthropicProvider("test-key", "chosen-anthropic");
  Reflect.set(anthropic, "client", { messages: { stream: (request: { model: string }) => {
    selected.push(request.model);
    return { finalMessage: async () => ({ content: [{ type: "text", text: '{"events":[]}' }] }) };
  } } });
  const gemini = new GeminiProvider("test-key", "chosen-gemini");
  Reflect.set(gemini, "client", { getGenerativeModel: (request: { model: string }) => {
    selected.push(request.model);
    return { generateContent: async () => ({ response: { text: () => '{"events":[]}' } }) };
  } });
  await openai.generateScheduleDraft(input);
  await anthropic.generateScheduleDraft(input);
  await gemini.generateScheduleDraft(input);
  assert.deepEqual(selected, ["chosen-openai", "chosen-anthropic", "chosen-gemini"]);
});

test("distinguishes empty and truncated Anthropic responses without logging their contents", async (context) => {
  const { AnthropicProvider, AnthropicScheduleResponseError } = await import("../src/server/ai/providers/anthropic");
  const log = context.mock.method(console, "error", () => {});
  const input: ScheduleDraftInput = {
    startDate: "2025-01-01", endDate: "2025-01-01", fairnessLookbackDays: 0,
    calendarDays: [], users: [], shiftTypes: [], conditions: [], holidays: [],
    vacations: [], lockedEntries: [], historicalAssignments: [],
  };
  const provider = new AnthropicProvider("test-key", "chosen-anthropic");
  let response: { stop_reason: string; content: Array<{ type: string; thinking?: string; text?: string }> } = {
    stop_reason: "end_turn", content: [{ type: "thinking", thinking: "private content" }],
  };
  Reflect.set(provider, "client", { messages: { stream: () => ({ finalMessage: async () => response }) } });

  await assert.rejects(provider.generateScheduleDraft(input), (error) =>
    error instanceof AnthropicScheduleResponseError && error.reason === "empty");
  assert.deepEqual(log.mock.calls[0].arguments[1], {
    model: "chosen-anthropic", stopReason: "end_turn", contentTypes: ["thinking"],
  });

  response = { stop_reason: "max_tokens", content: [{ type: "text", text: '{"events":[]}' }] };
  await assert.rejects(provider.generateScheduleDraft(input), (error) =>
    error instanceof AnthropicScheduleResponseError && error.reason === "max_tokens");
});

test("discovers reported and documented reasoning levels without guessing unknown models", async () => {
  const { getReportedReasoningEfforts, getDocumentedReasoningEfforts } = await import("../src/server/ai/reasoning");
  assert.deepEqual(getReportedReasoningEfforts({
    capabilities: { effort: { supported: true, low: { supported: true }, medium: { supported: false }, high: { supported: true }, xhigh: null } },
  }), ["low", "high"]);
  assert.deepEqual(getReportedReasoningEfforts({ supported_reasoning_efforts: ["low", "high", "high"] }), ["low", "high"]);
  assert.deepEqual(getReportedReasoningEfforts({ capabilities: { effort: { supported: false } } }), []);
  assert.equal(getReportedReasoningEfforts({}), undefined);
  assert.deepEqual(getDocumentedReasoningEfforts("openai", "gpt-5.2"), ["none", "low", "medium", "high", "xhigh"]);
  assert.deepEqual(getDocumentedReasoningEfforts("openai", "gpt-5.2-unknown"), []);
  assert.deepEqual(getDocumentedReasoningEfforts("gemini", "gemini-3-pro-preview"), ["low", "high"]);
  assert.deepEqual(getDocumentedReasoningEfforts("gemini", "gemini-2.5-flash"), []);
});

test("sends selected reasoning effort using each provider's API", async () => {
  const { OpenAiProvider } = await import("../src/server/ai/providers/openai");
  const { AnthropicProvider } = await import("../src/server/ai/providers/anthropic");
  const { GeminiProvider } = await import("../src/server/ai/providers/gemini");
  const input: ScheduleDraftInput = {
    startDate: "2025-01-01", endDate: "2025-01-01", fairnessLookbackDays: 0,
    calendarDays: [], users: [], shiftTypes: [], conditions: [], holidays: [],
    vacations: [], lockedEntries: [], historicalAssignments: [],
  };
  const openai = new OpenAiProvider("test-key", "gpt-5.2", undefined, "xhigh");
  let openaiBody: Record<string, unknown> | undefined;
  Reflect.set(openai, "client", { post: async (_path: string, options: { body: Record<string, unknown> }) => {
    openaiBody = options.body;
    return { choices: [{ message: { content: '{"events":[]}' } }] };
  } });
  await openai.generateScheduleDraft(input);
  assert.equal(openaiBody?.reasoning_effort, "xhigh");

  const anthropic = new AnthropicProvider("test-key", "claude-test", "low");
  let anthropicBody: Record<string, unknown> | undefined;
  let anthropicVersion: string | undefined;
  Reflect.set(anthropic, "client", { messages: { stream: (body: Record<string, unknown>, options: { headers: Record<string, string> }) => {
    anthropicBody = body;
    anthropicVersion = options.headers["anthropic-version"];
    return { finalMessage: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: '{"events":[]}' }] }) };
  } } });
  await anthropic.generateScheduleDraft(input);
  assert.deepEqual(anthropicBody?.output_config, { effort: "low" });
  assert.equal(anthropicVersion, "2026-10-21");

  const gemini = new GeminiProvider("test-key", "gemini-3-pro-preview", "high");
  let geminiConfig: Record<string, unknown> | undefined;
  Reflect.set(gemini, "client", { getGenerativeModel: (request: { generationConfig: Record<string, unknown> }) => {
    geminiConfig = request.generationConfig;
    return { generateContent: async () => ({ response: { text: () => '{"events":[]}' } }) };
  } });
  await gemini.generateScheduleDraft(input);
  assert.deepEqual(geminiConfig?.thinkingConfig, { thinkingLevel: "HIGH" });
});

test("serializes reasoning parameters through provider SDKs", async () => {
  const { OpenAiProvider } = await import("../src/server/ai/providers/openai");
  const { AnthropicProvider } = await import("../src/server/ai/providers/anthropic");
  const { GeminiProvider } = await import("../src/server/ai/providers/gemini");
  const requests: Array<{ url: string; body: Record<string, unknown> }> = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    const body = JSON.parse(String(init?.body));
    requests.push({ url, body });
    if (url.includes("anthropic.com")) {
      return anthropicStreamResponse();
    }
    if (url.includes("googleapis.com")) {
      return Response.json({ candidates: [{ content: { parts: [{ text: '{"events":[]}' }], role: "model" }, finishReason: "STOP" }] });
    }
    return Response.json({ choices: [{ message: { content: '{"events":[]}' } }] });
  };
  const input: ScheduleDraftInput = {
    startDate: "2025-01-01", endDate: "2025-01-01", fairnessLookbackDays: 0,
    calendarDays: [], users: [], shiftTypes: [], conditions: [], holidays: [],
    vacations: [], lockedEntries: [], historicalAssignments: [],
  };
  const openai = new OpenAiProvider("test-key", "gpt-5.2", undefined, "xhigh");
  const anthropic = new AnthropicProvider("test-key", "claude-test", "low");
  Reflect.set(Reflect.get(openai, "client"), "fetch", globalThis.fetch);
  Reflect.set(Reflect.get(anthropic, "client"), "fetch", globalThis.fetch);
  await openai.generateScheduleDraft(input);
  await anthropic.generateScheduleDraft(input);
  await new GeminiProvider("test-key", "gemini-3-pro-preview", "high").generateScheduleDraft(input);
  assert.equal(requests[0].body.reasoning_effort, "xhigh");
  assert.equal(requests[1].body.stream, true);
  assert.deepEqual(requests[1].body.output_config, { effort: "low" });
  assert.deepEqual(requests[2].body.generationConfig, { responseMimeType: "application/json", thinkingConfig: { thinkingLevel: "HIGH" } });
});
