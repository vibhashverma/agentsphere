"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, ApiError } from "@/lib/api";

const errMsg = (e: unknown) => (e instanceof ApiError ? `${e.message}${e.requestId ? ` (ref ${e.requestId.slice(0, 8)})` : ""}` : "Unexpected error");
function State({ q, empty }: { q: { isLoading: boolean; error: unknown; data: unknown }; empty?: string }) {
  if (q.isLoading) return <p role="status" className="text-slate-500">Loading…</p>;
  if (q.error) return <p role="alert" className="text-red-700">{errMsg(q.error)}</p>;
  if (empty && Array.isArray(q.data) && q.data.length === 0) return <p className="text-slate-500">{empty}</p>;
  return null;
}

type WStep = { type: "agent" | "approval" | "condition"; agentId?: string; prompt?: string; message?: string; contains?: string };

export function Workflows({ t }: { t: string }) {
  const qc = useQueryClient();
  const agents = useQuery({ queryKey: [t, "agents"], queryFn: () => api(`/tenants/${t}/agents`) });
  const wfs = useQuery({ queryKey: [t, "workflows"], queryFn: () => api(`/tenants/${t}/workflows`) });
  const runs = useQuery({ queryKey: [t, "wruns"], queryFn: () => api(`/tenants/${t}/workflow-runs`) });
  const [steps, setSteps] = useState<WStep[]>([]);
  const [name, setName] = useState("");
  const [input, setInput] = useState("");
  const clean = (x: WStep) => (x.type === "agent" ? { type: x.type, agentId: x.agentId, prompt: x.prompt } : x.type === "approval" ? { type: x.type, message: x.message || "Approval required" } : { type: x.type, contains: x.contains });
  const save = useMutation({ mutationFn: () => api(`/tenants/${t}/workflows`, { method: "POST", body: { name, steps: steps.map(clean) } }), onSuccess: () => { setSteps([]); setName(""); qc.invalidateQueries({ queryKey: [t, "workflows"] }); } });
  const run = useMutation({ mutationFn: (id: string) => api(`/tenants/${t}/workflows/${id}/runs`, { method: "POST", body: { input } }), onSuccess: () => { qc.invalidateQueries({ queryKey: [t, "wruns"] }); qc.invalidateQueries({ queryKey: [t, "approvals"] }); } });
  const set = (i: number, patch: Partial<WStep>) => setSteps(steps.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const move = (i: number, d: number) => { const n = [...steps]; const j = i + d; if (j < 0 || j >= n.length) return; [n[i], n[j]] = [n[j], n[i]]; setSteps(n); };
  const inp = "mt-1 w-full rounded border px-2 py-1";
  return (
    <div className="grid gap-6 md:grid-cols-2">
      <section className="space-y-3 rounded bg-white p-4 shadow" aria-label="Workflow builder">
        <h2 className="font-semibold">Structured workflow builder</h2>
        <input aria-label="Workflow name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Workflow name" className="w-full rounded border px-2 py-1" />
        <ol className="space-y-2">{steps.map((s, i) => (
          <li key={i} className="rounded border p-2 text-sm"><b>{i + 1}. {s.type}</b>
            {s.type === "agent" && <><select aria-label={`Step ${i + 1} agent`} value={s.agentId ?? ""} onChange={(e) => set(i, { agentId: e.target.value })} className="ml-2 rounded border"><option value="">choose agent…</option>{agents.data?.data.map((a: any) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
              <input aria-label={`Step ${i + 1} prompt`} value={s.prompt ?? ""} onChange={(e) => set(i, { prompt: e.target.value })} placeholder="Prompt; use {{input}} and {{prev}}" className={inp} /></>}
            {s.type === "approval" && <input aria-label={`Step ${i + 1} message`} value={s.message ?? ""} onChange={(e) => set(i, { message: e.target.value })} placeholder="Approval message" className={inp} />}
            {s.type === "condition" && <input aria-label={`Step ${i + 1} contains`} value={s.contains ?? ""} onChange={(e) => set(i, { contains: e.target.value })} placeholder="Continue only if previous output contains…" className={inp} />}
            <div className="mt-1 space-x-2"><button className="underline" onClick={() => move(i, -1)}>Up</button><button className="underline" onClick={() => move(i, 1)}>Down</button><button className="text-red-700 underline" onClick={() => setSteps(steps.filter((_, j) => j !== i))}>Remove</button></div></li>))}</ol>
        {steps.length === 0 && <p className="text-sm text-slate-500">No steps yet.</p>}
        <div className="space-x-2">{(["agent", "approval", "condition"] as const).map((k) => <button key={k} className="rounded border px-2 py-1" onClick={() => setSteps([...steps, { type: k }])}>+ {k}</button>)}</div>
        {save.error && <p role="alert" className="text-red-700">{errMsg(save.error)}</p>}
        <button disabled={!name.trim() || steps.length === 0 || save.isPending} onClick={() => save.mutate()} className="rounded bg-indigo-600 px-3 py-2 text-white disabled:opacity-40">Save &amp; publish</button>
      </section>
      <section className="space-y-2" aria-label="Workflows">
        <h2 className="font-semibold">Workflows</h2>
        <State q={wfs} empty="No workflows yet." />
        <input aria-label="Workflow run input" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Run input" className="w-full rounded border px-2 py-1" />
        {run.error && <p role="alert" className="text-red-700">{errMsg(run.error)}</p>}
        {wfs.data?.data.map((w: any) => <div key={w.id} className="rounded bg-white p-3 shadow" data-testid="wf"><b>{w.name}</b> <span className="text-xs text-slate-500">v{w.active_version} · {w.steps.map((x: any) => x.type).join(" → ")}</span><div><button disabled={!input.trim() || run.isPending} onClick={() => run.mutate(w.id)} className="mt-1 rounded bg-slate-800 px-3 py-1 text-white disabled:opacity-40">Run</button></div></div>)}
        <h3 className="mt-3 font-semibold">Recent runs</h3>
        {runs.data?.data.map((r: any) => <p key={r.id} className="rounded bg-white p-2 text-sm shadow">{r.status} — step {r.current_step}{r.error && <span className="text-slate-500"> ({r.error})</span>}{r.status === "awaiting_approval" && <span className="text-amber-700"> · waiting in Approvals</span>}</p>)}
      </section>
    </div>
  );
}

export function Admin() {
  const o = useQuery({ queryKey: ["admin"], queryFn: () => api("/admin/overview") });
  const ts = useQuery({ queryKey: ["admin-tenants"], queryFn: () => api("/admin/tenants") });
  const qc = useQueryClient();
  const set = useMutation({ mutationFn: (v: { id: string; status: string }) => api(`/admin/tenants/${v.id}/status`, { method: "POST", body: { status: v.status } }), onSuccess: () => qc.invalidateQueries({ queryKey: ["admin-tenants"] }) });
  if (o.isLoading || o.error) return <State q={o} />;
  return (
    <section aria-label="Platform administration" className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-4">{[["Tenants", o.data.tenants], ["Users", o.data.users], ["Executions", o.data.executions], ["Failed jobs", o.data.failedJobs]].map(([k, v]) => <div key={String(k)} className="rounded bg-white p-4 shadow"><div className="text-sm text-slate-500">{k}</div><div className="text-2xl font-semibold">{v}</div></div>)}</div>
      <p className="text-sm">Platform usage: {Number(o.data.usage.tokens).toLocaleString()} tokens, ${o.data.usage.cost.toFixed(4)} (simulated).</p>
      {set.error && <p role="alert" className="text-red-700">{errMsg(set.error)}</p>}
      <table className="w-full bg-white text-sm shadow"><thead><tr className="text-left"><th className="p-2">Tenant</th><th>Status</th><th>Executions</th><th /></tr></thead><tbody>{ts.data?.data.map((x: any) => <tr key={x.id} className="border-t"><td className="p-2">{x.name}</td><td>{x.status}</td><td>{x.executions}</td><td><button className="underline" onClick={() => set.mutate({ id: x.id, status: x.status === "active" ? "suspended" : "active" })}>{x.status === "active" ? "Suspend" : "Reactivate"}</button></td></tr>)}</tbody></table>
      <h3 className="font-semibold">Recent platform audit</h3>
      <ul className="text-sm">{o.data.audit.map((a: any) => <li key={a.id}>{new Date(a.created_at).toLocaleString()} — {a.action} {a.resource}</li>)}</ul>
    </section>
  );
}
