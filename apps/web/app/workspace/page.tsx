"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import Field from "@/components/Field";
import { Admin, Workflows } from "@/components/WorkflowsAdmin";
import { api, ApiError, session } from "@/lib/api";
import { agentFormSchema, fieldErrors } from "@/lib/schemas";

const TABS = ["Overview", "Agents", "Workflows", "Knowledge", "Tools", "Run", "Executions", "Approvals", "Audit", "Admin"] as const;
type Tab = (typeof TABS)[number];
const errMsg = (e: unknown) => (e instanceof ApiError ? `${e.message}${e.requestId ? ` (ref ${e.requestId.slice(0, 8)})` : ""}` : "Unexpected error");

function State({ q, empty }: { q: { isLoading: boolean; error: unknown; data: unknown }; empty?: string }) {
  if (q.isLoading) return <p role="status" className="text-slate-500">Loading…</p>;
  if (q.error) return <p role="alert" className="text-red-700">{errMsg(q.error)}</p>;
  if (empty && Array.isArray(q.data) && q.data.length === 0) return <p className="text-slate-500">{empty}</p>;
  return null;
}

export default function Workspace() {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("Overview");
  const [tenantId, setTenantId] = useState("");
  const me = useQuery({ queryKey: ["me"], queryFn: () => api("/me"), enabled: typeof window !== "undefined" });
  const qc = useQueryClient();

  useEffect(() => { if (!session.isLoggedIn()) router.replace("/"); }, [router]);
  useEffect(() => { if (me.data?.tenants?.length && !tenantId) setTenantId(me.data.tenants[0].id); }, [me.data, tenantId]);
  useEffect(() => { if ((me.error as ApiError | null)?.status === 401) { session.clear(); router.replace("/"); } }, [me.error, router]);

  const createTenant = useMutation({
    mutationFn: (b: { name: string; slug: string }) => api("/tenants", { method: "POST", body: b }),
    onSuccess: (t) => { setTenantId(t.id); qc.invalidateQueries({ queryKey: ["me"] }); },
  });
  const role = me.data?.tenants?.find((t: any) => t.id === tenantId)?.role as string | undefined;

  return (
    <div className="mx-auto max-w-6xl p-4">
      <header className="mb-4 flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold">AgentSphere</h1>
        <label className="text-sm">Organization{" "}
          <select aria-label="Organization" value={tenantId} onChange={(e) => setTenantId(e.target.value)} className="rounded border px-2 py-1">
            {me.data?.tenants?.map((t: any) => <option key={t.id} value={t.id}>{t.name} ({t.role})</option>)}
          </select>
        </label>
        <button className="ml-auto text-sm underline" onClick={async () => { try { await api("/auth/logout", { method: "POST" }); } catch {} session.clear(); router.push("/"); }}>Sign out</button>
      </header>
      {me.isLoading && <p role="status">Loading…</p>}
      {me.data && me.data.tenants.length === 0 && (
        <form className="max-w-sm space-y-3 rounded bg-white p-4 shadow" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); createTenant.mutate({ name: String(f.get("name")), slug: String(f.get("slug")) }); }}>
          <h2 className="font-semibold">Create your organization</h2>
          <Field label="Name" name="name" /><Field label="Slug (a-z, 0-9, -)" name="slug" />
          {createTenant.error && <p role="alert" className="text-red-700">{errMsg(createTenant.error)}</p>}
          <button className="rounded bg-indigo-600 px-3 py-2 text-white">Create</button>
        </form>
      )}
      {me.data?.user?.is_platform_admin && !tenantId && <div className="mb-4"><h2 className="mb-2 font-semibold">Platform administration</h2><Admin /></div>}
      {tenantId && (
        <>
          <nav aria-label="Sections" className="mb-4 flex flex-wrap gap-1 border-b">
            {TABS.filter((t) => t !== "Admin" || me.data?.user?.is_platform_admin).map((t) => <button key={t} aria-current={tab === t ? "page" : undefined} onClick={() => setTab(t)} className={`px-3 py-2 ${tab === t ? "border-b-2 border-indigo-600 font-semibold" : "text-slate-600"}`}>{t}</button>)}
          </nav>
          <main id="main">
            <p className="mb-3 text-xs text-slate-500">Your role: {role}. Permissions are enforced by the API; hidden controls are a convenience only.</p>
            {tab === "Overview" && <Overview t={tenantId} />}
            {tab === "Agents" && <Agents t={tenantId} />}
            {tab === "Workflows" && <Workflows t={tenantId} />}
            {tab === "Admin" && <Admin />}
            {tab === "Knowledge" && <Knowledge t={tenantId} />}
            {tab === "Tools" && <Tools t={tenantId} />}
            {tab === "Run" && <Run t={tenantId} />}
            {tab === "Executions" && <Executions t={tenantId} />}
            {tab === "Approvals" && <Approvals t={tenantId} />}
            {tab === "Audit" && <Audit t={tenantId} />}
          </main>
        </>
      )}
    </div>
  );
}

function Overview({ t }: { t: string }) {
  const q = useQuery({ queryKey: [t, "usage"], queryFn: () => api(`/tenants/${t}/usage`) });
  const [plan, setPlan] = useState("");
  const qc = useQueryClient();
  const change = useMutation({ mutationFn: (p: string) => api(`/tenants/${t}/subscription`, { method: "PUT", body: { plan: p } }), onSuccess: () => qc.invalidateQueries({ queryKey: [t, "usage"] }) });
  if (q.isLoading || q.error) return <State q={q} />;
  const { month, subscription: s } = q.data;
  const pct = Math.min(100, (Number(month.tokens) / Number(s.monthly_token_quota)) * 100);
  return (
    <section aria-label="Usage overview" className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        {[["Tokens this month", Number(month.tokens).toLocaleString()], ["Cost (simulated)", `$${month.cost.toFixed(4)}`], ["Model calls", month.calls]].map(([k, v]) => <div key={String(k)} className="rounded bg-white p-4 shadow"><div className="text-sm text-slate-500">{k}</div><div className="text-2xl font-semibold">{v}</div></div>)}
      </div>
      <div className="rounded bg-white p-4 shadow">
        <div className="mb-1 text-sm">Plan <b>{s.plan}</b> — token quota {Number(s.monthly_token_quota).toLocaleString()}, cost quota ${s.monthly_cost_quota_usd}</div>
        <div role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label="Token quota used" className="h-3 rounded bg-slate-200"><div className={`h-3 rounded ${pct > 80 ? "bg-red-500" : "bg-indigo-500"}`} style={{ width: `${pct}%` }} /></div>
        {pct > 80 && <p role="alert" className="mt-1 text-sm text-red-700">Usage alert: over 80% of the monthly token quota.</p>}
        <div className="mt-3 flex items-center gap-2"><label>Simulate plan change <select value={plan} onChange={(e) => setPlan(e.target.value)} className="rounded border px-2 py-1"><option value="">choose…</option>{["free", "pro", "enterprise"].map((p) => <option key={p}>{p}</option>)}</select></label>
          <button disabled={!plan} onClick={() => change.mutate(plan)} className="rounded bg-slate-800 px-3 py-1 text-white disabled:opacity-40">Apply</button>
          {change.error && <span role="alert" className="text-red-700">{errMsg(change.error)}</span>}</div>
      </div>
      <h3 className="font-semibold">Daily usage</h3>
      {q.data.daily.length === 0 ? <p className="text-slate-500">No usage yet. Run an agent to see data here.</p> : <table className="w-full bg-white text-sm shadow"><thead><tr className="text-left"><th className="p-2">Day</th><th>Tokens</th><th>Cost</th></tr></thead><tbody>{q.data.daily.map((d: any) => <tr key={d.d} className="border-t"><td className="p-2">{d.d}</td><td>{d.tokens}</td><td>${d.cost.toFixed(4)}</td></tr>)}</tbody></table>}
    </section>
  );
}

function Agents({ t }: { t: string }) {
  const qc = useQueryClient();
  const agents = useQuery({ queryKey: [t, "agents"], queryFn: () => api(`/tenants/${t}/agents`) });
  const tools = useQuery({ queryKey: [t, "tools"], queryFn: () => api(`/tenants/${t}/tools`) });
  const sources = useQuery({ queryKey: [t, "sources"], queryFn: () => api(`/tenants/${t}/knowledge-sources`) });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [sel, setSel] = useState<string | null>(null);
  const [toolIds, setToolIds] = useState<string[]>([]);
  const [sourceIds, setSourceIds] = useState<string[]>([]);
  const save = useMutation({
    mutationFn: async (v: any) => {
      const a = await api(`/tenants/${t}/agents`, { method: "POST", body: { name: v.name, description: v.description, maxSteps: v.maxSteps, maxTokens: v.maxTokens, maxCostUsd: v.maxCostUsd, toolIds, sourceIds } });
      await api(`/tenants/${t}/agents/${a.id}/prompts`, { method: "POST", body: { systemPrompt: v.systemPrompt, changeNote: "initial" } });
      return a;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: [t, "agents"] }); setToolIds([]); setSourceIds([]); },
  });
  const toggle = (list: string[], set: (x: string[]) => void, id: string) => set(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  return (
    <div className="grid gap-6 md:grid-cols-2">
      <form className="space-y-3 rounded bg-white p-4 shadow" noValidate aria-label="Create agent" onSubmit={(e) => {
        e.preventDefault(); const f = Object.fromEntries(new FormData(e.currentTarget));
        const v = agentFormSchema.safeParse(f); if (!v.success) return setErrors(fieldErrors(v.error)); setErrors({}); save.mutate(v.data);
      }}>
        <h2 className="font-semibold">New agent</h2>
        <Field label="Name" name="name" error={errors.name} /><Field label="Description" name="description" error={errors.description} />
        <label className="block"><span className="text-sm font-medium">System prompt</span><textarea name="systemPrompt" rows={4} aria-invalid={!!errors.systemPrompt} className="mt-1 w-full rounded border px-3 py-2" />{errors.systemPrompt && <span role="alert" className="text-sm text-red-700">{errors.systemPrompt}</span>}</label>
        <div className="grid grid-cols-3 gap-2"><Field label="Max steps" name="maxSteps" type="number" defaultValue={6} error={errors.maxSteps} /><Field label="Max tokens" name="maxTokens" type="number" defaultValue={4000} error={errors.maxTokens} /><Field label="Max cost $" name="maxCostUsd" type="number" defaultValue={0.5} error={errors.maxCostUsd} /></div>
        <fieldset><legend className="text-sm font-medium">Allowed tools (allowlist)</legend>{tools.data?.data.map((x: any) => <label key={x.id} className="mr-3 inline-flex items-center gap-1"><input type="checkbox" checked={toolIds.includes(x.id)} onChange={() => toggle(toolIds, setToolIds, x.id)} />{x.name}{x.requires_approval ? " (approval)" : ""}</label>)}</fieldset>
        <fieldset><legend className="text-sm font-medium">Knowledge sources</legend>{sources.data?.data.length === 0 && <span className="text-sm text-slate-500">None yet</span>}{sources.data?.data.map((x: any) => <label key={x.id} className="mr-3 inline-flex items-center gap-1"><input type="checkbox" checked={sourceIds.includes(x.id)} onChange={() => toggle(sourceIds, setSourceIds, x.id)} />{x.name}</label>)}</fieldset>
        {save.error && <p role="alert" className="text-red-700">{errMsg(save.error)}</p>}
        <button disabled={save.isPending} className="rounded bg-indigo-600 px-3 py-2 text-white disabled:opacity-50">{save.isPending ? "Saving…" : "Create & publish v1"}</button>
      </form>
      <div>
        <h2 className="mb-2 font-semibold">Agents</h2>
        <State q={agents} empty="No agents yet." />
        <ul className="space-y-2">{agents.data?.data.map((a: any) => <li key={a.id} className="rounded bg-white p-3 shadow"><button className="font-medium underline" onClick={() => setSel(sel === a.id ? null : a.id)}>{a.name}</button> <span className="text-xs text-slate-500">prompt v{a.active_prompt_version ?? "—"} · {a.provider}/{a.model}</span>{sel === a.id && <Prompts t={t} agentId={a.id} />}</li>)}</ul>
      </div>
    </div>
  );
}

function Prompts({ t, agentId }: { t: string; agentId: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: [t, "prompts", agentId], queryFn: () => api(`/tenants/${t}/agents/${agentId}/prompts`) });
  const [text, setText] = useState("");
  const refresh = () => { qc.invalidateQueries({ queryKey: [t, "prompts", agentId] }); qc.invalidateQueries({ queryKey: [t, "agents"] }); };
  const add = useMutation({ mutationFn: () => api(`/tenants/${t}/agents/${agentId}/prompts`, { method: "POST", body: { systemPrompt: text, changeNote: "edited in UI" } }), onSuccess: () => { setText(""); refresh(); } });
  const pub = useMutation({ mutationFn: (v: number) => api(`/tenants/${t}/agents/${agentId}/prompts/${v}/publish`, { method: "POST" }), onSuccess: refresh });
  return (
    <div className="mt-2 space-y-2 border-t pt-2">
      <State q={q} />
      {q.data?.data.map((p: any, i: number) => <div key={p.version} className="rounded border p-2 text-sm"><b>v{p.version}</b> <span className="text-slate-500">{p.change_note}</span><pre className="whitespace-pre-wrap">{p.system_prompt}</pre><button className="text-indigo-700 underline" onClick={() => pub.mutate(p.version)}>{i === 0 ? "Publish" : "Roll back to this"}</button></div>)}
      <textarea aria-label="New prompt version" value={text} onChange={(e) => setText(e.target.value)} rows={3} className="w-full rounded border px-2 py-1" />
      {(add.error || pub.error) && <p role="alert" className="text-red-700">{errMsg(add.error ?? pub.error)}</p>}
      <button disabled={!text.trim()} onClick={() => add.mutate()} className="rounded bg-slate-800 px-3 py-1 text-white disabled:opacity-40">Save new version</button>
    </div>
  );
}

function Knowledge({ t }: { t: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: [t, "sources"], queryFn: () => api(`/tenants/${t}/knowledge-sources`) });
  const [name, setName] = useState("");
  const create = useMutation({ mutationFn: () => api(`/tenants/${t}/knowledge-sources`, { method: "POST", body: { name } }), onSuccess: () => { setName(""); qc.invalidateQueries({ queryKey: [t, "sources"] }); } });
  return (
    <div className="space-y-4">
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}><input aria-label="New source name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Source name" className="rounded border px-2 py-1" /><button disabled={!name.trim()} className="rounded bg-indigo-600 px-3 py-1 text-white disabled:opacity-40">Add source</button></form>
      {create.error && <p role="alert" className="text-red-700">{errMsg(create.error)}</p>}
      <State q={q} empty="No knowledge sources yet." />
      {q.data?.data.map((s: any) => <Source key={s.id} t={t} s={s} />)}
    </div>
  );
}

function Source({ t, s }: { t: string; s: any }) {
  const qc = useQueryClient();
  const docs = useQuery({ queryKey: [t, "docs", s.id], queryFn: () => api(`/tenants/${t}/knowledge-sources/${s.id}/documents`), refetchInterval: (q) => (q.state.data?.data.some((d: any) => d.status === "pending" || d.status === "processing") ? 2000 : false) });
  const upload = useMutation({ mutationFn: (file: File) => { const f = new FormData(); f.append("file", file); return api(`/tenants/${t}/knowledge-sources/${s.id}/documents`, { method: "POST", form: f }); }, onSuccess: () => qc.invalidateQueries({ queryKey: [t, "docs", s.id] }) });
  const [query, setQuery] = useState("");
  const search = useMutation({ mutationFn: () => api(`/tenants/${t}/knowledge-sources/${s.id}/search`, { method: "POST", body: { query } }) });
  const del = useMutation({ mutationFn: () => api(`/tenants/${t}/knowledge-sources/${s.id}`, { method: "DELETE" }), onSuccess: () => qc.invalidateQueries({ queryKey: [t, "sources"] }) });
  return (
    <section className="rounded bg-white p-4 shadow" aria-label={`Source ${s.name}`}>
      <div className="flex items-center gap-3"><h3 className="font-semibold">{s.name}</h3><button className="ml-auto text-sm text-red-700 underline" onClick={() => confirm("Delete this source and all its chunks?") && del.mutate()}>Delete</button></div>
      <label className="mt-2 block text-sm">Upload (.txt, .md; .pdf/.docx when the document service is configured)<input type="file" accept=".txt,.md,.pdf,.docx" onChange={(e) => e.target.files?.[0] && upload.mutate(e.target.files[0])} className="block" /></label>
      {upload.error && <p role="alert" className="text-red-700">{errMsg(upload.error)}</p>}
      <ul className="mt-2 text-sm">{docs.data?.data.map((d: any) => <li key={d.id}>{d.filename} — <b>{d.status}</b>{d.status === "ready" && `, ${d.chunks} chunks`}{d.error && <span className="text-red-700"> ({d.error})</span>}</li>)}</ul>
      <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); search.mutate(); }}><input aria-label="Retrieval test query" value={query} onChange={(e) => setQuery(e.target.value)} className="flex-1 rounded border px-2 py-1" placeholder="Test retrieval…" /><button disabled={!query.trim()} className="rounded bg-slate-800 px-3 py-1 text-white disabled:opacity-40">Search</button></form>
      {search.data && (search.data.data.length === 0 ? <p className="text-sm text-slate-500">No matches.</p> : search.data.data.map((r: any, i: number) => <p key={i} className="mt-1 rounded bg-slate-100 p-2 text-sm"><b>{r.file}</b> ({r.score.toFixed(2)}): {r.content.slice(0, 200)}</p>))}
    </section>
  );
}

function Tools({ t }: { t: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: [t, "tools"], queryFn: () => api(`/tenants/${t}/tools`) });
  const patch = useMutation({ mutationFn: (v: { id: string; enabled?: boolean; requiresApproval?: boolean }) => api(`/tenants/${t}/tools/${v.id}`, { method: "PATCH", body: { enabled: v.enabled, requiresApproval: v.requiresApproval } }), onSuccess: () => qc.invalidateQueries({ queryKey: [t, "tools"] }) });
  return (
    <div>
      <State q={q} empty="No tools." />
      {patch.error && <p role="alert" className="text-red-700">{errMsg(patch.error)}</p>}
      <table className="w-full bg-white text-sm shadow"><thead><tr className="text-left"><th className="p-2">Tool</th><th>Description</th><th>Schema</th><th>Enabled</th><th>Needs approval</th></tr></thead><tbody>
        {q.data?.data.map((x: any) => <tr key={x.id} className="border-t align-top"><td className="p-2 font-mono">{x.name} v{x.schema_version}</td><td>{x.description}</td><td><pre className="text-xs">{JSON.stringify(x.input_schema.properties)}</pre></td>
          <td><input type="checkbox" aria-label={`Enable ${x.name}`} checked={x.enabled} onChange={(e) => patch.mutate({ id: x.id, enabled: e.target.checked })} /></td>
          <td><input type="checkbox" aria-label={`Require approval for ${x.name}`} checked={x.requires_approval} onChange={(e) => patch.mutate({ id: x.id, requiresApproval: e.target.checked })} /></td></tr>)}
      </tbody></table>
    </div>
  );
}

function Trace({ ex }: { ex: any }) {
  return (
    <div className="space-y-1 text-sm">
      <p>Status: <b>{ex.status}</b> · tokens {ex.tokens_in + ex.tokens_out} · cost ${Number(ex.cost_usd).toFixed(5)} {ex.error && <span className="text-red-700">· {ex.error}</span>}</p>
      {ex.output && <p className="rounded bg-slate-100 p-2" data-testid="output">{ex.output}</p>}
      <ol className="list-decimal pl-5">{ex.steps?.map((s: any) => <li key={s.seq}><b>{s.kind}</b> <code className="text-xs">{JSON.stringify({ ...s.detail, context: undefined })}</code></li>)}</ol>
    </div>
  );
}

function Run({ t }: { t: string }) {
  const agents = useQuery({ queryKey: [t, "agents"], queryFn: () => api(`/tenants/${t}/agents`) });
  const qc = useQueryClient();
  const run = useMutation({ mutationFn: (v: { agentId: string; input: string }) => api(`/tenants/${t}/executions`, { method: "POST", body: v, headers: { "idempotency-key": crypto.randomUUID() } }), onSuccess: () => { qc.invalidateQueries({ queryKey: [t, "executions"] }); qc.invalidateQueries({ queryKey: [t, "approvals"] }); } });
  return (
    <div className="space-y-3">
      <form className="space-y-2 rounded bg-white p-4 shadow" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); run.mutate({ agentId: String(f.get("agent")), input: String(f.get("input")) }); }}>
        <label className="block text-sm">Agent <select name="agent" required className="rounded border px-2 py-1">{agents.data?.data.filter((a: any) => a.active_prompt_version).map((a: any) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
        <label className="block text-sm">Input<textarea name="input" required maxLength={8000} rows={3} className="w-full rounded border px-2 py-1" placeholder='Try: hello [[tool:echo {"text":"hi"}]]' /></label>
        <button disabled={run.isPending} className="rounded bg-indigo-600 px-3 py-2 text-white disabled:opacity-50">{run.isPending ? "Running…" : "Run agent"}</button>
      </form>
      {run.error && <p role="alert" className="text-red-700">{errMsg(run.error)}</p>}
      {run.data && <div className="rounded bg-white p-4 shadow"><Trace ex={run.data} /></div>}
    </div>
  );
}

function Executions({ t }: { t: string }) {
  const q = useQuery({ queryKey: [t, "executions"], queryFn: () => api(`/tenants/${t}/executions`) });
  const [open, setOpen] = useState<string | null>(null);
  const detail = useQuery({ queryKey: [t, "execution", open], queryFn: () => api(`/tenants/${t}/executions/${open}`), enabled: !!open });
  return (
    <div className="space-y-2">
      <State q={q} empty="No executions yet." />
      {q.data?.data.map((e: any) => <div key={e.id} className="rounded bg-white p-3 shadow"><button className="text-left underline" onClick={() => setOpen(open === e.id ? null : e.id)}>{e.status} — {e.input.slice(0, 80)}</button> <span className="text-xs text-slate-500">{new Date(e.started_at).toLocaleString()}</span>{open === e.id && detail.data && <Trace ex={detail.data} />}</div>)}
    </div>
  );
}

function Approvals({ t }: { t: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: [t, "approvals"], queryFn: () => api(`/tenants/${t}/approvals`) });
  const decide = useMutation({ mutationFn: (v: { id: string; approve: boolean }) => api(`/tenants/${t}/approvals/${v.id}/decision`, { method: "POST", body: { approve: v.approve } }), onSuccess: () => { qc.invalidateQueries({ queryKey: [t, "approvals"] }); qc.invalidateQueries({ queryKey: [t, "executions"] }); } });
  return (
    <div className="space-y-2">
      <State q={q} empty="No approval requests." />
      {decide.error && <p role="alert" className="text-red-700">{errMsg(decide.error)}</p>}
      {q.data?.data.map((a: any) => <div key={a.id} className="rounded bg-white p-3 shadow"><b>{a.tool_name}</b> <code className="text-xs">{JSON.stringify(a.arguments)}</code> — <span>{a.status}</span><p className="text-sm text-slate-600">Run input: {a.input.slice(0, 100)}</p>
        {a.status === "pending" && <div className="mt-1 flex gap-2"><button className="rounded bg-green-700 px-3 py-1 text-white" onClick={() => decide.mutate({ id: a.id, approve: true })}>Approve</button><button className="rounded bg-red-700 px-3 py-1 text-white" onClick={() => decide.mutate({ id: a.id, approve: false })}>Reject</button></div>}</div>)}
    </div>
  );
}

function Audit({ t }: { t: string }) {
  const q = useQuery({ queryKey: [t, "audit"], queryFn: () => api(`/tenants/${t}/audit-logs`) });
  return (
    <div>
      <State q={q} empty="No audit entries." />
      <table className="w-full bg-white text-sm shadow"><thead><tr className="text-left"><th className="p-2">When</th><th>Action</th><th>Resource</th><th>Request</th></tr></thead><tbody>
        {q.data?.data.map((l: any) => <tr key={l.id} className="border-t"><td className="p-2">{new Date(l.created_at).toLocaleString()}</td><td>{l.action}</td><td>{l.resource}</td><td className="font-mono text-xs">{l.request_id?.slice(0, 8)}</td></tr>)}
      </tbody></table>
    </div>
  );
}
