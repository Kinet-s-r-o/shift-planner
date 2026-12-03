import assert from "node:assert/strict";
import { after, test } from "node:test";

import type { ScheduleDraftInput } from "../src/server/ai/contracts";

const originalFetch = globalThis.fetch;
after(() => { globalThis.fetch = originalFetch; });

test("lists provider models and follows Gemini pagination", async () => {
  const requests: string[] = [];
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    requests.push(url.toString());
    if (url.hostname === "api.openai.com") {
      return Response.json({ object: "list", data: [{ id: "gpt-test", object: "model", created: 0, owned_by: "test" }] });
    }
    if (url.hostname === "api.anthropic.com") {
      return Response.json({ data: [{ id: "claude-test", display_name: "Claude Test", created_at: "2025-01-01", type: "model" }], has_more: false, first_id: "claude-test", last_id: "claude-test" });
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
  assert.deepEqual(await listAiModels("openai", "test-key"), [{ value: "gpt-test", label: "gpt-test" }]);
  assert.deepEqual(await listAiModels("anthropic", "test-key"), [{ value: "claude-test", label: "Claude Test (claude-test)" }]);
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
  assert.deepEqual(await listAiModels("custom", "custom-key", "http://localhost:9000/v1"), [{ value: "local-model", label: "local-model" }]);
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
  Reflect.set(anthropic, "client", { messages: { create: async (request: { model: string }) => {
    selected.push(request.model);
    return { content: [{ type: "text", text: '{"events":[]}' }] };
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
  Reflect.set(provider, "client", { messages: { create: async () => response } });

  await assert.rejects(provider.generateScheduleDraft(input), (error) =>
    error instanceof AnthropicScheduleResponseError && error.reason === "empty");
  assert.deepEqual(log.mock.calls[0].arguments[1], {
    model: "chosen-anthropic", stopReason: "end_turn", contentTypes: ["thinking"],
  });

  response = { stop_reason: "max_tokens", content: [{ type: "text", text: '{"events":[]}' }] };
  await assert.rejects(provider.generateScheduleDraft(input), (error) =>
    error instanceof AnthropicScheduleResponseError && error.reason === "max_tokens");
});
