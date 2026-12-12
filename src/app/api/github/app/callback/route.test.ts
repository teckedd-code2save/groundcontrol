import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  auth: vi.fn(), exchange: vi.fn(), tx: vi.fn(), create: vi.fn(), state: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ requireAuth: mock.auth }));
vi.mock("@/lib/crypto", () => ({ encrypt: () => "encrypted" }));
vi.mock("@/lib/github-app", () => ({ exchangeGithubManifestCode: mock.exchange, verifyGithubManifestState: mock.state }));
vi.mock("@/lib/prisma", () => ({ prisma: { $transaction: mock.tx } }));
import { GET } from "./route";

beforeEach(() => {
  vi.resetAllMocks();
  mock.auth.mockReturnValue({ id: 9, role: "admin" });
  mock.exchange.mockResolvedValue({ id: 1, slug: "demo", name: "Demo", client_id: "id", client_secret: "secret", pem: "fixture", webhook_secret: "fixture" });
  mock.tx.mockImplementation(fn => fn({
    githubWebhookDelivery: { deleteMany: vi.fn() },
    githubAppConnection: { deleteMany: vi.fn(), create: mock.create },
  }));
});
const req = () => new NextRequest("https://gc.example.test/api/github/app/callback?code=test&state=fixture&returnTo=https://other.example.test");

it("returns to the picker only for an authenticated setup started there", async () => {
  mock.state.mockReturnValue({ userId: 9, publicUrl: "https://gc.example.test", returnTo: "project-import" });
  const response = await GET(req());
  expect(response.headers.get("location")).toBe("https://gc.example.test/projects?start=github&github=app-created");
  expect(mock.create).toHaveBeenCalledOnce();
});

it("keeps Settings as the default and ignores a return URL in the callback query", async () => {
  mock.state.mockReturnValue({ userId: 9, publicUrl: "https://gc.example.test" });
  const response = await GET(req());
  expect(response.headers.get("location")).toBe("https://gc.example.test/settings?tab=connectors&github=app-created");
});

it("does not exchange credentials for a different user session", async () => {
  mock.state.mockReturnValue({ userId: 3, publicUrl: "https://gc.example.test", returnTo: "project-import" });
  const response = await GET(req());
  expect(new URL(response.headers.get("location")!).pathname).toBe("/settings");
  expect(mock.exchange).not.toHaveBeenCalled();
});
