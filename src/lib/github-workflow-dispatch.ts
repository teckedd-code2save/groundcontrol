import { HttpError } from "./errors";
import { sourceAccessForDeployment } from "./github-source-deploy";

type Workflow = { id: number; name: string; state: string };

export async function prepareWorkflowDispatch(deploymentId: number, branch: string, workflowName: string) {
  const access = await sourceAccessForDeployment(deploymentId);
  if (access.permissions.actions !== "write") {
    throw new HttpError("Grant Actions: Read and write to this GitHub App installation before running workflows from GroundControl.", 403);
  }
  const repo = access.repository.fullName;
  const base = `https://api.github.com/repos/${repo}/actions/workflows`;
  const headers = {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${access.token}`,
    "User-Agent": "GroundControl",
    "X-GitHub-Api-Version": "2026-03-10",
  };
  const candidates: Workflow[] = [];
  for (let page = 1; ; page++) {
    const response = await fetch(`${base}?per_page=100&page=${page}`, {
      headers, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new HttpError("GroundControl could not read workflows in the linked repository.", 409);
    const { workflows } = await response.json() as { workflows: Workflow[] };
    if (!Array.isArray(workflows)) throw new HttpError("GitHub returned no workflow list.", 502);
    candidates.push(...workflows.filter((item) => item.name === workflowName));
    if (candidates.length > 1) throw new HttpError("More than one workflow has this name. Give the release workflow a unique name.", 409);
    if (workflows.length < 100 || !response.headers.get("link")?.includes('rel="next"')) break;
    if (page === 10) throw new HttpError("Too many workflows to safely resolve this name.", 409);
  }
  const workflow = candidates[0];
  if (!workflow || workflow.state !== "active" || !Number.isSafeInteger(workflow.id) || workflow.id <= 0) {
    throw new HttpError("The saved Actions workflow is missing or disabled in the linked repository.", 409);
  }

  return async () => {
    let response: Response;
    try {
      response = await fetch(`${base}/${workflow.id}/dispatches`, {
        method: "POST", headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ ref: branch }),
        redirect: "error", signal: AbortSignal.timeout(10000),
      });
    } catch {
      throw new HttpError("GitHub did not confirm whether the workflow started. Check Actions before retrying.", 502);
    }
    if (response.status >= 500) {
      throw new HttpError("GitHub did not confirm whether the workflow started. Check Actions before retrying.", 502);
    }
    if (!response.ok) {
      throw new HttpError("GitHub rejected the workflow request. Check workflow_dispatch, required inputs, and the GitHub App permissions.", 409);
    }
    const body = await response.json().catch(() => ({}));
    const runId = Number(body.workflow_run_id);
    return {
      runUrl: Number.isSafeInteger(runId) && runId > 0
        ? `https://github.com/${repo}/actions/runs/${runId}`
        : `https://github.com/${repo}/actions`,
    };
  };
}
