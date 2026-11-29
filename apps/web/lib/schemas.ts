import { z } from "zod";

// Client-side validation is UX only; the API re-validates everything.
export const agentFormSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(120),
  description: z.string().max(1000).default(""),
  maxSteps: z.coerce.number().int("Whole number").min(1, "Min 1").max(25, "Max 25"),
  maxTokens: z.coerce.number().int().min(1).max(200000),
  maxCostUsd: z.coerce.number().min(0).max(1000),
  systemPrompt: z.string().trim().min(1, "Prompt is required").max(20000),
});
export type AgentForm = z.infer<typeof agentFormSchema>;

export const loginSchema = z.object({ email: z.string().email("Valid email required"), password: z.string().min(10, "At least 10 characters") });

export function fieldErrors(err: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of err.issues) out[String(i.path[0])] ??= i.message;
  return out;
}
