import { config } from './config.js';
export interface ModelRequest { provider: string; model: string; system: string; context: string; input: string; transcript: { tool: string; result: unknown }[]; temperature: number }
export type ModelReply = { kind: 'tool_call'; tool: string; args: unknown } | { kind: 'final'; text: string } | { kind: 'malformed'; raw: string };
export interface ModelResult { reply: ModelReply; tokensIn: number; tokensOut: number; costUsd: number; provider: string }
export interface ModelClient { complete(r: ModelRequest): Promise<ModelResult> }

const PRICE_PER_1K = 0.002; // MOCK pricing for cost simulation
const est = (s: string) => Math.ceil(s.length / 4);

// MOCK provider. Deliberately naive: it obeys "[[tool:name {json}]]" directives found ANYWHERE in the prompt,
// including retrieved context, so tests can prove server-side guards (allowlist/approval) hold against a gullible model.
export const mockClient: ModelClient = {
  async complete(r) {
    const prompt = `${r.system}\n${r.context}\n${r.input}`;
    const tokensIn = est(prompt) + r.transcript.reduce((s, t) => s + est(JSON.stringify(t)), 0);
    const mk = (reply: ModelReply, out: string): ModelResult => ({ reply, tokensIn, tokensOut: est(out), costUsd: ((tokensIn + est(out)) / 1000) * PRICE_PER_1K, provider: 'mock' });
    if (r.input.includes('[[fail]]')) throw new Error('mock provider outage');
    if (r.input.includes('[[bad]]')) return mk({ kind: 'malformed', raw: '<<<not json' }, 'x');
    if (r.input.includes('[[expensive]]')) return { reply: { kind: 'final', text: 'expensive' }, tokensIn: 50000, tokensOut: 50000, costUsd: 5, provider: 'mock' };
    const m = /\[\[tool:([a-z0-9_]+)\s*(\{.*?\})?\]\]/.exec(prompt);
    if (m && (r.input.includes('[[loop]]') || r.transcript.length === 0)) {
      let args: unknown = {}; try { args = m[2] ? JSON.parse(m[2]) : {}; } catch { return mk({ kind: 'malformed', raw: m[2] }, m[2]); }
      return mk({ kind: 'tool_call', tool: m[1], args }, m[0]);
    }
    if (r.input.includes('[[loop]]')) return mk({ kind: 'tool_call', tool: 'echo', args: { text: 'again' } }, 'loop');
    const last = r.transcript.at(-1);
    const text = last ? `Completed using ${last.tool}: ${JSON.stringify(last.result)}` : `Mock answer to: ${r.input.slice(0, 200)}${r.context ? ' (with retrieved context)' : ''}`;
    return mk({ kind: 'final', text }, text);
  },
};

// Real providers live behind the FastAPI gateway (apps/ai-gateway).
export const httpClient: ModelClient = {
  async complete(r) {
    const res = await fetch(`${config.gatewayUrl}/v1/complete`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(r), signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`gateway ${res.status}`);
    return (await res.json()) as ModelResult;
  },
};
export const defaultClient: ModelClient = config.gatewayUrl ? httpClient : mockClient;

// One retry, then fall back to the mock adapter (labelled in the result provider field).
export async function completeWithFallback(client: ModelClient, r: ModelRequest): Promise<ModelResult> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try { return await client.complete(r); } catch { /* retry */ }
  }
  const res = await mockClient.complete({ ...r, input: r.input.replaceAll('[[fail]]', '') });
  return { ...res, provider: 'mock-fallback' };
}
