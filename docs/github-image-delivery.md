# GitHub image delivery

For a first private Compose deployment, choose **On the deployment host (advanced)**. GroundControl checks out the repository, builds and starts it on the host, and verifies the selected HTTP endpoint on loopback. You do not need GHCR, Caddy, a domain, or GitHub Actions for this option. The steps below apply to registry-backed deployments.

Import the connected repository in **Projects**, then choose **Add deployment → Launch a new deployment** on a Linux server and select the repository Compose template. Review the host, environment, configuration, storage and routing. The first launch prepares the deployment and queues image delivery; it does not build or start application containers inside the launch request.

Every custom service must have both a `build` recipe (context and Dockerfile in the repository) and a publishable `image: ghcr.io/OWNER/NAME`. Dependencies such as PostgreSQL or Redis can use upstream images without a build recipe. GroundControl builds custom services, verifies their registry digests, then releases those digests through the same durable worker used by MCP.

GitHub Actions is the default for new GitHub Compose deployments. An incomplete workflow or missing image fails the build check; GroundControl does not fall back to compiling on the VPS.

Change the builder from **Deployments → your deployment → Deploy → Build settings** for existing GroundControl-managed, GitHub-linked Compose deployments. Saving does not move or restart your app. The next release still needs its package credentials and valid commit images. With automatic deployments off, use the explicit build or release action.

Choose the executor:

- **Docker cloud sandbox** builds in a disposable Docker-managed sandbox. It requires the signed-in Docker sandbox CLI on the target and GHCR write access. Docker billing is separate from GitHub.
- **On-server BuildKit (advanced)** builds and publishes the exact commit using the existing BuildKit executor. The saved package credential needs `read:packages` and `write:packages`. Optional image tests remain explicit; a completed build does not imply tests ran.
- **GitHub Actions** requires the exact workflow name. The workflow must succeed for that repository, branch and commit, from a push or manual dispatch. Publish every custom image with the full commit SHA as its tag and `org.opencontainers.image.revision` set to the same full SHA. GroundControl verifies the workflow, image revision and digest, then releases without rebuilding. Put required tests in that workflow; its success is the recorded evidence. Actions can publish using its repository `GITHUB_TOKEN` with `packages: write`; GC's private pull credential needs `read:packages` and access to the packages.

Connect the GitHub App for repository access and use **Settings → Connectors → Private GHCR pulls → Update & verify** for package access. For Actions delivery the App needs Actions read permission and the Workflow run event subscription. For GroundControl builds it needs the Push event subscription. Package credentials are separate from the repository connection. Keep credentials out of repository files and chat.

When automatic deployment is enabled, a push to the chosen branch queues a GroundControl build, or a successful matching Actions completion queues image verification. Older branch revisions and failed workflows cannot release. The progress view follows the build and release operations; inspect deployment health and test the app after release. Uncertain operations require inspection and are not automatically replayed.

MCP `deployment.inspect` exposes the saved build settings on authorized deployments. Agents cannot override an off-host policy to build on the server. An MCP agent uses `deployment.build_publish` with `releaseAfterBuild: true`; the saved off-host policy supplies the build mode, branch and, for Actions, the named workflow. `operation.get` on the build returns the child `releaseOperationId`. The first target must be prepared by its owner through the UI and explicitly included in the external agent's grant; connecting GitHub does not grant arbitrary host deployment access. The UI's internal workflow grant is limited to that one deployment and does not enlarge external agent grants.

A local preview is separate from published GHCR artifacts. Use the application's documented development server or local Compose flow for fast testing before publishing. Upstream dependency images are pulled normally; GC does not rebuild them.

## Change the builder or run delivery manually

Open **Deploy → Build settings** on a managed, GitHub-linked Compose deployment. Administrators can change the image builder, branch, workflow name and automatic deployment setting without recreating the deployment. Saving does not build or deploy anything. An active or uncertain delivery must be resolved before changing settings.

- **Build and deploy** (Docker cloud sandbox or on-server BuildKit) queues a build for the current branch revision and releases through the existing digest-verification path.
- **Run GitHub workflow** starts the saved workflow on the saved branch. Enable `workflow_dispatch` in that workflow and give the GitHub App **Actions: Read and write** for the repository. Workflow verification alone still needs only Actions read. Workflows with required inputs must supply defaults for this button.
- Automatic deployment still uses the existing workflow-completion webhook and verification. With automatic deployment off, wait for GitHub to report success and choose **Release verified build**. A successful dispatch only means GitHub accepted the request; it is not a successful build or deployment.
