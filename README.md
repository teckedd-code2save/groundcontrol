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

On a fresh Linux VPS with a public IPv4 assigned to its network interface, setup tries the server IP over HTTPS. No domain or Cloudflare account is needed. Keep the IP assigned to keep the same address. Setup uses a confirmed LAN/VPN address on trusted networks, or prints private SSH instructions when direct access is unavailable. [Add a custom domain later](docs/start-from-your-computer.md#moving-to-a-permanent-address). App addresses are separate.

**Firewall:** Keep SSH reachable from your computer (normally TCP 22). For box-IP HTTPS, allow inbound TCP 443 at the provider and host firewalls before installing; GroundControl does not edit firewall rules. Temporary tunnel setup needs outbound connectivity, not an inbound web port. For a direct public site through Caddy, allow TCP 80 and 443 at the cloud and server firewalls when you configure that site. Do not expose port 3003 to the public internet; restrict it to the trusted network for direct setup. Do not publish database ports or internal Compose services.

### From your computer

On macOS, Linux, or Windows with WSL, use the [launcher](docs/start-from-your-computer.md) to install over SSH or try GroundControl locally with Docker.

## First deployment

1. Choose **Deploy your first app** after onboarding, or open **Projects → Add project**. You can import your GitHub repository, choose a folder, or start without source code.
2. Open the project and choose **Add deployment → Launch a new deployment**. Choose its environment, then follow the path for its host:

   | Host | Launch path |
   | --- | --- |
   | **This computer** | Name the instance and supply a ready-to-use Docker image and its app port. Choose **Review deployment**, then **Launch deployment**. The app gets a private localhost address. |
   | **Linux server** | Continue through the template workflow. Review the source/image, required configuration, services, storage and routing before deploying. See [available templates](docs/TEMPLATES.md#implemented). |

3. For GitHub and Compose, **GroundControl** can build and publish images without workflow YAML. Or choose **GitHub Actions** to use images from your own workflow. Connect the GitHub App and configure GHCR as described in the [image delivery guide](docs/github-image-delivery.md). Review automatic deployment for the selected branch.
4. Before previewing Compose, GroundControl checks the required host tools. Install or fix only what the check flags, then retry. After deploying, open the application URL and verify that it works.

Local launches currently support one image with its default command and no extra environment configuration. Source builds, multiple services and custom configuration use Linux-server templates.

**Already running an app?** Choose **Add deployment → Connect an existing deployment** instead. Select the discovered app and its environment; enrollment leaves its containers and files in place. Follow the [existing-deployment walkthrough](docs/projects-and-deployments.md#connect-an-existing-deployment).

## Connect an agent

After enrolling a deployment, add `https://YOUR_GROUNDCONTROL_DOMAIN/mcp` to a compatible remote MCP client and complete OAuth consent. Use a stable HTTPS address that the client can reach. Choose the deployments and permissions to grant; enrollment alone does not authorize an agent.

Agents can inspect state, logs and health, then use the operations supported by each deployment. New deployment creation still goes through **Projects → Add deployment**. See [agent access and runtime capabilities](docs/agent-native-access.md).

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
