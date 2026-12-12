import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { encrypt } from "@/lib/crypto";
import { exchangeGithubManifestCode, verifyGithubManifestState } from "@/lib/github-app";
import { prisma } from "@/lib/prisma";

function setupRedirect(req: NextRequest, params: Record<string, string>, publicUrl?: string, fromProjectImport = false) {
  const url = new URL(fromProjectImport ? "/projects" : "/settings", publicUrl || process.env.GC_PUBLIC_URL || req.nextUrl.origin);
  if (fromProjectImport) url.searchParams.set("start", "github");
  else url.searchParams.set("tab", "connectors");
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return NextResponse.redirect(url);
}

export async function GET(req: NextRequest) {
  let returnOrigin: string | undefined;
  let fromProjectImport = false;
  try {
    const user = requireAuth(req);
    if (user.role !== "admin") return setupRedirect(req, { github_error: "Admin access is required." });
    const code = req.nextUrl.searchParams.get("code") || "";
    const stateToken = req.nextUrl.searchParams.get("state") || "";
    if (!code || !stateToken) return setupRedirect(req, { github_error: "GitHub did not return a complete setup response." });

    const state = verifyGithubManifestState(stateToken);
    if (state.userId !== user.id) return setupRedirect(req, { github_error: "This GitHub setup belongs to another session." });
    returnOrigin = state.publicUrl;
    fromProjectImport = state.returnTo === "project-import";
    const credentials = await exchangeGithubManifestCode(code);
    if (
      !credentials.id ||
      !credentials.slug ||
      !credentials.name ||
      !credentials.client_id ||
      !credentials.client_secret ||
      !credentials.pem ||
      !credentials.webhook_secret
    ) {
      throw new Error("GitHub returned an incomplete App credential bundle");
    }

    await prisma.$transaction(async (tx) => {
      await tx.githubWebhookDelivery.deleteMany({});
      await tx.githubAppConnection.deleteMany({});
      await tx.githubAppConnection.create({
        data: {
          appId: String(credentials.id),
          slug: credentials.slug,
          name: credentials.name,
          ownerLogin: credentials.owner?.login || "",
          clientId: credentials.client_id,
          clientSecretEncrypted: encrypt(credentials.client_secret),
          privateKeyEncrypted: encrypt(credentials.pem),
          webhookSecretEncrypted: encrypt(credentials.webhook_secret),
          publicUrl: state.publicUrl,
          permissionsJson: JSON.stringify(credentials.permissions || {}),
          eventsJson: JSON.stringify(credentials.events || []),
        },
      });
    });
    return setupRedirect(req, { github: "app-created" }, returnOrigin, fromProjectImport);
  } catch (error) {
    console.error("[github-app-callback]", error);
    return setupRedirect(req, { github_error: "GitHub App creation could not be completed." }, returnOrigin, fromProjectImport);
  }
}
