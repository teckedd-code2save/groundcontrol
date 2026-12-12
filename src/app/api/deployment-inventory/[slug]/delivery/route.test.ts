// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const f = vi.hoisted(() => ({
  user: vi.fn(), deployment: vi.fn(), host: vi.fn(), active: vi.fn(), update: vi.fn(),
  grant: vi.fn(), client: vi.fn(), setupGrant: vi.fn(), create: vi.fn(), head: vi.fn(), prepare: vi.fn(), dispatch: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ requireAuth: () => ({ id: 1 }) }));
vi.mock("@/lib/vps", () => ({ getActiveVps: f.host }));
vi.mock("@/lib/github-delivery", async (actual) => ({ ...await actual<object>(), githubBranchHead: f.head }));
vi.mock("@/lib/github-workflow-dispatch", () => ({ prepareWorkflowDispatch: f.prepare }));
vi.mock("@/lib/prisma", () => {
  const db = {
    user: { findUnique: f.user },
    enrolledDeployment: { findUnique: f.deployment, updateMany: f.update },
    oAuthClient: { upsert: f.client },
    oAuthGrant: { findUnique: f.grant, upsert: f.setupGrant },
    agentOperation: { findFirst: f.active, create: f.create },
  };
  return { prisma: { ...db, $transaction: (run: (tx: typeof db) => unknown) => run(db) } };
});
import { GET, PATCH, POST } from "./route";

const sha = "a".repeat(40);
const base = { branch: "main", autoDeploy: false, workflowName: "", executor: "agent" };
const actions = { ...base, executor: "actions", workflowName: "Compose release" };
const ctx = { params: Promise.resolve({ slug: "hello" }) };
function req(method: string, body?: unknown) {
  return new NextRequest("http://localhost/api/deployment-inventory/hello/delivery", { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
}
function fixture(policy = base, extra = {}) {
  f.deployment.mockResolvedValue({
    id: 9, name: "Hello", vpsConfigId: 3, kind: "compose", managementMode: "managed", composePath: "/srv/hello/docker-compose.yml",
    metadataJson: JSON.stringify({ composeProject: "hello", githubDelivery: { ...policy, grantId: 7 }, ...extra }),
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  f.user.mockResolvedValue({ role: "admin" });
  f.host.mockResolvedValue({ id: 3 });
  fixture();
  f.active.mockResolvedValue(null);
  f.update.mockResolvedValue({ count: 1 });
  f.grant.mockResolvedValue({ id: 7, resources: "[9]", scope: "deployment:read deployment:redeploy" });
  f.create.mockResolvedValue({ id: "operation" });
  f.head.mockResolvedValue(sha);
  f.prepare.mockResolvedValue(f.dispatch);
  f.dispatch.mockResolvedValue({ runUrl: "https://github.com/demo/hello/actions/runs/1" });
});

it("edits the saved builder without building, preserving the grant and unrelated metadata", async () => {
  const response = await PATCH(req("PATCH", { ...actions, branch: "next" }), ctx);
  expect(response.status).toBe(200);
  expect(f.head).toHaveBeenCalledWith(9, "next");
  expect(JSON.parse(f.update.mock.calls[0][0].data.metadataJson)).toEqual({
    composeProject: "hello", githubDelivery: { ...actions, branch: "next", grantId: 7 },
  });
  expect(f.create).not.toHaveBeenCalled();
  expect(f.prepare).not.toHaveBeenCalled();
});

it("denies a viewer, the wrong host, and a policy edit during an in-flight build", async () => {
  f.user.mockResolvedValueOnce({ role: "viewer" });
  expect((await POST(req("POST", { ...base, action: "build" }), ctx)).status).toBe(403);
  f.host.mockResolvedValueOnce({ id: 4 });
  expect((await GET(req("GET"), ctx)).status).toBe(404);
  f.active.mockResolvedValueOnce({ id: "in-flight" });
  expect((await PATCH(req("PATCH", actions), ctx)).status).toBe(409);
  expect(f.update).not.toHaveBeenCalled();
});

it("queues an exact scoped commit for GroundControl build and release", async () => {
  const response = await POST(req("POST", { ...base, action: "build" }), ctx);
  expect(response.status).toBe(202);
  expect(f.prepare).not.toHaveBeenCalled();
  const [request] = f.create.mock.calls[0];
  expect(request.data).toMatchObject({ grantId: 7, deploymentId: 9, type: "deployment.build_publish" });
  expect(JSON.parse(request.data.inputJson)).toMatchObject({ branch: "main", commitSha: sha, verifyPublished: false, releaseAfterBuild: true });
});

it("starts only the saved Actions workflow without queueing a release", async () => {
  fixture(actions);
  expect((await POST(req("POST", { ...actions, workflowName: "other", action: "build" }), ctx)).status).toBe(409);
  expect(f.prepare).not.toHaveBeenCalled();
  const response = await POST(req("POST", { ...actions, action: "build" }), ctx);
  expect(response.status).toBe(202);
  expect(f.prepare).toHaveBeenCalledWith(9, "main", "Compose release");
  expect(f.dispatch).toHaveBeenCalledTimes(1);
  expect(f.create).not.toHaveBeenCalled();
});

it("requires a scoped grant and suppresses quick duplicate dispatches", async () => {
  fixture(actions);
  f.grant.mockResolvedValueOnce({ id: 7, resources: "[8]", scope: "deployment:redeploy" });
  expect((await POST(req("POST", { ...actions, action: "build" }), ctx)).status).toBe(403);
  fixture(actions, { lastManualWorkflowDispatchAt: Date.now() });
  expect((await POST(req("POST", { ...actions, action: "build" }), ctx)).status).toBe(409);
  expect(f.dispatch).not.toHaveBeenCalled();
});

it("queues verification, not a new build, for a manual release of Actions images", async () => {
  fixture(actions);
  expect((await POST(req("POST", { ...actions, action: "release" }), ctx)).status).toBe(202);
  expect(f.dispatch).not.toHaveBeenCalled();
  expect(JSON.parse(f.create.mock.calls[0][0].data.inputJson)).toMatchObject({
    verifyPublished: true, actionsWorkflowName: "Compose release", releaseAfterBuild: true, commitSha: sha,
  });
});

it("rejects a simple cross-origin form content type and invalid branch input", async () => {
  const form = new NextRequest("http://localhost/api/deployment-inventory/hello/delivery", {
    method: "POST", headers: { "content-type": "text/plain" }, body: JSON.stringify({ ...base, action: "build" }),
  });
  expect((await POST(form, ctx)).status).toBe(415);
  expect((await PATCH(req("PATCH", { ...actions, branch: "invalid branch" }), ctx)).status).toBe(400);
  expect(f.head).not.toHaveBeenCalled();
  expect(f.update).not.toHaveBeenCalled();
});

it("enables Actions on an existing linked on-box deployment without modifying runtime or starting work", async () => {
  f.deployment.mockResolvedValue({
    id: 9, name: "Hello", vpsConfigId: 3, kind: "compose", managementMode: "managed",
    composePath: "/srv/hello/docker-compose.yml", legacyProjectId: 5, githubRepositories: [{}],
    metadataJson: JSON.stringify({ source: "template", composeProject: "hello" }),
  });
  f.client.mockResolvedValue({ id: 42 });
  f.setupGrant.mockResolvedValue({ id: 55 });
  expect((await GET(req("GET"), ctx)).status).toBe(200);
  expect((await PATCH(req("PATCH", actions), ctx)).status).toBe(200);
  const change = f.update.mock.calls[0][0];
  expect(Object.keys(change.data)).toEqual(["metadataJson"]);
  expect(JSON.parse(change.data.metadataJson)).toEqual({
    source: "template", composeProject: "hello", githubDelivery: { ...actions, grantId: 55 },
  });
  expect(f.setupGrant.mock.calls[0][0].create).toMatchObject({ resources: "[9]" });
  expect(f.create).not.toHaveBeenCalled();
  expect(f.dispatch).not.toHaveBeenCalled();
});

it("queues Docker cloud explicitly without dispatching Actions", async () => {
  const docker = { ...base, executor: "docker-agentic" };
  fixture(docker);
  expect((await POST(req("POST", { ...docker, action: "build" }), ctx)).status).toBe(202);
  expect(JSON.parse(f.create.mock.calls[0][0].data.inputJson)).toMatchObject({
    builder: "docker-agentic", verifyPublished: false, commitSha: sha,
  });
  expect(f.dispatch).not.toHaveBeenCalled();
});
