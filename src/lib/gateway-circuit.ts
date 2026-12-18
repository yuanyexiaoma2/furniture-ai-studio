import "server-only";
import { createHash } from "node:crypto";
import { db } from "./db";
import { circuitFailure, emptyCircuit, type CircuitStore } from "./gateway-router";
import { gatewayKey, type GatewayName } from "./gateway-error";

function credentialHash(provider: GatewayName) { return createHash("sha256").update(gatewayKey(provider) ?? "").digest("hex"); }
export async function gatewayCircuitState(provider: GatewayName,client:Pick<typeof db,"gatewayCircuit">=db) {
  const state = await client.gatewayCircuit.findUnique({ where: { provider } });
  return state?.credentialHash === credentialHash(provider) ? state : null;
}
export async function gatewayCircuitOpen(provider:GatewayName,client:Pick<typeof db,"gatewayCircuit">=db) {
  const state=await gatewayCircuitState(provider,client);
  return Boolean(state?.openUntil && state.openUntil.getTime()>Date.now());
}
export const databaseCircuit: CircuitStore = {
  isOpen:gatewayCircuitOpen,
  async success(provider) { await change(provider, false); },
  async failure(provider) { await change(provider, true); },
};
async function change(provider: GatewayName, failed: boolean) {
  await db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`gateway-circuit:${provider}`}, 0))`;
    const old = await tx.gatewayCircuit.findUnique({ where: { provider } });
    const hash = credentialHash(provider), now = Date.now();
    const expired = old?.openUntil && old.openUntil.getTime() <= now;
    const state = old?.credentialHash === hash && !expired ? { consecutiveFailures: old.consecutiveFailures, windowStartedAt: old.windowStartedAt?.getTime() ?? null, openUntil: old.openUntil?.getTime() ?? null } : emptyCircuit();
    const next = failed ? circuitFailure(state, now) : emptyCircuit();
    const data = { credentialHash: hash, consecutiveFailures: next.consecutiveFailures, windowStartedAt: next.windowStartedAt === null ? null : new Date(next.windowStartedAt), openUntil: next.openUntil === null ? null : new Date(next.openUntil) };
    await tx.gatewayCircuit.upsert({ where: { provider }, create: { provider, ...data }, update: data });
  });
}
