import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "./route";

const { requireAuth, discoverGithubInstallations, syncGithubInstallation } = vi.hoisted(() => ({
  requireAuth: vi.fn(),
  discoverGithubInstallations: vi.fn(),
  syncGithubInstallation: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireAuth }));
vi.mock("@/lib/github-app-service", () => ({ discoverGithubInstallations, syncGithubInstallation }));

function request(body?: object) {
  return new NextRequest("https://dashboard.example.com/api/github/app/sync", {
    method: "POST",
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

describe("Refresh GitHub repository access", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    requireAuth.mockReturnValue({ role: "admin" });
    syncGithubInstallation.mockResolvedValue({ repositoryCount: 2 });
  });

  it("discovers an installation even if no webhook has registered it", async () => {
    discoverGithubInstallations.mockResolvedValue(["42"]);
    const response = await POST(request());
    expect(await response.json()).toEqual({ ok: true, results: [{ installationId: "42", repositoryCount: 2 }] });
    expect(discoverGithubInstallations).toHaveBeenCalledOnce();
    expect(syncGithubInstallation).toHaveBeenCalledWith("42");
  });

  it("does not mistake API errors for an app without installations", async () => {
    const { HttpError } = await import("@/lib/errors");
    discoverGithubInstallations.mockRejectedValue(new HttpError("GitHub API request failed (503).", 502));
    expect((await POST(request())).status).toBe(502);
    expect(syncGithubInstallation).not.toHaveBeenCalled();
  });

  it("requires admin rights before checking GitHub", async () => {
    requireAuth.mockReturnValue({ role: "viewer" });
    expect((await POST(request())).status).toBe(403);
    expect(discoverGithubInstallations).not.toHaveBeenCalled();
  });
});
