import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { jsonObject, runtimeIdentity } from "@/lib/agent-runtime-capabilities";
import { handleApiError, HttpError } from "@/lib/errors";
import { canConfigureImageDelivery, deliveryBuilder, deliveryOptions, ensureDeliveryGrant, githubBranchHead, publicBuildPolicy, readDelivery } from "@/lib/github-delivery";
import { prepareWorkflowDispatch } from "@/lib/github-workflow-dispatch";
import { parseResourceIds } from "@/lib/oauth";
import { prisma } from "@/lib/prisma";
import { getActiveVps } from "@/lib/vps";

type Context = { params: Promise<{ slug: string }> };
const building = ["pending", "running", "verifying", "uncertain"];
const deliveryTypes = ["deployment.build_publish", "deployment.release", "deployment.source.deploy", "deployment.redeploy"];
const dispatchCooldownMs = 60_000;

async function context(req: NextRequest, ctx: Context) {
  const session = requireAuth(req);
  const { slug } = await ctx.params;
  const [host, user, deployment] = await Promise.all([
    getActiveVps(),
    prisma.user.findUnique({ where: { id: session.id }, select: { role: true, forcePasswordChange: true } }),
    prisma.enrolledDeployment.findUnique({ where: { slug }, include: { legacyProject: { include: { deployments: { take: 1, orderBy: { createdAt: "desc" }, select: { branch: true } } } }, githubRepositories: { select: { githubRepositoryId: true } } } }),
  ]);
  if (!user || user.forcePasswordChange) throw new HttpError("Sign in with an active account.", 403);
  const policy = readDelivery(deployment?.metadataJson);
  if (!host || !deployment || deployment.vpsConfigId !== host.id || deployment.kind !== "compose" || deployment.managementMode !== "managed"
    || !(policy || canConfigureImageDelivery(deployment))) {
    throw new HttpError("GitHub image delivery is not configured for this deployment on the active host.", 404);
  }
  return { deployment, policy, userId: session.id, canEdit: user.role === "admin" };
}

export async function GET(req: NextRequest, ctx: Context) {
  try {
    const { deployment, policy, canEdit } = await context(req, ctx);
    const latest = await prisma.agentOperation.findFirst({
      where: { deploymentId: deployment.id, type: { in: deliveryTypes } },
      orderBy: { createdAt: "desc" },
      select: { type: true, status: true },
    });
    return NextResponse.json({ policy: publicBuildPolicy(policy), suggestedBranch: deployment.legacyProject?.deployments[0]?.branch || "main", canEdit, latest });
  } catch (error) {
    return handleApiError(error);
  }
}

function readJson(req: NextRequest) {
  if (req.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
    throw new HttpError("Use a JSON image delivery request.", 415);
  }
  return req.json().catch(() => null);
}

export async function PATCH(req: NextRequest, ctx: Context) {
  try {
    const { deployment, policy, userId, canEdit } = await context(req, ctx);
    if (!canEdit) throw new HttpError("Only an administrator can change image delivery.", 403);
    const body = await readJson(req);
    if (typeof body?.branch !== "string" || !body.branch.trim() || typeof body.autoDeploy !== "boolean" || typeof body.workflowName !== "string") {
      throw new HttpError("Provide a branch, workflow name and auto-deploy setting.", 400);
    }
    let next: NonNullable<ReturnType<typeof deliveryOptions>>;
    try {
      next = deliveryOptions(body, body.branch)!;
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError("Enter a valid GitHub branch name.", 400);
    }
    await githubBranchHead(deployment.id, next.branch);
    await prisma.$transaction(async (tx) => {
      const active = await tx.agentOperation.findFirst({
        where: { deploymentId: deployment.id, type: { in: deliveryTypes }, status: { in: building } },
        select: { id: true },
      });
      if (active) throw new HttpError("Finish or reconcile the current build or release before changing its settings.", 409);
      const metadata = jsonObject(deployment.metadataJson);
      const grantId = policy?.grantId || (await ensureDeliveryGrant(tx, userId, deployment.id, deployment.name)).id;
      const changed = await tx.enrolledDeployment.updateMany({
        where: { id: deployment.id, metadataJson: deployment.metadataJson },
        data: { metadataJson: JSON.stringify({ ...metadata, githubDelivery: { ...next, grantId } }) },
      });
      if (!changed.count) throw new HttpError("Delivery settings changed. Reload and try again.", 409);
    });
    return NextResponse.json({ policy: publicBuildPolicy(next) });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest, ctx: Context) {
  try {
    const { deployment, policy, canEdit } = await context(req, ctx);
    if (!canEdit) throw new HttpError("Only an administrator can run image delivery.", 403);
    if (!policy) throw new HttpError("Save the build settings before starting a build.", 409);
    const body = await readJson(req);
    if (body?.action !== "build" && body?.action !== "release") throw new HttpError("Choose an image delivery action.", 400);
    if (body.executor !== policy.executor || body.branch !== policy.branch || body.workflowName !== policy.workflowName
      || body.autoDeploy !== policy.autoDeploy) {
      throw new HttpError("The saved image delivery settings changed. Reload before starting.", 409);
    }
    if (body.action === "release" && (policy.executor !== "actions" || policy.autoDeploy)) {
      throw new HttpError("Manual release is available for GitHub Actions with automatic deployment off.", 400);
    }

    const dispatch = body.action === "build" && policy.executor === "actions"
      ? await prepareWorkflowDispatch(deployment.id, policy.branch, policy.workflowName)
      : null;
    const sha = await githubBranchHead(deployment.id, policy.branch);
    const result = await prisma.$transaction(async (tx) => {
      const grant = policy.grantId ? await tx.oAuthGrant.findUnique({ where: { id: policy.grantId } }) : null;
      if (!grant || grant.revokedAt || !parseResourceIds(grant.resources).includes(deployment.id)
        || !grant.scope.split(/\s+/).includes("deployment:redeploy")) {
        throw new HttpError("This deployment needs an active, deployment-scoped delivery grant.", 403);
      }
      const active = await tx.agentOperation.findFirst({
        where: { deploymentId: deployment.id, type: { in: deliveryTypes }, status: { in: building } },
        select: { id: true },
      });
      if (active) throw new HttpError("A delivery run already needs attention or is in progress.", 409);
      const metadata = jsonObject(deployment.metadataJson);
      if (dispatch && typeof metadata.lastManualWorkflowDispatchAt === "number"
        && Date.now() - metadata.lastManualWorkflowDispatchAt < dispatchCooldownMs) {
        throw new HttpError("A workflow was recently requested. Check GitHub Actions before trying again.", 409);
      }
      const changed = await tx.enrolledDeployment.updateMany({
        where: { id: deployment.id, metadataJson: deployment.metadataJson },
        data: { metadataJson: JSON.stringify(dispatch
          ? { ...metadata, lastManualWorkflowDispatchAt: Date.now() }
          : { ...metadata, githubDelivery: { ...policy, requestedSha: sha } }) },
      });
      if (!changed.count) throw new HttpError("Delivery settings changed. Reload before starting.", 409);
      if (dispatch) return null;
      return tx.agentOperation.create({
        data: {
          grantId: grant.id, deploymentId: deployment.id, type: "deployment.build_publish",
          idempotencyKey: `manual-delivery:${randomUUID()}`,
          inputJson: JSON.stringify({
            branch: policy.branch, commitSha: sha, builder: deliveryBuilder(policy),
            verifyPublished: policy.executor === "actions", actionsWorkflowName: policy.workflowName,
            releaseAfterBuild: true, runtimeIdentity: runtimeIdentity(deployment),
            reason: "Manual image delivery from deployment settings",
          }),
        },
        select: { id: true },
      });
    });
    if (dispatch) return NextResponse.json({ ...await dispatch(), autoDeploy: policy.autoDeploy }, { status: 202 });
    return NextResponse.json({ operationId: result!.id, commitSha: sha }, { status: 202 });
  } catch (error) {
    return handleApiError(error);
  }
}
