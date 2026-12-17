// @vitest-environment-options {"url":"https://temporary.example.test/onboarding"}
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import OnboardingClient from "./OnboardingClient";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/components/AmbientShader", () => ({ AmbientShader: () => null }));

let root: Root;
let container: HTMLDivElement;
const verify = vi.fn();
const probe = vi.fn();
let temporaryAccess = false;
let activeServerIsLocal = true;
const scan = {
  layout: { dockerAvailable: true, dockerReady: true, dockerStatus: "ready", osName: "Alpine Linux", osFamily: "alpine" },
  containers: [{ name: "my-web-app", image: "example/web:1", status: "Up 2 minutes" }, { name: "my-database", image: "postgres:17" }],
  projects: [], reverseProxy: { type: "none" }, questions: [],
};
const json = (body: unknown, ok = true) => ({ ok, json: async () => body });

beforeEach(() => {
  temporaryAccess = false;
  activeServerIsLocal = true;
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.history.replaceState({}, "", "/onboarding");
  container = document.createElement("div"); document.body.append(container);
  root = createRoot(container);
  verify.mockResolvedValue(json({ verification: { ok: true, checks: {} } }));
  probe.mockResolvedValue(json(scan));
  vi.stubGlobal("fetch", vi.fn(async (url: string, options?: RequestInit) => {
    if (url === "/api/vps") return json([{ id: 1, name: "Local Docker workspace", isLocal: activeServerIsLocal, isActive: true }]);
    if (url === "/api/instance/publish" && options?.method === "POST") return verify(JSON.parse(String(options.body)));
    if (url === "/api/instance/publish") return json(temporaryAccess ? { localDesktop: false, mode: "quick_tunnel", publicUrl: window.location.origin } : { localDesktop: false, mode: "private" });
    if (url === "/api/onboarding/probe") return probe();
    throw new Error(`Unexpected request: ${url}`);
  }));
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

async function render(localDesktop = true) { await act(async () => root.render(<OnboardingClient localDesktop={localDesktop} />)); }
async function click(label: string) {
  const button = [...container.querySelectorAll("button")].find((item) => item.textContent?.includes(label));
  expect(button, `Missing button: ${label}`).toBeTruthy();
  await act(async () => button!.click());
}

it("checks the workspace and scans in one action, then shows actual apps without server jargon", async () => {
  await render();
  expect(container.textContent).toContain("Your workspace is ready");
  expect(container.textContent).not.toContain("Publish");
  await click("Scan my Docker apps");
  expect(verify).toHaveBeenCalledWith({ action: "verify" });
  expect(probe).toHaveBeenCalledOnce();
  expect(container.textContent).toContain("Found 2 running Docker containers");
  expect(container.textContent).toContain("my-web-app");
  for (const text of ["Alpine", "Caddy", "MCP", "**OS:**", "almost live", "scanned your server"]) expect(container.textContent).not.toContain(text);
  expect(container.querySelector('[aria-current="step"]')?.textContent).toContain("Review");
  await click("Open dashboard");
  expect(push).toHaveBeenCalledWith("/dashboard");
});

it("does not scan after a failed check, and lets the operator retry", async () => {
  verify.mockResolvedValueOnce(json({ verification: { ok: false, checks: { container: { status: "failed", detail: "App is still starting." } } } }));
  await render();
  await click("Scan my Docker apps");
  expect(probe).not.toHaveBeenCalled();
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("Make sure Docker is running");
  await click("Try again");
  expect(probe).toHaveBeenCalledOnce();
  expect(container.textContent).toContain("You’re ready to explore");
});

it("shows a recoverable scan error rather than claiming the workspace is ready", async () => {
  probe.mockResolvedValueOnce(json({ error: "Unavailable" }, false));
  await render(); await click("Scan my Docker apps");
  expect(container.textContent).toContain("We couldn’t finish the scan");
  expect(container.textContent).not.toContain("Open dashboard");
  probe.mockResolvedValue(json({ ...scan, containers: [] }));
  await click("Try the scan again");
  expect(container.textContent).toContain("No running containers found yet");
});

it("offers deployment directly on an installer-enrolled host without scanning", async () => {
  await render(false);
  expect(container.textContent).toContain("GroundControl is ready");
  for (const label of ["I have a domain", "Use Cloudflare Tunnel", "No domain yet", "Keep it private", "Create temporary HTTPS"]) {
    expect(container.textContent).not.toContain(label);
  }
  expect(vi.mocked(fetch).mock.calls.some(([url]) => url === "/api/instance/publish")).toBe(false);
  expect(container.querySelector('a[href="/projects?start=deploy"]')?.textContent).toBe("Deploy your first app");
  expect(container.querySelector('a[href="/dashboard"]')).not.toBeNull();
  expect(container.querySelector('[aria-label="Setup progress"]')).toBeNull();
  expect(container.textContent).not.toContain("Continue to server scan");
  expect(verify).not.toHaveBeenCalled();
  expect(probe).not.toHaveBeenCalled();
});

it("shows only custom domain choices on request and allows backing out without changes", async () => {
  temporaryAccess = true;
  await render(false);
  await click("Set up a custom domain");
  expect(container.textContent).toContain("I have a domain");
  expect(container.textContent).toContain("Use Cloudflare Tunnel");
  expect(container.textContent).not.toContain("Temporary HTTPS is already set up");
  expect(container.textContent).not.toContain("Keep it private");
  expect(container.querySelector("#gc-cf-token")).toBeNull();
  await click("Use Cloudflare Tunnel");
  expect(container.querySelector("#gc-cf-token")).not.toBeNull();
  await click("Back");
  expect(container.textContent).toContain("GroundControl is ready");
  expect(verify).not.toHaveBeenCalled();
  expect(probe).not.toHaveBeenCalled();
});

it("retains explicit remote connection setup on a desktop installation", async () => {
  window.history.replaceState({}, "", "/onboarding?add=1");
  await render();
  expect(container.textContent).toContain("Add another server");
  expect(container.textContent).not.toContain("Scan my Docker apps");
});

it("shows the failed discovery reason without treating installed Docker as ready", async () => {
  probe.mockResolvedValueOnce(json({ ...scan, layout: { ...scan.layout, dockerReady: false, dockerStatus: "unreachable" }, error: "Docker daemon is unreachable on this host. Start it and retry." }));
  await render(); await click("Scan my Docker apps");
  expect(container.textContent).toContain("Docker daemon is unreachable on this host");
  expect(container.textContent).not.toContain("Found 2 running");
  expect(container.textContent).not.toContain("Open dashboard");
});

it("shows elapsed scan time without inventing completed stages, then resets on retry", async () => {
  vi.useFakeTimers();
  try {
    let finish!: (value: unknown) => void;
    probe.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    await render(); await click("Scan my Docker apps");
    expect(container.textContent).toContain("Elapsed: 0s");
    await act(async () => { vi.advanceTimersByTime(21000); });
    expect(container.textContent).toContain("Elapsed: 21s");
    expect(container.textContent).toContain("Still waiting for the host checks");
    expect(container.textContent).not.toContain("You’re ready to explore");
    await act(async () => finish(json({ error: "Scan failed" }, false)));
    expect(container.textContent).toContain("Scan failed");
    probe.mockReturnValueOnce(new Promise(() => {}));
    await click("Try the scan again");
    expect(container.textContent).toContain("Elapsed: 0s");
    expect(container.textContent).not.toContain("Still waiting");
  } finally { vi.useRealTimers(); }
});

it("routes a scanned remote server into project setup without AI", async () => {
  activeServerIsLocal = false;
  temporaryAccess = true;
  await render(false);
  await click("Continue to server scan");
  const start = container.querySelector('a[href="/projects?start=deploy"]');
  expect(start?.textContent).toBe("Deploy your first app");
  expect(container.textContent).toContain("Server scan details");
  expect(container.querySelector("input")).toBeNull();
});

it("does not advertise launching when a remote scan cannot verify Docker", async () => {
  activeServerIsLocal = false;
  probe.mockResolvedValueOnce(json({ ...scan, layout: { ...scan.layout, dockerReady: false, dockerStatus: "missing" } }));
  temporaryAccess = true;
  await render(false);
  await click("Continue to server scan");
  expect(container.textContent).toContain("Docker is missing");
  expect(container.querySelector('a[href="/projects?start=deploy"]')).toBeNull();
  expect(container.querySelector('a[href="/services?tab=bootstrap"]')).not.toBeNull();
  await click("Retry scan");
  expect(container.querySelector('a[href="/projects?start=deploy"]')).not.toBeNull();
});
