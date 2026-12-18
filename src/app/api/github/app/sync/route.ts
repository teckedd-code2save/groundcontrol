import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { handleApiError, HttpError } from "@/lib/errors";
import { discoverGithubInstallations, syncGithubInstallation } from "@/lib/github-app-service";

export async function POST(req: NextRequest) {
  try {
    const user = requireAuth(req);
    if (user.role !== "admin") throw new HttpError("Admin access required", 403);
    const body = await req.json().catch(() => ({}));
    const ids = body?.installationId ? [String(body.installationId)] : await discoverGithubInstallations();
    if (ids.length === 0) throw new HttpError("GitHub reports no installations for the app connected to this GroundControl instance. Use Choose repositories on GitHub for this app, then refresh.", 400);
    const results = [];
    for (const installationId of ids) {
      results.push({ installationId, ...(await syncGithubInstallation(installationId)) });
    }
    return NextResponse.json({ ok: true, results });
  } catch (error) {
    return handleApiError(error);
  }
}
