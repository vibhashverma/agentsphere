// Local deterministic embedder (hashing bag-of-words). MOCK embedding model: swap via the Embedder interface.
export const DIM = 128;
export interface Embedder { embed(text: string): number[] }
export const hashEmbedder: Embedder = {
  embed(text) {
    const v = new Array(DIM).fill(0);
    for (const w of text.toLowerCase().match(/[a-z0-9]{2,}/g) ?? []) {
      let h = 2166136261; for (const ch of w) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
      v[Math.abs(h) % DIM] += 1;
    }
    const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1; return v.map((x) => x / n);
  },
};
export const cosine = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0);
export function chunkText(text: string, size = 800, overlap = 100): string[] {
  const clean = text.replace(/\r/g, '').trim(); if (!clean) return [];
  const out: string[] = []; let i = 0;
  while (i < clean.length) { out.push(clean.slice(i, i + size)); if (i + size >= clean.length) break; i += size - overlap; }
  return out;
}
