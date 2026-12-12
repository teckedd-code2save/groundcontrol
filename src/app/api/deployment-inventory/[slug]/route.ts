import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { handleApiError, HttpError } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { canConfigureImageDelivery } from "@/lib/github-delivery";
import { getActiveVps, getDockerContainerLabels, getDockerContainers } from "@/lib/vps";
import { scanProjects } from "@/lib/vps";
import { isDesktopMode } from "@/lib/runtime";
import { scanProjectsTree } from "@/lib/project-scan";
import { templateRuntimeRecovery } from "@/lib/template-runtime-recovery";
import {
  readDeploymentOverrides,
  resolveDeploymentEvidence,
  resolveDeploymentExecutionIdentity,
} from "@/lib/deployment-evidence";

export async function GET(req: NextRequest, ctx: { params: Promise<{ slug: string }> }) {
  try {
    requireAuth(req);
    const { slug } = await ctx.params;
    const vps = await getActiveVps();
    const [deployment, containers, labels, projects, tree, hostProjects] = await Promise.all([
      prisma.enrolledDeployment.findUnique({
        where: { slug },
        include: {
          projectGroup: true,
          githubRepositories: {
            include: {
              repository: {
                select: {
                  id: true,
                  fullName: true,
                  htmlUrl: true,
                  defaultBranch: true,
                  isPrivate: true,
                  installationId: true,
                },
              },
            },
          },
          legacyProject: {
            include: {
              deployments: {
                orderBy: { createdAt: "desc" },
                take: 20,
                include: { target: true },
              },
              envProfiles: {
                orderBy: { updatedAt: "desc" },
                take: 1,
              },
            },
          },
        },
      }),
      getDockerContainers(vps),
      getDockerContainerLabels(vps),
      prisma.projectGroup.findMany({ orderBy: { name: "asc" } }),
      isDesktopMode() && vps?.isLocal ? Promise.resolve({ projects: [] }) : scanProjectsTree(vps),
      isDesktopMode() && vps?.isLocal ? Promise.resolve({ caddySites: [] }) : scanProjects(vps),
    ]);

    if (!deployment || deployment.vpsConfigId !== (vps?.id ?? null)) {
      return NextResponse.json({ error: "Deployment not found" }, { status: 404 });
    }

    if (deployment.kind === "source") return NextResponse.json({ projectUrl: deployment.projectGroup ? `/projects/${deployment.projectGroup.slug}` : "/projects" });
    const releases = deployment.legacyProject?.deployments || [];
    const latestRelease = releases[0] || null;
    const evidence = resolveDeploymentEvidence({
      ...deployment,
      savedDomain: deployment.legacyProject?.domain,
      savedRepoUrl: deployment.legacyProject?.repoUrl,
      savedReleaseOutput: latestRelease?.output,
      savedProjectEnv: deployment.legacyProject?.envVars,
      legacyProjectPath: deployment.legacyProject?.path,
      legacyProjectSlug: deployment.legacyProject?.slug,
    }, containers, labels, tree.projects, hostProjects.caddySites);
    const runtimeNames = new Set(evidence.runtime.containers.map((container) => container.name));
    const execution = resolveDeploymentExecutionIdentity({
      ...deployment,
      legacyProjectPath: deployment.legacyProject?.path,
      legacyProjectSlug: deployment.legacyProject?.slug,
    }, labels, [...runtimeNames]);
    const runtimeEvents = await prisma.deploymentLog.findMany({
      where: {
        projectSlug: { in: Array.from(new Set([
          deployment.slug,
          deployment.legacyProject?.slug,
          evidence.runtime.composeProject,
        ].filter((value): value is string => Boolean(value)))) },
      },
      orderBy: { createdAt: "desc" },
      take: 20,
    });
    let sourceProject = null;
    try { sourceProject = JSON.parse(deployment.metadataJson).sourceProject || null; } catch {}
    return NextResponse.json({
      deployment: {
        ...deployment,
        sourceProject,
        hasGithubDelivery: canConfigureImageDelivery(deployment),
        sourcePath: deployment.kind === "source" ? deployment.sourcePath : execution.sourcePath,
        composePath: execution.composePath,
        composeProject: execution.composeProject,
        executionSource: execution.source,
        project: deployment.projectGroup,
        projectId: deployment.projectGroupId,
        legacyProjectSlug: deployment.legacyProject?.slug || null,
        repoUrl: evidence.repoUrl,
        repositoryIdentity: deployment.githubRepositories[0]
          ? {
              ...deployment.githubRepositories[0].repository,
              source: deployment.githubRepositories[0].source,
            }
          : null,
        sourceRepair: evidence.sourceRepair,
        deployedCommit: evidence.sourceRepair?.deployedCommit || latestRelease?.commitSha || evidence.sourceCommit || null,
        domain: deployment.legacyProject?.domain || null,
        publicUrl: evidence.publicUrl || latestRelease?.publicUrl || latestRelease?.previewUrl || null,
        runtime: evidence.runtime,
        runtimeRecovery: templateRuntimeRecovery(deployment, labels),
        route: evidence.route,
        identitySource: evidence.identitySource,
        runtimeEvents,
        releases,
        envProfile: deployment.legacyProject?.envProfiles[0] || null,
        observedStatus: deployment.kind === "source" && evidence.runtime.status !== "present" ? "source-only" : evidence.runtime.status === "present" || evidence.route || deployment.kind === "static" && Boolean(deployment.legacyProject)
          ? "present" : "missing",
      },
      projects,
    });
  } catch (error) {
    return handleApiError(error);
  }
}

function parsePublicUrl(value: unknown): { url: string | null; domain: string | null; error?: string } {
  const text = String(value || "").trim();
  if (!text) return { url: null, domain: null };
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
    if (!url.hostname || !["http:", "https:"].includes(url.protocol)) throw new Error();
    return { url: url.toString().replace(/\/$/, ""), domain: url.hostname };
  } catch {
    return { url: null, domain: null, error: "Enter a valid public HTTP or HTTPS URL." };
  }
}

function parseGithubUrl(value: unknown): { url: string | null; error?: string } {
  const text = String(value || "").trim().replace(/\.git$/, "");
  if (!text) return { url: null };
  const ssh = text.match(/^git@github\.com:([^/]+\/[^/]+)$/i);
  const normalized = ssh ? `https://github.com/${ssh[1]}` : text;
  try {
    const url = new URL(normalized);
    if (url.protocol !== "https:" || url.hostname.toLowerCase() !== "github.com" || url.pathname.split("/").filter(Boolean).length < 2) throw new Error();
    return { url: `${url.origin}/${url.pathname.split("/").filter(Boolean).slice(0, 2).join("/")}` };
  } catch {
    return { url: null, error: "Enter a valid GitHub repository URL." };
  }
}

function cleanOptionalText(value: unknown, max = 500) {
  return String(value || "").trim().slice(0, max);
}

function parseSourceRepair(value: unknown) {
  if (!value || typeof value !== "object") return null;
  const input = value as Record<string, unknown>;
  const deployedCommit = cleanOptionalText(input.deployedCommit, 80);
  if (deployedCommit && !/^[a-f0-9]{40,64}$/i.test(deployedCommit)) {
    return { error: "Enter an exact deployed commit SHA, or leave it blank." };
  }
  const sourceRoot = cleanOptionalText(input.sourceRoot, 240);
  if (sourceRoot && (sourceRoot.startsWith("/") || sourceRoot.includes(".."))) {
    return { error: "Source path must be repository-relative." };
  }
  return {
    value: {
      defaultBranch: cleanOptionalText(input.defaultBranch, 120) || "main",
      deployedCommit,
      sourceRoot,
      daytonaEnabled: input.daytonaEnabled === true,
      daytonaConnectorId: cleanOptionalText(input.daytonaConnectorId, 80) || "daytona",
      validationCommand: cleanOptionalText(input.validationCommand, 500),
      regressionCommand: cleanOptionalText(input.regressionCommand, 500),
      autoDeployEnabled: input.autoDeployEnabled === true,
    },
  };
}

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ slug: string }> }) {
  try {
    const user = requireAuth(req);
    const { slug } = await ctx.params;
    const body = await req.json();
    if (body.reconcileRuntime === true) {
      if (user.role !== "admin") return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
      const vps = await getActiveVps();
      const deployment = await prisma.enrolledDeployment.findUnique({ where: { slug } });
      if (!deployment || deployment.vpsConfigId !== vps?.id) return NextResponse.json({ error: "Deployment not found on this host." }, { status: 404 });
      const recovery = templateRuntimeRecovery(deployment, await getDockerContainerLabels(vps, { requireSuccess: true }));
      if (!recovery) return NextResponse.json({ error: "Runtime identity changed or is ambiguous. Refresh before retrying." }, { status: 409 });
      await prisma.$transaction(async tx => {
        const active = await tx.agentOperation.count({ where: { deploymentId: deployment.id, status: { in: ["pending", "running", "verifying", "uncertain"] } } });
        const uiActive = await tx.deploymentLog.count({ where: { projectSlug: deployment.slug, status: "running" } });
        if (active || uiActive) throw new HttpError("Reconcile active or uncertain operations before linking runtime.", 409);
        const updated = await tx.enrolledDeployment.updateMany({
          where: { id: deployment.id, updatedAt: deployment.updatedAt, metadataJson: deployment.metadataJson },
          data: { metadataJson: JSON.stringify({ ...JSON.parse(deployment.metadataJson), composeProject: recovery.composeProject, runtimeReconciledAt: new Date().toISOString() }) },
        });
        if (updated.count !== 1) throw new HttpError("Deployment changed. Refresh before linking runtime.", 409);
      });
      return NextResponse.json({ success: true, composeProject: recovery.composeProject });
    }
    const hasPublicUrl = Object.prototype.hasOwnProperty.call(body, "publicUrl");
    const hasRepoUrl = Object.prototype.hasOwnProperty.call(body, "repoUrl");
    const hasSourceRepair = Object.prototype.hasOwnProperty.call(body, "sourceRepair");
    if (!hasPublicUrl && !hasRepoUrl && !hasSourceRepair) {
      return NextResponse.json({ error: "Provide the deployment identity field to update." }, { status: 400 });
    }
    const publicIdentity = hasPublicUrl ? parsePublicUrl(body.publicUrl) : null;
    const repository = hasRepoUrl ? parseGithubUrl(body.repoUrl) : null;
    const sourceRepair = hasSourceRepair ? parseSourceRepair(body.sourceRepair) : null;
    if (publicIdentity?.error || repository?.error || sourceRepair?.error) {
      return NextResponse.json({ error: publicIdentity?.error || repository?.error || sourceRepair?.error }, { status: 400 });
    }
    const deployment = await prisma.enrolledDeployment.findUnique({ where: { slug }, include: { legacyProject: true } });
    if (!deployment) return NextResponse.json({ error: "Deployment not found" }, { status: 404 });
    let metadata: Record<string, unknown> = {};
    try { metadata = JSON.parse(deployment.metadataJson || "{}"); } catch {}
    const previousOverrides = readDeploymentOverrides(deployment.metadataJson);
    if (hasPublicUrl) metadata.manualPublicUrl = publicIdentity?.url || null;
    if (hasRepoUrl) metadata.manualRepoUrl = repository?.url || null;
    if (hasSourceRepair) metadata.sourceRepair = sourceRepair?.value || null;
    metadata.identityUpdatedAt = new Date().toISOString();

    const currentPublicUrl = hasPublicUrl
      ? publicIdentity?.url || null
      : previousOverrides.publicUrl || (deployment.legacyProject?.domain ? `https://${deployment.legacyProject.domain}` : null);
    const currentDomain = hasPublicUrl ? publicIdentity?.domain || null : deployment.legacyProject?.domain || null;
    const currentRepoUrl = hasRepoUrl
      ? repository?.url || null
      : previousOverrides.repoUrl || deployment.legacyProject?.repoUrl || null;

    let legacyProjectId = deployment.legacyProjectId;
    if (deployment.legacyProject) {
      await prisma.project.update({
        where: { id: deployment.legacyProject.id },
        data: {
          ...(hasPublicUrl ? { domain: currentDomain } : {}),
          ...(hasRepoUrl ? { repoUrl: currentRepoUrl } : {}),
        },
      });
    } else {
      const project = await prisma.project.create({
        data: {
          slug: deployment.slug,
          name: deployment.name,
          path: deployment.sourcePath || "",
          domain: currentDomain,
          repoUrl: currentRepoUrl,
          category: deployment.kind === "compose" ? "docker" : deployment.kind,
          status: deployment.status,
        },
      });
      legacyProjectId = project.id;
    }
    await prisma.enrolledDeployment.update({
      where: { id: deployment.id },
      data: { metadataJson: JSON.stringify(metadata), legacyProjectId },
    });
    return NextResponse.json({ success: true, publicUrl: currentPublicUrl, repoUrl: currentRepoUrl, sourceRepair: metadata.sourceRepair || null });
  } catch (error) {
    return handleApiError(error);
  }
}
