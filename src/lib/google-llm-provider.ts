import "server-only";
import { randomUUID } from "node:crypto";
import { ApiError, GoogleGenAI, ThinkingLevel, type Content, type FunctionCall, type GenerateContentParameters, type GenerateContentResponse, type Part } from "@google/genai";
import { assetBytes } from "./asset-bytes";
import { GatewayError, gatewayKey } from "./gateway-error";
import { structuredResult, withImages } from "./llm-format";
import type { LLMInput, LLMMessage, LLMProvider, LLMResult, ToolCall } from "./llm-provider";
import { LLM_OUTPUT_BUDGET } from "./models.config";

type Client = Pick<GoogleGenAI["models"], "generateContent" | "generateContentStream">;

function contentParts(content: Exclude<LLMMessage, { role: "tool" }>["content"]): Part[] {
  if (typeof content === "string") return content ? [{ text: content }] : [];
  return content.map(part => {
    if (part.type === "text") return { text: part.text };
    const image = /^data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=]+)$/i.exec(part.image_url.url);
    if (!image) throw new GatewayError("google", "只接受已上传到当前项目的图片", 400, false);
    return { inlineData: { mimeType: image[1], data: image[2] } };
  });
}

function functionResult(text: string): Record<string, unknown> {
  try {
    const result: unknown = JSON.parse(text);
    if (result && typeof result === "object" && !Array.isArray(result)) return result as Record<string, unknown>;
    return { output: result };
  } catch {
    return { output: text };
  }
}

function googleMessages(messages: LLMMessage[], model: string) {
  const contents: Content[] = [];
  const instructions: Part[] = [];
  const activeCalls = new Map<string, FunctionCall>();
  const append = (role: "user" | "model", parts: Part[]) => {
    if (!parts.length) return;
    const previous = contents.at(-1);
    if (previous?.role === role) previous.parts!.push(...parts);
    else contents.push({ role, parts });
  };
  for (const message of messages) {
    if (message.role === "system") {
      instructions.push(...contentParts(message.content));
    } else if (message.role === "tool") {
      const call = activeCalls.get(message.tool_call_id);
      if (call?.name) append("user", [{ functionResponse: { name: call.name, id: call.id, response: functionResult(message.content) } }]);
      // 旧模型的工具回合只带可读结果，原始签名留在历史记录。
      else append("user", [{ text: "历史工具返回的数据：" + message.content }]);
    } else if (message.role === "assistant" && message.googleParts?.length && (message.googleModel ?? "gemini-3.8-flash") === model) {
      const calls = message.googleParts.flatMap(part => part.functionCall ? [part.functionCall] : []);
      message.tool_calls?.forEach((call, index) => { if (calls[index]) activeCalls.set(call.id, calls[index]); });
      append("model", message.googleParts);
    } else {
      append(message.role === "assistant" ? "model" : "user", contentParts(message.content));
    }
  }
  return { contents, systemInstruction: instructions.map(part => part.text ?? "").join("\n") };
}

export class GoogleLLMProvider implements LLMProvider {
  constructor(private model: string, private injected?: Client, private read = assetBytes) {}

  isConfigured() { return Boolean(gatewayKey("google")); }

  async chat(input: LLMInput): Promise<LLMResult> {
    const apiKey = gatewayKey("google");
    if (!apiKey) throw new GatewayError("google", "未配置 GEMINI_API_KEY", 503, false);
    const images = await Promise.all((input.images ?? []).map(async ({ id }) => {
      const { bytes, mime } = await this.read(id);
      return `data:${mime};base64,${bytes.toString("base64")}`;
    }));
    const { contents, systemInstruction } = googleMessages(withImages(input, images, "google"), this.model);
    const functionDeclarations = input.tools?.map(tool => ({
      name: tool.function.name,
      description: tool.function.description,
      parametersJsonSchema: Object.fromEntries(Object.entries(tool.function.parameters).filter(([key]) => key !== "$schema")),
    }));
    const params: GenerateContentParameters = {
      model: this.model,
      contents,
      config: {
        systemInstruction,
        maxOutputTokens: input.maxOutputTokens ?? LLM_OUTPUT_BUDGET,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        ...(input.responseFormat ? { responseMimeType: "application/json" } : {}),
        ...(input.responseFormat?.type === "json_schema" ? { responseJsonSchema: input.responseFormat.json_schema.schema } : {}),
        ...(input.webSearch ? { tools: [{ googleSearch: {} }] } : functionDeclarations?.length ? { tools: [{ functionDeclarations }] } : {}),
      },
    };
    const client = this.injected ?? new GoogleGenAI({
      apiKey, vertexai: false,
      httpOptions: { apiVersion: "v1beta", timeout: input.onDelta ? 90_000 : 180_000, retryOptions: { attempts: 1 } },
    }).models;
    const parts: Part[] = [];
    const sources = new Map<string, string>();
    let responseId: string | undefined;
    let usage: GenerateContentResponse["usageMetadata"];
    let finishReason: string | undefined;
    let blockReason: string | undefined;
    const collect = (response: GenerateContentResponse) => {
      const candidate = response.candidates?.[0];
      responseId = response.responseId ?? responseId;
      usage = response.usageMetadata ?? usage;
      finishReason = candidate?.finishReason ?? finishReason;
      blockReason = response.promptFeedback?.blockReason ?? blockReason;
      for (const part of candidate?.content?.parts ?? []) {
        parts.push(part);
        if (part.text && !part.thought) input.onDelta?.(part.text);
      }
      for (const chunk of candidate?.groundingMetadata?.groundingChunks ?? []) {
        const uri = chunk.web?.uri;
        if (uri && /^https?:\/\//i.test(uri)) sources.set(uri, chunk.web?.title ?? "补充参考");
      }
    };
    try {
      if (input.onDelta) {
        for await (const chunk of await client.generateContentStream(params)) collect(chunk);
      } else collect(await client.generateContent(params));

      if (blockReason || finishReason === "SAFETY" || finishReason === "PROHIBITED_CONTENT")
        throw new GatewayError("google", "内容被安全策略拦截", 422, false);
      if (finishReason !== "STOP") throw new GatewayError("google", "模型响应未完整结束，已保留调用记录", 502, false, !finishReason);
      const text = parts.filter(part => !part.thought).map(part => part.text ?? "").join("");
      const toolCalls: ToolCall[] = parts.flatMap(part => {
        const call = part.functionCall;
        return call?.name ? [{ id: randomUUID(), type: "function", function: { name: call.name, arguments: JSON.stringify(call.args ?? {}) } }] : [];
      });
      if (!text && !toolCalls.length) throw new GatewayError("google", "模型未返回文本或工具调用", 502, false);
      const inputTokens = usage?.promptTokenCount ?? 0;
      const totalTokens = usage?.totalTokenCount ?? 0;
      const outputTokens = Math.max((usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0), totalTokens - inputTokens);
      return {
        text, externalGenerationId: responseId, usage: { inputTokens, outputTokens, totalTokens: totalTokens || inputTokens + outputTokens },
        ...(text ? structuredResult(text, input, "google") : {}),
        ...(toolCalls.length ? { toolCalls, googleParts: parts } : {}),
        ...(input.webSearch ? { sources: [...sources].map(([url, title]) => ({ url, title, content: text })) } : {}),
      };
    } catch (error) {
      const status = error instanceof ApiError ? error.status : 502;
      const message = status === 401 || status === 403 ? "密钥无效或当前项目无模型权限" :
        status === 402 ? "当前 Google 项目需要开通结算或预付余额不足" :
        status === 429 ? "当前 Google 项目达到配额或频率限制" :
        status === 400 ? "Google 拒绝模型参数，请核对模型与输入资料" :
        "连接失败或响应中断，请先核对 Google 用量再重试";
      const failure = error instanceof GatewayError ? error : new GatewayError("google", message, status, false, status >= 500);
      failure.externalGenerationId = responseId;
      throw failure;
    }
  }
}
