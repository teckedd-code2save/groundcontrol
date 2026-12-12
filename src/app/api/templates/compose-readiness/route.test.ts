import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const f = vi.hoisted(() => ({ auth: vi.fn(), host: vi.fn(), exec: vi.fn(), desktop: vi.fn(), repo: vi.fn(), registry: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireAuth: f.auth }));
vi.mock("@/lib/vps", () => ({ getActiveVps: f.host }));
vi.mock("@/lib/host-exec", () => ({ execOnTargetStrict: f.exec }));
vi.mock("@/lib/runtime", () => ({ isDesktopMode: f.desktop }));
vi.mock("@/lib/github-project-import", () => ({ githubProjectAccess: f.repo }));
vi.mock("@/lib/github-registry", () => ({ githubRegistryPublicState: f.registry }));

import { POST } from "./route";

const host = { id: 7, isLocal: false };
const request = (body: unknown) => new NextRequest("https://gc.test/api/templates/compose-readiness", {
  method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" },
});
const probe = (present: string[]) => ({ code: 0, stdout: ["gc-compose-readiness", ...present, "gc-compose-end"].join("\n"), stderr: "" });

beforeEach(() => {
  vi.resetAllMocks();
  f.auth.mockReturnValue({ id: 1, role: "admin" });
  f.host.mockResolvedValue(host);
  f.exec.mockResolvedValue(probe(["docker", "compose", "git", "caddy"]));
});

describe("repository Compose readiness", () => {
  it("never touches server state for unsigned or stale-host requests", async () => {
    f.auth.mockImplementationOnce(() => { throw new Error("Unauthorized"); });
    expect((await POST(request({ source: "local" }))).status).toBe(401);
    expect((await POST(request({ hostId: 8, source: "local" }))).status).toBe(409);
    expect(f.exec).not.toHaveBeenCalled();
  });

  it("does not fall back to the desktop container as a Linux deployment host", async () => {
    f.desktop.mockReturnValue(true);
    f.host.mockResolvedValue({ ...host, isLocal: true });
    expect((await POST(request({ hostId: 7, source: "local" }))).status).toBe(409);
    expect(f.exec).not.toHaveBeenCalled();
  });

  it("does not ask for Git or GitHub access when deploying from a server folder", async () => {
    f.exec.mockResolvedValue(probe(["docker", "compose", "caddy"]));
    const response = await POST(request({ hostId: 7, source: "local" }));
    expect(await response.json()).toEqual({ checks: ["docker", "compose", "caddy"].map(id => expect.objectContaining({ id, ok: true })) });
    expect(f.exec.mock.calls[0][1]).toEqual(host);
    expect(f.repo).not.toHaveBeenCalled();
    expect(f.registry).not.toHaveBeenCalled();
  });

  it("identifies missing tools and connector access independently without leaking credentials", async () => {
    f.exec.mockResolvedValue(probe(["docker", "compose"]));
    f.repo.mockResolvedValue({ token: "fixture-secret" });
    f.registry.mockResolvedValue({ configured: false });
    const response = await POST(request({ hostId: 7, source: "github", deliveryRepository: "https://github.com/acme/demo" }));
    const data = await response.json();
    expect(data.checks.filter((check: { ok: boolean }) => !check.ok)).toEqual(
      ["git", "caddy", "repository", "registry"].map(id => expect.objectContaining({ id, ok: false }))
    );
    expect(JSON.stringify(data)).not.toContain("fixture-secret");
    expect(f.exec.mock.calls[0][0]).not.toContain("github.com");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("checks curl rather than Caddy for a private server build", async () => {
    f.exec.mockResolvedValue(probe(["docker", "compose", "git", "curl"]));
    const response = await POST(request({ hostId: 7, source: "github", networkAccess: "private" }));
    expect(await response.json()).toEqual({ checks: ["docker", "compose", "git", "curl"].map(id => expect.objectContaining({ id, ok: true })) });
    expect(f.repo).not.toHaveBeenCalled();
    expect(f.registry).not.toHaveBeenCalled();
  });

  it("does not confuse an unreachable server with missing packages", async () => {
    f.exec.mockResolvedValue({ code: 0, stdout: "docker", stderr: "sensitive diagnostics" });
    const response = await POST(request({ hostId: 7, source: "github" }));
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("sensitive diagnostics");
  });
});
