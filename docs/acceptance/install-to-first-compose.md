# Install to first Compose deployment

Run this with an authorized, disposable AMD64 Ubuntu or Debian server. Use the exact
installer revision and GroundControl image under review. Do not use production workloads,
do not buy infrastructure for this test, and do not expose GroundControl's management port.
Do not record the owner claim, passwords, private keys, or tokens.

## Install and claim

1. Follow the VPS command in the README. Before release, use the matching candidate
   installer and pinned image instead of mixing a candidate script with an old image.
2. Open the temporary HTTPS setup link, create the owner account, and close the terminal.
   Verify the dashboard is still reachable. Keep temporary management access separate
   from the permanent dashboard address and from the app's hostname.
3. Run the server scan. On **GroundControl is ready**, choose **Deploy your first app**.
   Verify the project source picker opens without configuring AI or opening advanced tools.

## Deploy and verify one update

1. Import a two-service Compose demo repository you control and launch its deployment
   from the new project. Pick a test hostname pointing at the server. For direct HTTPS,
   have the operator approve and configure inbound 80/443. A working dashboard link does
   not configure DNS or ingress for the app.
2. Choose **GroundControl** as the image builder. Use dedicated demo GitHub App and GHCR
   access as described in the [image delivery guide](../github-image-delivery.md). Turn on
   auto-deploy for the demo branch. No Actions workflow is needed for this route.
3. Before installing Git or Caddy on a fresh host, click **Preview**. Confirm only the
   chosen workload's missing checks are shown. Use the new-tab actions to install the
   required tools or connect GitHub. Return and click **Preview** without re-entering the
   deployment configuration.
4. Launch. Verify both services are healthy, that only the web service is routed, and
   that the external HTTPS app endpoint returns the greeting served by the internal API.
5. Commit a new greeting to the exact auto-deploy branch. Without a manual redeploy,
   confirm the delivered revision equals the push SHA and the same HTTPS path shows the
   changed greeting. Save the exact SHA, release status and redacted endpoint result.
6. In a separate rehearsal, choose **GitHub Actions** and repeat with a named workflow
   that publishes SHA-tagged images. Confirm a deliberately failing test workflow does
   not replace the currently verified app.

Do not call this path verified based on local unit tests or a healthy GroundControl page.
