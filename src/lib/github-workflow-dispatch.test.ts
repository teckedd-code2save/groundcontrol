// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const access = vi.hoisted(() => vi.fn());
vi.mock("./github-source-deploy", () => ({ sourceAccessForDeployment: access }));
import { prepareWorkflowDispatch } from "./github-workflow-dispatch";

const fetchMock = vi.fn();
const workflow = { id: 42, name: "Compose release", state: "active" };
const list = (workflows: unknown[]) => new Response(JSON.stringify({ workflows }));
beforeEach(() => {
  fetchMock.mockReset();
  access.mockResolvedValue({ token: "test-only", permissions: { actions: "write" }, repository: { fullName: "demo/hello" } });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

it("dispatches the unique saved workflow on the saved branch and links to the exact run", async () => {
  fetchMock.mockResolvedValueOnce(list([workflow])).mockResolvedValueOnce(
    new Response(JSON.stringify({ workflow_run_id: 123, html_url: "https://do-not-trust.example" })),
  );
  const dispatch = await prepareWorkflowDispatch(8, "staging", "Compose release");
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await expect(dispatch()).resolves.toEqual({ runUrl: "https://github.com/demo/hello/actions/runs/123" });
  expect(fetchMock).toHaveBeenLastCalledWith(
    "https://api.github.com/repos/demo/hello/actions/workflows/42/dispatches",
    expect.objectContaining({ method: "POST", body: JSON.stringify({ ref: "staging" }), redirect: "error" }),
  );
});

it("never dispatches with only read permission or ambiguous workflow names", async () => {
  access.mockResolvedValueOnce({ permissions: { actions: "read" } });
  await expect(prepareWorkflowDispatch(8, "main", "Compose release")).rejects.toThrow("Read and write");
  expect(fetchMock).not.toHaveBeenCalled();
  fetchMock.mockResolvedValueOnce(list([workflow, { ...workflow, id: 43 }]));
  await expect(prepareWorkflowDispatch(8, "main", "Compose release")).rejects.toThrow("unique name");
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it("reports an uncertain dispatch without repeating the request", async () => {
  fetchMock.mockResolvedValueOnce(list([workflow])).mockRejectedValueOnce(new Error("timeout"));
  const dispatch = await prepareWorkflowDispatch(8, "main", "Compose release");
  await expect(dispatch()).rejects.toThrow("Check Actions before retrying");
  expect(fetchMock).toHaveBeenCalledTimes(2);
});
