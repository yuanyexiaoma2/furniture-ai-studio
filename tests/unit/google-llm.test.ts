import "dotenv/config";
import assert from "node:assert/strict";
import { test } from "node:test";
import { FinishReason, GenerateContentResponse, type GenerateContentParameters } from "@google/genai";
import { GoogleLLMProvider } from "../../src/lib/google-llm-provider";
import { candidatesFor, routeCall } from "../../src/lib/gateway-router";
import { llmAgentTools } from "../../src/lib/agent-tool-schemas";

function reply(data: Partial<GenerateContentResponse>) {
  return Object.assign(new GenerateContentResponse(), data);
}

test("Google 视觉 JSON 直接接收产品图片并记录思考用量", async () => {
  process.env.GEMINI_API_KEY = "google-unit-test";
  const provider = new GoogleLLMProvider("gemini-4-neon", {
    async generateContent(request) {
      assert.equal(request.model, "gemini-4-neon");
      assert.equal(request.config?.responseMimeType, "application/json");
      const last = (request.contents as { parts: unknown[] }[]).at(-1)!;
      assert.deepEqual(last.parts[1], { inlineData: { mimeType: "image/png", data: "cHJvZHVjdA==" } });
      return reply({
        responseId: "google-vision",
        candidates: [{ finishReason: FinishReason.STOP, content: { parts: [{ text: '{"category":"鞋架"}' }] } }],
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 4, thoughtsTokenCount: 3, totalTokenCount: 17 },
      });
    },
    async generateContentStream() { throw Error("不应请求流"); },
  }, async () => ({ bytes: Buffer.from("product"), mime: "image/png" }));
  const result = await provider.chat({
    responseFormat: { type: "json_object" },
    images: [{ id: "product" }],
    messages: [{ role: "user", content: "识别鞋架" }],
  });
  assert.deepEqual(result.json, { category: "鞋架" });
  assert.deepEqual(result.usage, { inputTokens: 10, outputTokens: 7, totalTokens: 17 });
  assert.equal(result.externalGenerationId, "google-vision");
});

test("Google 流式工具串联保留签名与工具结果，旧工具历史仍可阅读", async () => {
  const requests: GenerateContentParameters[] = [];
  const callPart = { thoughtSignature: "vendor-signature", functionCall: { id: "fc1", name: "read_product_materials", args: {} } };
  const provider = new GoogleLLMProvider("gemini-4-neon", {
    async generateContent() { throw Error("不应请求非流式"); },
    async generateContentStream(request) {
      requests.push(request);
      const round = requests.length;
      return (async function* () {
        yield reply({ candidates: [{ content: { parts: round === 1 ? [callPart] : [{ text: "已读取" }] } }] });
        yield reply({ candidates: [{ finishReason: FinishReason.STOP }] });
      })();
    },
  });
  const tool = { id: "previous", type: "function" as const, function: { name: "view_images", arguments: "{}" } };
  const messages = [
    { role: "user" as const, content: "为鞋架策划场景" },
    { role: "assistant" as const, content: "", tool_calls: [tool], googleParts: [{ ...callPart, thoughtSignature: "old-flash-signature" }] },
    { role: "tool" as const, content: '{"历史资料":"照片"}', tool_call_id: "previous" },
  ];
  const deltas: string[] = [];
  const first = await provider.chat({ messages, tools: llmAgentTools(false), onDelta: text => deltas.push(text) });
  const call = first.toolCalls![0];
  await provider.chat({ messages: [...messages,
    { role: "assistant", content: first.text, tool_calls: first.toolCalls, googleParts: first.googleParts, googleModel: "gemini-4-neon" },
    { role: "tool", content: '{"sku":"sample"}', tool_call_id: call.id },
  ], onDelta: text => deltas.push(text) });
  const contents = requests[1].contents as { parts: unknown[] }[];
  assert.ok(JSON.stringify(contents).includes("历史资料"));
  assert.ok(!JSON.stringify(contents).includes("old-flash-signature"));
  assert.deepEqual(contents[1].parts, [callPart]);
  assert.deepEqual(contents[2].parts, [{ functionResponse: { name: "read_product_materials", id: "fc1", response: { sku: "sample" } } }]);
  assert.deepEqual(deltas, ["已读取"]);
});

test("启用 Google 后智能体没有 ZenMux 回退，图片仍按 KIE 优先", async () => {
  const previous = process.env.STUDIO_AGENT_PROVIDER;
  process.env.STUDIO_AGENT_PROVIDER = "google";
  try {
    assert.deepEqual(candidatesFor("llm-vision").map(({provider,model}) => [provider,model]), [["google","gemini-4-neon"]]);
    assert.deepEqual(candidatesFor("scene-main").map(model => model.provider), ["kie", "zenmux"]);
    assert.deepEqual(candidatesFor("edit").map(model => model.provider), ["kie", "zenmux"]);
    const attempted: string[] = [];
    await assert.rejects(() => routeCall({
      logical: "llm-agent", configured: () => true,
      circuit: { isOpen: async () => false, success: async () => {}, failure: async () => {} },
      call: async candidate => { attempted.push(candidate.model); throw new Error("模拟超时"); },
      hooks: { start: async () => "test", success: async () => {}, failure: async () => {} },
    }), /Google/);
    assert.deepEqual(attempted, ["gemini-4-neon"]);
  } finally {
    if (previous === undefined) delete process.env.STUDIO_AGENT_PROVIDER;
    else process.env.STUDIO_AGENT_PROVIDER = previous;
  }
});
