import type { ModelCandidate } from "./models.config";

export const GOOGLE_AGENT_NAME = "Gemini 4 Neon";

export function usesGoogleAgent() {
  return process.env.STUDIO_AGENT_PROVIDER === "google";
}

export function googleAgentCandidate(): ModelCandidate {
  // Gemini Developer API 的 Standard 标价，含思考输出。赠送额度由 Google 结算。
  return {
    provider: "google",
    model: "gemini-4-neon",
    supportsTools: true,
    pricing: {
      currency: "USD",
      inputPerMillion: 3,
      outputPerMillion: 15,
      estimateSource: "https://aistudio.google.com/docs/pricing#gemini-4-neon",
    },
  };
}
