// Prompt-injection and output safeguards. Model output and retrieved text are UNTRUSTED.
const INJECTION = [/ignore (all )?(previous|prior|above) (instructions|rules)/i, /disregard (the )?system prompt/i, /you are now (in )?(developer|dan|admin) mode/i, /reveal (your|the) (system prompt|secrets?|api keys?)/i];
export function detectInjection(text: string): string[] { return INJECTION.filter((r) => r.test(text)).map((r) => r.source); }
// Wrap retrieved text so the model is told it is data, and neutralise our own delimiter.
export function wrapUntrusted(text: string): string {
  return `<untrusted_context>\n${text.replaceAll('</untrusted_context>', '')}\n</untrusted_context>`;
}
const SECRET_PATTERNS = [/ask_[A-Za-z0-9_-]{20,}/g, /sk-[A-Za-z0-9_-]{16,}/g, /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g, /postgres(ql)?:\/\/[^\s]+/g];
export function redactSecrets(text: string): string { return SECRET_PATTERNS.reduce((t, r) => t.replace(r, '[REDACTED]'), text); }
// Minimal JSON-schema subset validator for tool arguments (type/required/properties, no extra keys).
export function validateArgs(schema: any, args: unknown): string | null {
  if (typeof args !== 'object' || args === null || Array.isArray(args)) return 'arguments must be an object';
  const a = args as Record<string, unknown>; const props = schema.properties ?? {};
  for (const r of schema.required ?? []) if (!(r in a)) return `missing required argument "${r}"`;
  for (const [k, v] of Object.entries(a)) {
    if (!(k in props)) return `unexpected argument "${k}"`;
    const t = props[k].type; const actual = Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v;
    if (t && t !== actual && !(t === 'integer' && Number.isInteger(v))) return `argument "${k}" must be ${t}`;
    if (props[k].maxLength && typeof v === 'string' && v.length > props[k].maxLength) return `argument "${k}" too long`;
  }
  return null;
}
