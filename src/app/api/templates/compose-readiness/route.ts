import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { handleApiError, HttpError } from "@/lib/errors";
import { githubProjectAccess } from "@/lib/github-project-import";
import { githubRegistryPublicState } from "@/lib/github-registry";
import { execOnTargetStrict } from "@/lib/host-exec";
import { isDesktopMode } from "@/lib/runtime";
import { getActiveVps } from "@/lib/vps";

const check = {
  docker: ["Docker access", "Start Docker and check that the server connection can access it."],
  compose: ["Docker Compose", "Install the Docker Compose plugin (the docker compose command)."],
  git: ["Git", "Install Git on the selected server so it can fetch this repository."],
  curl: ["curl", "Install curl on the selected server so GroundControl can check the private app."],
  caddy: ["Caddy", "Install Caddy and check that the selected connection can read /etc/caddy/Caddyfile."],
} as const;

// A fixed read-only probe. Request fields never become shell arguments or host names.
const hostProbe = [
  "printf 'gc-compose-readiness\\n'",
  "docker info >/dev/null 2>&1 && printf 'docker\\n'",
  "docker compose version >/dev/null 2>&1 && printf 'compose\\n'",
  "command -v curl >/dev/null 2>&1 && printf 'curl\\n'",
  "command -v git >/dev/null 2>&1 && printf 'git\\n'",
  "command -v caddy >/dev/null 2>&1 && test -r /etc/caddy/Caddyfile && printf 'caddy\\n'",
  "printf 'gc-compose-end\\n'",
].join("; ");

export async function POST(req: NextRequest) {
  try {
    requireAuth(req);
    const { hostId, source, deliveryRepository, networkAccess } = await req.json();
    if (!["github", "local"].includes(source) || (deliveryRepository !== undefined && (source !== "github" || typeof deliveryRepository !== "string"))) {
      throw new HttpError("Choose a GitHub repository or a folder on the server.", 400);
    }
    const host = await getActiveVps();
    if (!host || (hostId !== undefined && host.id !== hostId)) {
      throw new HttpError("The selected server changed or is no longer connected. Return to Projects and choose the server again.", 409);
    }
    if (isDesktopMode() && host.isLocal) {
      throw new HttpError("Repository Compose launches need a Linux server connection.", 409);
    }

    const readHost = await execOnTargetStrict(hostProbe, host, undefined, undefined, { timeout: 15000 })
      .catch(() => null);
    const lines = new Set(readHost?.stdout.trim().split(/\r?\n/));
    if (readHost?.code !== 0 || !lines.has("gc-compose-readiness") || !lines.has("gc-compose-end")) {
      throw new HttpError("GroundControl could not check the selected server. Verify its connection, then try again.", 503);
    }
    const checks: { id: string; label: string; ok: boolean; detail: string; area: "server" | "connectors" }[] = (Object.keys(check) as (keyof typeof check)[])
      .filter((key) => key !== "git" || source === "github")
      .filter((key) => networkAccess === "private" ? key !== "caddy" : key !== "curl")
      .map((key) => ({ id: key, label: check[key][0], ok: lines.has(key), detail: check[key][1], area: "server" }));

    if (deliveryRepository !== undefined) {
      const [repository, registry] = await Promise.all([
        githubProjectAccess(deliveryRepository).catch(() => null),
        githubRegistryPublicState().catch(() => null),
      ]);
      checks.push(
        { id: "repository", label: "GitHub repository access", ok: Boolean(repository?.repositoryId), detail: "Check that the GroundControl GitHub App can access this repository.", area: "connectors" },
        { id: "registry", label: "GitHub Container Registry", ok: registry?.configured === true, detail: "Check GitHub package access for publishing and pulling images.", area: "connectors" },
      );
    }
    return NextResponse.json({ checks }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return handleApiError(error);
  }
}
