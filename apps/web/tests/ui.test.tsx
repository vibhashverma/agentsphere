import { render, screen, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Field from "@/components/Field";
import { agentFormSchema, fieldErrors, loginSchema } from "@/lib/schemas";
import { api, ApiError } from "@/lib/api";

afterEach(cleanup);

describe("Field", () => {
  it("shows an accessible validation error", () => {
    render(<Field label="Name" name="name" error="Name is required" />);
    const input = screen.getByLabelText("Name");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByRole("alert").textContent).toBe("Name is required");
  });
  it("has no error markup when valid", () => {
    render(<Field label="Name" name="name" />);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("schemas", () => {
  it("accepts a valid agent form", () => {
    expect(agentFormSchema.safeParse({ name: "Bot", description: "", maxSteps: "6", maxTokens: "4000", maxCostUsd: "0.5", systemPrompt: "Be helpful" }).success).toBe(true);
  });
  it("rejects invalid agent input with field messages", () => {
    const r = agentFormSchema.safeParse({ name: " ", maxSteps: "99", maxTokens: "4000", maxCostUsd: "0.5", systemPrompt: "" });
    expect(r.success).toBe(false);
    if (!r.success) { const e = fieldErrors(r.error); expect(e.name).toBeTruthy(); expect(e.maxSteps).toBe("Max 25"); expect(e.systemPrompt).toBeTruthy(); }
  });
  it("validates login", () => { expect(loginSchema.safeParse({ email: "x", password: "short" }).success).toBe(false); });
});

describe("api client", () => {
  it("maps server error envelopes to ApiError without leaking internals", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 403, json: async () => ({ error: { code: "forbidden", message: "requires agent:write", request_id: "abc" } }) }));
    await expect(api("/x")).rejects.toMatchObject({ status: 403, code: "forbidden", requestId: "abc" });
    await expect(api("/x")).rejects.toBeInstanceOf(ApiError);
  });
  it("handles non-JSON failures with a generic message", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 502, json: async () => { throw new Error("html"); } }));
    await expect(api("/x")).rejects.toMatchObject({ message: "Request failed" });
  });
});
