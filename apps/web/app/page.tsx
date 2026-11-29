"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, ApiError, session } from "@/lib/api";
import Field from "@/components/Field";
import { fieldErrors, loginSchema } from "@/lib/schemas";

export default function Home() {
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const v = loginSchema.safeParse({ email: f.get("email"), password: f.get("password") });
    if (!v.success) return setErrors(fieldErrors(v.error));
    setErrors({}); setServerError(""); setBusy(true);
    try {
      if (mode === "register") await api("/auth/register", { method: "POST", body: { ...v.data, displayName: String(f.get("name") || v.data.email) } });
      const t = await api("/auth/login", { method: "POST", body: v.data });
      session.save(t.accessToken, t.refreshToken);
      router.push("/workspace");
    } catch (err) { setServerError(err instanceof ApiError ? err.message : "Something went wrong"); } finally { setBusy(false); }
  }

  return (
    <main id="main" className="mx-auto max-w-md p-8">
      <h1 className="text-3xl font-bold">AgentSphere</h1>
      <p className="mb-6 text-slate-600">Multi-tenant AI agents, knowledge and workflows.</p>
      <form onSubmit={submit} noValidate className="space-y-4 rounded-lg bg-white p-6 shadow" aria-label={mode}>
        {mode === "register" && <Field label="Display name" name="name" error={errors.name} />}
        <Field label="Email" name="email" type="email" error={errors.email} />
        <Field label="Password" name="password" type="password" error={errors.password} />
        {serverError && <p role="alert" className="text-red-700">{serverError}</p>}
        <button disabled={busy} className="w-full rounded bg-indigo-600 py-2 text-white disabled:opacity-50">{busy ? "Please wait…" : mode === "login" ? "Sign in" : "Create account"}</button>
        <button type="button" className="text-sm text-indigo-700 underline" onClick={() => setMode(mode === "login" ? "register" : "login")}>
          {mode === "login" ? "Need an account? Register" : "Have an account? Sign in"}
        </button>
      </form>
    </main>
  );
}
