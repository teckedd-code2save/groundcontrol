"use client";

import { useCallback, useEffect, useState } from "react";

type Policy = { executor: "agent" | "actions" | "docker-agentic"; branch: string; workflowName: string; autoDeploy: boolean };
type Snapshot = { policy: Policy | null; suggestedBranch?: string; canEdit: boolean; latest: { type: string; status: string } | null };
const active = new Set(["pending", "running", "verifying", "uncertain"]);

export function GithubDeliveryPanel({ slug }: { slug: string }) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [draft, setDraft] = useState<Policy | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean; url?: string } | null>(null);
  const endpoint = `/api/deployment-inventory/${encodeURIComponent(slug)}/delivery`;

  const load = useCallback(async () => {
    const response = await fetch(endpoint, { cache: "no-store" });
    if (!response.ok) throw new Error("Could not read image delivery settings.");
    const data: Snapshot = await response.json();
    setSnapshot(data);
    setDraft((value) => value ?? data.policy ?? { executor: "actions", branch: data.suggestedBranch || "main", workflowName: "Build & Publish", autoDeploy: false });
  }, [endpoint]);

  useEffect(() => {
    void load().catch((error) => setMessage({ text: error.message, error: true }));
  }, [load]);

  const status = snapshot?.latest?.status;
  useEffect(() => {
    if (!status || !active.has(status) || status === "uncertain") return;
    const poll = window.setInterval(() => { void load().catch(() => {}); }, 4000);
    return () => window.clearInterval(poll);
  }, [load, status]);

  const changed = JSON.stringify(snapshot?.policy) !== JSON.stringify(draft);
  const locked = busy || !snapshot?.canEdit || Boolean(status && active.has(status));
  const brand = snapshot?.policy?.executor === "actions" ? "GitHub Actions" : snapshot?.policy?.executor === "docker-agentic" ? "Docker cloud sandbox" : "on-server BuildKit";
  async function submit(action: "save" | "build" | "release") {
    if (!snapshot || !draft || locked) return;
    if (action !== "save") {
      if (!snapshot.policy) return;
      const detail = action === "release" ? "Release the verified GitHub Actions build"
        : brand === "GitHub Actions" ? `Run “${snapshot.policy.workflowName}” in GitHub Actions` : `Build and deploy with ${brand}`;
      if (!window.confirm(`${detail} for ${snapshot.policy.branch}?`)) return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const result = await fetch(endpoint, {
        method: action === "save" ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(action === "save" ? draft : { ...snapshot.policy, action }),
      });
      const data = await result.json();
      if (!result.ok) throw new Error(data.error || "Image delivery request failed.");
      if (action === "save") {
        setDraft(data.policy);
        setMessage({ text: "Saved. No build or deployment was started." });
      } else if (data.runUrl) {
        setMessage({
          text: data.autoDeploy ? "Workflow requested. A verified successful run can release automatically." : "Workflow requested. Release the verified build here once it passes.",
          url: data.runUrl,
        });
      } else {
        setMessage({ text: `Delivery queued for ${data.commitSha.slice(0, 12)}.` });
      }
      await load();
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Image delivery request failed.", error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-4 border border-border bg-card p-5" aria-label="GitHub image delivery">
      <div>
        <p className="gc-eyebrow">GitHub image delivery</p>
        <h2 className="mt-1 text-base font-medium">Build settings</h2>
        <p className="text-xs text-muted">Changing the builder does not move or restart the running app.</p>
        {status && <p className="text-xs text-muted" aria-live="polite">{snapshot?.latest?.type === "deployment.release" ? "Latest release" : "Latest build"}: {status}</p>}
      </div>
      {draft && (
        <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void submit("save"); }}>
          <fieldset disabled={locked} className="grid gap-3 sm:grid-cols-2">
            <label className="text-xs">Image builder
              <select className="gc-input mt-1 w-full" value={draft.executor} onChange={(event) => setDraft({ ...draft, executor: event.target.value as Policy["executor"] })}>
                <option value="actions">GitHub Actions (recommended)</option>
                <option value="docker-agentic">Docker cloud sandbox</option>
                <option value="agent">On-server BuildKit (advanced)</option>
              </select>
            </label>
            <label className="text-xs">Branch
              <input required className="gc-input mt-1 w-full" value={draft.branch} onChange={(event) => setDraft({ ...draft, branch: event.target.value })} />
            </label>
            {draft.executor === "actions" && <label className="text-xs">Build workflow name
              <input required maxLength={150} className="gc-input mt-1 w-full" value={draft.workflowName} onChange={(event) => setDraft({ ...draft, workflowName: event.target.value })} />
            </label>}
            <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={draft.autoDeploy} onChange={(event) => setDraft({ ...draft, autoDeploy: event.target.checked })} /> Deploy automatically</label>
          </fieldset>
          {draft.executor === "docker-agentic" && <p className="text-xs text-muted">Requires Docker cloud access and package publishing credentials. Docker bills separately.</p>}
          {snapshot?.canEdit && <div className="flex flex-wrap gap-2">
            <button className="gc-button gc-button-secondary" disabled={locked || !changed}>Save settings</button>
            <button type="button" className="gc-button gc-button-primary" disabled={locked || changed} onClick={() => void submit("build")}>
              {brand === "GitHub Actions" ? "Run GitHub workflow" : "Build and deploy"}
            </button>
            {snapshot.policy?.executor === "actions" && !snapshot.policy.autoDeploy && <button type="button" className="gc-button gc-button-secondary" disabled={locked || changed} onClick={() => void submit("release")}>Release verified build</button>}
          </div>}
        </form>
      )}
      {message && <p className={`text-xs ${message.error ? "text-error" : "text-muted"}`} role={message.error ? "alert" : "status"}>
        {message.text} {message.url && <a className="underline" href={message.url} target="_blank" rel="noreferrer">Open in GitHub</a>}
      </p>}
    </section>
  );
}
