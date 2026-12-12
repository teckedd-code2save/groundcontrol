# Compose Hello World

A public web service reads its greeting from a private API. Both use one Compose file. The API exposes no host port; Caddy can reach the web service on host port `8088`.

## Run it locally

From this directory, with Docker and Compose running:

```bash
docker compose up --build -d --wait
bash scripts/smoke.sh
docker compose down
```

Expect `Hello from GroundControl`. The smoke test also checks `/healthz`, which returns HTTP 503 if the web service cannot fetch a greeting from the API.

## Deploy it from GitHub

1. Copy the contents of this directory, **including hidden files**, to the root of your own GitHub repository. Use a `main` branch or adjust the workflow and GroundControl branch settings together. Replace `your-owner` in both Compose image names with your lowercase GitHub account or organization. This sample workflow does not run in the GroundControl repository.
2. Follow the [GroundControl setup guide](https://github.com/teckedd-code2save/groundcontrol/blob/main/docs/start-from-your-computer.md) to install on a Linux server and sign in. Import the demo repository under **Projects**.
3. In **Add deployment → Launch a new deployment**, select the repository Compose template. Use `docker-compose.yml`, your app hostname, `web`, host port `8088`, and `/healthz`. Connect repository and private package access as needed.
4. Under **Build and deploy from GitHub → Image builder**, choose **GitHub Actions**. Set **Build workflow name** to `Compose release`. Push to `main` and wait for a successful run for the commit you want to deploy before launching. CI tests both images before publishing them to GHCR; GroundControl verifies and releases those images.
5. Once the app is live, run `bash scripts/smoke.sh https://YOUR_APP_HOSTNAME` with your real hostname.

To compare the other path, create a separate deployment using **GroundControl** as the image builder. If both deployments use the same host, use a distinct port in the second Compose configuration and a distinct hostname so they do not collide. See the [image delivery guide](https://github.com/teckedd-code2save/groundcontrol/blob/main/docs/github-image-delivery.md) for the different GitHub App events and package permissions.
