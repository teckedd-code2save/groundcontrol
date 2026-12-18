# GroundControl

Deploy apps on your own server. Then give AI agents scoped access to inspect deployments, diagnose failures, and carry out supported operations with your approval policies. You can install and deploy from the dashboard without setting up an AI provider.

[Install](#install) · [First deployment](#first-deployment) · [Connect an agent](#connect-an-agent) · [Contribute](#local-development)

## Install

### On a Linux VPS

SSH into an AMD64 Ubuntu or Debian server with curl and sudo access, then run:

```bash
curl -fsSL https://raw.githubusercontent.com/teckedd-code2save/groundcontrol/main/scripts/install | sudo bash
```

If you are already signed in as root, use `bash` instead of `sudo bash`.

1. Setup checks Docker and Compose and installs Docker if needed.
2. Open the printed setup link and create your admin account. Keep the one-time link out of recordings and shared logs.
3. Finish the server scan and choose **Deploy your first app**. No AI account is needed.

On a fresh VPS, open `http://<server-ip>:8000`. The address stays the same while the server keeps its IP. No domain or tunnel is needed. On InstaBox, the installer uses the host’s private HTTPS port publisher when available. If the link is blocked, allow TCP 8000 from your IP and rerun the same installer command. [Add HTTPS and a domain later](docs/start-from-your-computer.md#moving-to-a-permanent-address).

**Firewall:** Restrict TCP 8000 to your trusted IPs or private network before use. HTTP does not encrypt sign-in or session traffic. Use HTTPS for public access and integrations. GroundControl does not change the firewall or expose port 3003.

### On a proxy-only Linux sandbox

Forward TCP **3003** in your provider's Ports panel, then give its HTTPS URL to the same installer with `--dashboard-url`. See [sandbox install and claim recovery](docs/start-from-your-computer.md#proxy-only-linux-sandboxes).

### From your computer

On macOS, Linux, or Windows with WSL, use the [launcher](docs/start-from-your-computer.md) to install over SSH or try GroundControl locally with Docker.

## First deployment

1. Choose **Deploy your first app** after onboarding, or **Deployments → New deployment**. Pick a GitHub repository or a source folder, then continue to deployment setup. GroundControl saves the source under a project so you don’t have to create one first.
2. From an existing project, choose **New deployment** to launch another environment. Review your configuration before anything starts.

   | Host | Launch path |
   | --- | --- |
   | **This computer** | Name the instance and supply a ready-to-use Docker image and its app port. Choose **Review deployment**, then **Launch deployment**. The app gets a private localhost address. |
   | **Linux server** | Continue through the template workflow. Review the source/image, required configuration, services, storage and routing before deploying. See [available templates](docs/TEMPLATES.md#implemented). |

3. For GitHub and Compose, **GroundControl** can build and publish images without workflow YAML. Or choose **GitHub Actions** to use images from your own workflow. Connect the GitHub App and configure GHCR as described in the [image delivery guide](docs/github-image-delivery.md). Review automatic deployment for the selected branch.
4. Before previewing Compose, GroundControl checks the required host tools. Install or fix only what the check flags, then retry. After deploying, open the application URL and verify that it works.

Local launches currently support one image with its default command and no extra environment configuration. Source builds, multiple services and custom configuration use Linux-server templates.

**Already running an app?** Choose **Link a running app** from its project, or **Find running apps** in Deployments. Select the discovered app and its environment; enrollment leaves its containers and files in place. Follow the [existing-deployment walkthrough](docs/projects-and-deployments.md#connect-an-existing-deployment).

## Connect an agent

After enrolling a deployment, add `https://YOUR_GROUNDCONTROL_DOMAIN/mcp` to a compatible remote MCP client and complete OAuth consent. Use a stable HTTPS address that the client can reach. Choose the deployments and permissions to grant; enrollment alone does not authorize an agent.

Agents can inspect state, logs and health, then use the operations supported by each deployment. To deploy from the dashboard, use **Deployments → New deployment**. See [agent access and runtime capabilities](docs/agent-native-access.md).

## Operating GroundControl

GroundControl can execute commands with the privileges of its host connection. Treat dashboard and terminal access as privileged server access. Keep the management port private, use HTTPS for public access, and preserve database backups together with their matching encryption-key configuration. See [SECURITY.md](SECURITY.md) for reporting vulnerabilities and the threat model.

<a id="-roadmap"></a>

Loop is GroundControl's intelligence and recovery workspace. Its current scope and limitations are documented in [docs/LOOP.md](docs/LOOP.md); guarded autopilot is not generally enabled.

| Guide | Use it for |
| --- | --- |
| [Projects and deployments](docs/projects-and-deployments.md) | Sources, environments, existing apps and new instances |
| [Setup and recovery](docs/start-from-your-computer.md) | Reconnecting, permanent HTTPS and platform limits |
| [Installer lifecycle](docs/agent-assisted-installation.md) | Claims, upgrade previews, backups and uninstall |
| [Architecture](docs/ARCHITECTURE.md) | Host execution, storage and implementation details |
| [Known limitations](docs/PENDINGS.md) | Remaining work and sharp edges |

## Local development

Use Node.js **22.13 or newer within 22.x** and npm. A VPS is not needed for local development or fixture tests.

```bash
git clone https://github.com/teckedd-code2save/groundcontrol.git
cd groundcontrol
npm ci
cp .env.example .env
# Set separate JWT_SECRET and GROUNDCONTROL_SECRET values (openssl rand -hex 32).
# Keep DATABASE_URL="file:./dev.db" for the local SQLite database.
npx prisma migrate deploy
npx prisma generate
HOSTNAME=127.0.0.1 npm run dev
```

Open **http://localhost:3000/setup** to create the first local admin. This source-checkout flow is separate from installer claiming. `npm run db:seed` optionally loads learning guides; demo records require `GC_SEED_DEMO=1`. It does not create the schema or a shared default account.

Run `npm test` and `npm run build`; review the [CI workflows](.github/workflows) for the complete checks. [CONTRIBUTING.md](CONTRIBUTING.md) covers conventions and pull requests. For a bug report, include the commit/image version, reproduction steps and redacted logs; report vulnerabilities privately via [SECURITY.md](SECURITY.md).

[MIT License](LICENSE)
