"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AmbientShader } from "@/components/AmbientShader";
import PublishInstanceStep from "@/components/PublishInstanceStep";
import LocalWorkspaceSetup from "@/components/LocalWorkspaceSetup";
import LocalWorkspaceReview, { type WorkspaceScan } from "@/components/LocalWorkspaceReview";

type WizardStep = "welcome" | "connect" | "publish" | "probing" | "ready";

const WIZARD_STEPS: { id: WizardStep; label: string }[] = [
  { id: "welcome", label: "Welcome" },
  { id: "connect", label: "Connect" },
  { id: "publish", label: "Access" },
  { id: "probing", label: "Scan" },
  { id: "ready", label: "Ready" },
];

type ExistingVps = {
  id: number;
  name: string;
  host: string;
  isActive?: boolean;
  isLocal?: boolean;
};

export default function OnboardingClient({ localDesktop }: { localDesktop: boolean }) {
  const router = useRouter();
  const [step, setStep] = useState<WizardStep>("welcome");
  const [showDomainSetup, setShowDomainSetup] = useState(false);
  /** true when user clicked Add Server or ?add=1 — never auto-probe existing */
  const [addMode, setAddMode] = useState(false);
  const [existingServers, setExistingServers] = useState<ExistingVps[]>([]);
  const [scanElapsed, setScanElapsed] = useState(0);
  const [serverScan, setServerScan] = useState<{
    os: string; dockerReady: boolean; dockerMissing: boolean;
    containers: number | null; proxy: string;
  } | null>(null);
  const [scanError, setScanError] = useState<string | undefined>();
  const [scanResult, setScanResult] = useState<WorkspaceScan | null>(null);
  const activeLocalHost = !addMode && existingServers.some((server) => server.isActive && server.isLocal);
  const localWorkspace = localDesktop && activeLocalHost;
  const installedServer = !localDesktop && activeLocalHost;

  const [serverForm, setServerForm] = useState({
    name: "primary",
    host: "",
    port: 22,
    username: "root",
    authType: "key" as "key" | "password",
    privateKey: "",
    password: "",
    isLocal: false,
  });
  const [connecting, setConnecting] = useState(false);
  const [testing, setTesting] = useState(false);
  const [connectError, setConnectError] = useState("");
  const [testOk, setTestOk] = useState<string | null>(null);
  const [hasVps, setHasVps] = useState<boolean | null>(null);

  useEffect(() => {
    if (step !== "probing") return;
    const startedAt = Date.now();
    const timer = window.setInterval(() => setScanElapsed(Math.floor((Date.now() - startedAt) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, [step]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const wantAdd =
      params.get("add") === "1" ||
      params.get("mode") === "add" ||
      params.get("new") === "1";
    setAddMode(wantAdd);

    fetch("/api/vps")
      .then((r) => (r.ok ? r.json() : []))
      .then((configs: ExistingVps[]) => {
        const list = Array.isArray(configs) ? configs : [];
        setExistingServers(list);
        if (list.length > 0) {
          setHasVps(true);
          if (wantAdd) {
            // Additional servers are explicit. The canonical installer already
            // enrolls the GroundControl host as a local target.
            setServerForm((f) => ({
              ...f,
              name: `vps-${list.length + 1}`,
              isLocal: false,
            }));
            setStep("connect");
          } else {
            setAddMode(false);
            setStep("publish");
          }
        } else {
          setHasVps(false);
          setStep("welcome");
        }
      })
      .catch(() => {
        setHasVps(false);
        setStep("welcome");
      });
  }, []);



  async function testSshConnection(): Promise<boolean> {
    setTesting(true);
    setConnectError("");
    setTestOk(null);
    try {
      const res = await fetch("/api/vps/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          host: serverForm.host,
          port: serverForm.port,
          username: serverForm.username,
          authType: serverForm.authType,
          privateKey: serverForm.privateKey || undefined,
          password: serverForm.password || undefined,
          isLocal: serverForm.isLocal,
        }),
      });
      const data = await res.json();
      if (data.success) {
        setTestOk(data.message || "Connection successful");
        return true;
      }
      setConnectError(data.message || data.error || "Connection test failed");
      return false;
    } catch (err) {
      setConnectError(err instanceof Error ? err.message : "Connection test failed");
      return false;
    } finally {
      setTesting(false);
    }
  }

  async function handleConnect(e: React.FormEvent) {
    e.preventDefault();
    if (!serverForm.isLocal && (!serverForm.host || !serverForm.username)) {
      setConnectError("Host and username are required for remote servers.");
      return;
    }
    if (!serverForm.isLocal && serverForm.authType === "key" && !serverForm.privateKey.trim()) {
      setConnectError("Paste an SSH private key, or switch to password auth.");
      return;
    }
    if (!serverForm.isLocal && serverForm.authType === "password" && !serverForm.password) {
      setConnectError("Password is required.");
      return;
    }

    setConnecting(true);
    setConnectError("");
    try {
      // Always test before save (remote)
      if (!serverForm.isLocal) {
        const ok = await testSshConnection();
        if (!ok) {
          setConnecting(false);
          return;
        }
      }

      const res = await fetch("/api/vps", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(serverForm),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || "Failed to save server");
      }
      const created = await res.json().catch(() => ({}));
      const newId = Number(created?.id);
      if (newId) {
        await fetch("/api/vps/activate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: newId }),
        });
      } else {
        // Fallback: activate most recently updated
        const configs = await fetch("/api/vps").then((r) => r.json());
        if (Array.isArray(configs) && configs[0]?.id) {
          await fetch("/api/vps/activate", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: configs[0].id }),
          });
        }
      }
      if (addMode && existingServers.length > 0) {
        await runProbe();
      } else {
        setStep("publish");
      }
    } catch (err) {
      setConnectError(err instanceof Error ? err.message : "Connection failed");
    } finally {
      setConnecting(false);
    }
  }

  async function runProbe() {
    setScanElapsed(0);
    setStep("probing");
    setScanResult(null);
    setServerScan(null);
    setScanError(undefined);
    try {
      const res = await fetch("/api/onboarding/probe");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Probe failed. Check the selected host connection.");
      if (localWorkspace) {
        if (data.error) throw new Error(data.error);
        if (!data.layout?.dockerReady || !Array.isArray(data.containers) || !Array.isArray(data.projects)) throw new Error("Docker discovery is unavailable. Start Docker Desktop/Engine and check access, then retry the scan.");
        setScanResult({ containers: data.containers, projects: data.projects });
        setStep("ready");
        return;
      }
      if (!data.layout) throw new Error("GroundControl could not inspect this server. Check the connection and retry.");
      setServerScan({
        os: data.layout.osName || "Not identified",
        dockerReady: data.layout.dockerReady === true,
        dockerMissing: data.layout.dockerStatus === "missing",
        containers: !data.error && Array.isArray(data.containers) ? data.containers.length : null,
        proxy: data.reverseProxy?.type === "none" ? "None detected" : data.reverseProxy?.type || "Not verified",
      });
      if (data.error) setScanError("Container discovery did not finish. You can retry the scan.");
    } catch (error) {
      setScanError(error instanceof Error ? error.message : "Could not inspect the selected host.");
    }
    setStep("ready");
  }

  function onKeyFile(file: File | null) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setServerForm((f) => ({
        ...f,
        privateKey: String(reader.result || ""),
        authType: "key",
      }));
    };
    reader.readAsText(file);
  }

  if (hasVps === null) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <p className="font-mono text-xs text-muted">Checking setup…</p>
      </div>
    );
  }

  // ── Welcome ──────────────────────────────────────────
  if (step === "welcome" && hasVps === false) {
    return (
      <WizardChrome step={step} localWorkspace={localWorkspace}>
        <h1 className="text-3xl font-semibold tracking-tight">Connect your VPS</h1>
        <p className="mt-2 max-w-md text-sm text-muted leading-relaxed">
          The canonical installer enrolls the VPS it is running on automatically. Use this
          screen only when you are connecting a different server over SSH.
        </p>
        <ul className="mt-6 space-y-2 text-sm text-muted">
          <li className="flex gap-2">
            <span className="text-accent">1.</span> Local install is auto-connected
          </li>
          <li className="flex gap-2">
            <span className="text-accent">2.</span> Publish this GroundControl instance securely
          </li>
          <li className="flex gap-2">
            <span className="text-accent">3.</span> Auto-detect Docker, proxy and workloads
          </li>
          <li className="flex gap-2">
            <span className="text-accent">4.</span> Connect agents and start operating
          </li>
        </ul>
        <button
          type="button"
          onClick={() => setStep("connect")}
          className="mt-8 w-full rounded-md bg-accent py-3 text-sm font-mono text-[var(--accent-ink)] hover:bg-accent-bright"
        >
          Get started →
        </button>
        <p className="mt-4 text-center text-[11px] font-mono text-muted">
          Already installed on the VPS? Choose “This server” on the next step.
        </p>
      </WizardChrome>
    );
  }

  // ── Connect ──────────────────────────────────────────
  if (step === "connect") {
    return (
      <WizardChrome step={step} localWorkspace={localWorkspace}>
        <h1 className="text-2xl font-semibold tracking-tight">
          {addMode && existingServers.length > 0 ? "Add another server" : "Server connection"}
        </h1>
        <p className="mt-1 text-xs text-muted">
          {addMode && existingServers.length > 0
            ? "Connect a second VPS. We will activate it after a successful test — your previous servers stay saved."
            : "We test SSH before saving credentials. Secrets are encrypted at rest."}
        </p>

        {existingServers.length > 0 && (
          <div className="mt-4 rounded-md border border-border bg-card/80 p-3">
            <p className="mb-2 text-[10px] font-mono uppercase tracking-wider text-muted">
              Already connected ({existingServers.length})
            </p>
            <ul className="space-y-1.5">
              {existingServers.map((s) => (
                <li
                  key={s.id}
                  className="flex items-center justify-between gap-2 text-xs font-mono text-muted"
                >
                  <span className="truncate text-foreground/90">
                    {s.name}
                    <span className="text-muted"> · {s.isLocal ? "local" : s.host}</span>
                  </span>
                  {s.isActive && (
                    <span className="shrink-0 rounded-md bg-accent/15 px-1.5 py-0.5 text-[9px] text-accent">
                      active
                    </span>
                  )}
                </li>
              ))}
            </ul>
            <button
              type="button"
              onClick={() => router.push("/settings?tab=connections")}
              className="mt-2 text-[11px] font-mono text-accent hover:text-accent-bright"
            >
              Manage connections in Settings →
            </button>
          </div>
        )}

        <form onSubmit={handleConnect} className="mt-6 space-y-4 rounded-lg border border-border bg-card p-5">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setServerForm({ ...serverForm, isLocal: true })}
              className={`flex-1 rounded-md border p-3 text-center text-sm ${
                serverForm.isLocal
                  ? "border-accent bg-accent/10 text-accent"
                  : "border-border hover:border-accent/40"
              }`}
            >
              This server
              <span className="mt-1 block text-[10px] font-mono text-muted">
                {addMode && existingServers.length > 0
                  ? "GC host machine"
                  : "Local / same host"}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setServerForm({ ...serverForm, isLocal: false })}
              className={`flex-1 rounded-md border p-3 text-center text-sm ${
                !serverForm.isLocal
                  ? "border-accent bg-accent/10 text-accent"
                  : "border-border hover:border-accent/40"
              }`}
            >
              Remote SSH
              <span className="mt-1 block text-[10px] font-mono text-muted">New VPS by IP/host</span>
            </button>
          </div>

          <div>
            <label className="mb-1 block text-xs font-mono text-muted">Connection name</label>
            <input
              type="text"
              value={serverForm.name}
              onChange={(e) => setServerForm({ ...serverForm, name: e.target.value })}
              className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm font-mono outline-none focus:border-accent"
            />
          </div>

          {!serverForm.isLocal && (
            <>
              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <label className="mb-1 block text-xs font-mono text-muted">Host / IP</label>
                  <input
                    type="text"
                    value={serverForm.host}
                    onChange={(e) => setServerForm({ ...serverForm, host: e.target.value })}
                    placeholder="198.51.100.12 or vps.example.com"
                    className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm font-mono outline-none focus:border-accent"
                    required
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-mono text-muted">Port</label>
                  <input
                    type="number"
                    value={serverForm.port}
                    onChange={(e) =>
                      setServerForm({ ...serverForm, port: parseInt(e.target.value, 10) || 22 })
                    }
                    className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm font-mono outline-none focus:border-accent"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-mono text-muted">SSH username</label>
                <input
                  type="text"
                  value={serverForm.username}
                  onChange={(e) => setServerForm({ ...serverForm, username: e.target.value })}
                  placeholder="root"
                  className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm font-mono outline-none focus:border-accent"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-mono text-muted">Authentication</label>
                <div className="mb-2 flex gap-2">
                  {(["key", "password"] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setServerForm({ ...serverForm, authType: t })}
                      className={`rounded-md border px-3 py-1.5 text-xs font-mono ${
                        serverForm.authType === t
                          ? "border-accent bg-accent/10 text-accent"
                          : "border-border"
                      }`}
                    >
                      {t === "key" ? "Private key" : "Password"}
                    </button>
                  ))}
                </div>
                {serverForm.authType === "key" ? (
                  <div className="space-y-2">
                    <textarea
                      value={serverForm.privateKey}
                      onChange={(e) => setServerForm({ ...serverForm, privateKey: e.target.value })}
                      placeholder="Paste PEM private key…"
                      rows={4}
                      className="w-full rounded-md border border-border bg-background px-3 py-2 text-xs font-mono outline-none focus:border-accent"
                    />
                    <label className="inline-flex cursor-pointer items-center gap-2 text-[11px] font-mono text-muted hover:text-accent">
                      <input
                        type="file"
                        accept=".pem,.key,text/*"
                        className="hidden"
                        onChange={(e) => onKeyFile(e.target.files?.[0] || null)}
                      />
                      Or upload key file
                    </label>
                  </div>
                ) : (
                  <input
                    type="password"
                    value={serverForm.password}
                    onChange={(e) => setServerForm({ ...serverForm, password: e.target.value })}
                    className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm font-mono outline-none focus:border-accent"
                  />
                )}
              </div>
            </>
          )}

          {testOk && (
            <div className="rounded-md border border-success/30 bg-success/10 p-3 text-sm text-success">
              {testOk}
            </div>
          )}
          {connectError && (
            <div className="rounded-md border border-error/30 bg-error/10 p-3 text-sm text-error">
              {connectError}
            </div>
          )}

          <div className="flex flex-col gap-2 sm:flex-row">
            {!serverForm.isLocal && (
              <button
                type="button"
                disabled={testing || connecting}
                onClick={() => testSshConnection()}
                className="rounded-md border border-border px-4 py-3 text-sm font-mono hover:border-accent hover:text-accent disabled:opacity-50"
              >
                {testing ? "Testing…" : "Test connection"}
              </button>
            )}
            <button
              type="submit"
              disabled={connecting || testing}
              className="flex-1 rounded-md bg-accent py-3 text-sm font-mono text-[var(--accent-ink)] hover:bg-accent-bright disabled:opacity-50"
            >
              {connecting ? "Saving…" : "Continue →"}
            </button>
          </div>
        </form>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {existingServers.length === 0 ? (
            <button
              type="button"
              onClick={() => setStep("welcome")}
              className="text-xs font-mono text-muted hover:text-accent"
            >
              ← Back
            </button>
          ) : (
            <button
              type="button"
              onClick={() => router.push("/dashboard")}
              className="text-xs font-mono text-muted hover:text-accent"
            >
              ← Cancel, keep current servers
            </button>
          )}
        </div>
      </WizardChrome>
    );
  }

  // ── Publish this GroundControl instance ──────────────
  if (step === "publish" && localWorkspace) {
    return <WizardChrome step={step} localWorkspace><LocalWorkspaceSetup onComplete={() => void runProbe()} /></WizardChrome>;
  }

  if (step === "publish") {
    return (
      <WizardChrome step={step} localWorkspace={localWorkspace} hideProgress={installedServer}>
        <h1 className="text-2xl font-semibold tracking-tight">{showDomainSetup ? "Set up a custom domain" : installedServer ? "GroundControl is ready" : "Dashboard access is ready"}</h1>
        <p className="mt-1 max-w-lg text-sm leading-relaxed text-muted">
          {installedServer
            ? "Deploy to this server using your current dashboard link. A custom domain is optional."
            : "Keep using the link you opened. A custom domain is optional."}
        </p>
        {showDomainSetup ? (
          <PublishInstanceStep
            domainOnly
            completeLabel={installedServer ? "Deploy your first app" : undefined}
            onComplete={() => installedServer ? router.push("/projects?start=deploy") : void runProbe()}
            onBack={() => setShowDomainSetup(false)}
          />
        ) : (
          <div className="mt-6 space-y-3">
            {installedServer ? (
              <Link href="/projects?start=deploy" className="gc-button gc-button-primary w-full">
                Deploy your first app
              </Link>
            ) : (
              <button type="button" onClick={() => void runProbe()} className="gc-button gc-button-primary w-full">
                Continue to server scan →
              </button>
            )}
            <div className="flex flex-wrap items-center gap-4">
              {installedServer && <Link href="/dashboard" className="gc-button gc-button-quiet">Open dashboard</Link>}
              {existingServers.length === 0 && (
                <button type="button" onClick={() => setStep("connect")} className="gc-button gc-button-quiet">
                  Back
                </button>
              )}
              <button type="button" onClick={() => setShowDomainSetup(true)} className="gc-button gc-button-quiet">
                Set up a custom domain
              </button>
            </div>
          </div>
        )}
      </WizardChrome>
    );
  }

  // ── Probing ──────────────────────────────────────────
  if (step === "probing") {
    return (
      <WizardChrome step={step} localWorkspace={localWorkspace}>
        <div className="flex flex-1 flex-col items-center justify-center py-20 text-center">
          <div className="mb-6 flex h-16 w-16 items-center justify-center rounded-lg border border-accent/30 bg-accent/10">
            <span className="text-2xl text-accent animate-pulse">◉</span>
          </div>
          <h1 className="text-xl font-semibold tracking-tight">{localWorkspace ? "Finding your Docker apps" : "Scanning your server"}</h1>
          <p className="mt-2 max-w-sm text-sm font-mono text-muted">
            {localWorkspace ? "Looking for running containers and projects in your shared folder. Your apps won’t be changed." : "OS · Docker · containers · reverse proxy · existing projects"}
          </p>
          <p role="status" className="mt-4 max-w-md text-sm text-muted">
            {scanElapsed >= 20
              ? "Still waiting for the host checks to finish. Some checks can take longer on a new installation. No applications are being installed or restarted."
              : "Checking the selected host. No applications are being installed or restarted."}
          </p>
          <p aria-live="off" className="mt-2 text-xs font-mono text-muted">Elapsed: {scanElapsed}s · Results appear when the scan finishes</p>
        </div>
      </WizardChrome>
    );
  }

  if (localWorkspace) {
    return (
      <WizardChrome step={step} localWorkspace>
        <LocalWorkspaceReview result={scanResult} error={scanError} onRetry={() => void runProbe()} onComplete={() => router.push("/dashboard")} onConnect={() => router.push("/onboarding?add=1")} />
      </WizardChrome>
    );
  }

  return (
    <WizardChrome step={step} localWorkspace={localWorkspace}>
      <h1 className="text-2xl font-semibold tracking-tight">
        {serverScan?.dockerReady ? (addMode ? "Server connected" : "GroundControl is ready") : "Check your server"}
      </h1>
      <p className="mt-2 text-sm leading-relaxed text-muted">
        {serverScan?.dockerReady
          ? "Start with your code or connect an app that’s already running. You can connect an AI agent later."
          : serverScan?.dockerMissing
            ? "Docker is missing on the selected server. Install it before launching an app."
            : "GroundControl hasn’t verified Docker access on the selected server yet."}
      </p>
      {scanError && <p role="status" className="mt-4 text-sm text-warning">{scanError}</p>}
      {serverScan && (
        <details className="mt-5 border-y border-border py-3 text-sm">
          <summary className="cursor-pointer font-medium">Server scan details</summary>
          <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
            <dt>Operating system</dt><dd className="text-muted">{serverScan.os}</dd>
            <dt>Docker</dt><dd className="text-muted">{serverScan.dockerReady ? "Reachable" : "Not ready"}</dd>
            <dt>Containers</dt><dd className="text-muted">{serverScan.containers ?? "Not verified"}</dd>
            <dt>Reverse proxy</dt><dd className="text-muted">{serverScan.proxy}</dd>
          </dl>
        </details>
      )}
      <div className="mt-6 flex flex-wrap gap-3">
        {serverScan?.dockerReady ? (
          <Link href="/projects?start=deploy" className="gc-button gc-button-primary">{addMode ? "Deploy an app" : "Deploy your first app"}</Link>
        ) : (
          <Link href="/services?tab=bootstrap" className="gc-button gc-button-primary">Open server tools</Link>
        )}
        {(!serverScan?.dockerReady || scanError) && <button type="button" onClick={() => void runProbe()} className="gc-button gc-button-secondary">Retry scan</button>}
        <Link href="/dashboard" className="gc-button gc-button-quiet">Open dashboard</Link>
      </div>
    </WizardChrome>
  );
}

function WizardChrome({ children, step, localWorkspace, hideProgress = false }: { children: React.ReactNode; step: WizardStep; localWorkspace: boolean; hideProgress?: boolean }) {
    const steps: { id: WizardStep; label: string }[] = localWorkspace
      ? [{ id: "publish", label: "Workspace" }, { id: "probing", label: "Scan" }, { id: "ready", label: "Review" }]
      : WIZARD_STEPS;
    const stepIndex = steps.findIndex((item) => item.id === step);
    return (
      <div className="relative min-h-screen overflow-hidden bg-background">
        <AmbientShader forceCss className="opacity-60" />
        <div className="relative z-10 mx-auto flex min-h-screen max-w-xl flex-col px-4 py-8 md:py-10">
          <div className="mb-8">
            <p className="mb-2 font-mono text-[10px] uppercase tracking-wider text-accent">
              GroundControl setup
            </p>
            {!hideProgress && <ol aria-label="Setup progress" className="flex flex-wrap gap-2">
              {steps.map((s, i) => {
                const active = s.id === step;
                const done = stepIndex > i || (step === "ready" && s.id !== "ready");
                return (
                  <li
                    aria-current={active ? "step" : undefined}
                    key={s.id}
                    className={`rounded-md px-2.5 py-1 text-[10px] font-mono ${
                      active
                        ? "bg-accent text-[var(--accent-ink)]"
                        : done
                          ? "bg-accent/15 text-accent"
                          : "bg-card text-muted border border-border"
                    }`}
                  >
                    <span className="mr-1.5" aria-hidden="true">{done ? "✓" : i + 1}</span>{s.label}
                  </li>
                );
              })}
            </ol>}
          </div>
          {children}
        </div>
      </div>
    );
  }
