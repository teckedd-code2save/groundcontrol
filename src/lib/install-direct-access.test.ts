// @vitest-environment node
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

let root: string;
const installer = resolve("scripts/install");
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "gc-direct-test-"));
  writeFileSync(join(root, "ip"), `#!/bin/bash
case "$*" in
  *tailscale0*) exit 1 ;;
  "-4 route show default") echo "default via 192.168.12.1 dev eth0" ;;
  *) echo "2: eth0 inet $FAKE_IP/24 scope global eth0" ;;
esac
`, { mode: 0o755 });
  writeFileSync(join(root, "ss"), '#!/bin/bash\nif [ "$FAKE_BUSY" = 1 ]; then echo LISTEN; fi\n', { mode: 0o755 });
  writeFileSync(join(root, "curl"), `#!/bin/bash
case "$*" in
  *"127.0.0.1:3003/api/auth/claim") printf '{"instanceId":"gc-fixture"}' ;;
  *":8000/api/auth/claim") printf '{"instanceId":"%s"}' "$FAKE_INSTANCE" ;;
  *) exit 1 ;;
esac
`, { mode: 0o755 });
  writeFileSync(join(root, "docker"), `#!/bin/bash
printf '%s\\n' "$*" >> "$FAKE_OPS"
case "$*" in
  "inspect groundcontrol-web") test -f "$FAKE_RUNNING" ;;
  "inspect --format "*".State.Health"*) echo healthy ;;
  "inspect --format "*".Image"*) echo sha256:fake ;;
  "image inspect "*".Id"*) echo sha256:fake ;;
  "inspect groundcontrol-web --format "*".Mounts"*) echo 'volume|groundcontrol-db|/volume' ;;
  "inspect --format "*"project.config_files"*) echo "$FAKE_CONFIG/docker-compose.yml" ;;
  "inspect --format "*"config-hash"*) echo fixturehash ;;
  "inspect --format "*"com.docker.compose.project"*) echo groundcontrol ;;
  "exec -w /app "*) echo "\${FAKE_SETTINGS:-unset}" ;;
  *"config --images web") echo fixture:current ;;
  *"config --hash web") echo 'web fixturehash' ;;
  "compose up "*) touch "$FAKE_RUNNING" ;;
  "compose -p "*" up -d "*)
    if grep -Fq ":8000:3000" "$FAKE_CONFIG/docker-compose.yml"; then
      [ "$FAKE_RECREATE_FAILED" != 1 ] || exit 1
      touch "$FAKE_BOUND"
    else
      rm -f "$FAKE_BOUND"
    fi ;;

  "port groundcontrol-web 3000/tcp")
    echo "127.0.0.1:\${FAKE_LOOPBACK_PORT:-3003}"
    if [ "$FAKE_LOOPBACK" != 1 ] || [ -f "$FAKE_BOUND" ]; then echo "$FAKE_IP:8000"; fi
    ;;
  *"create-install-claim.cjs"*)
    echo '{"stage":"claim_required","instanceId":"gc-fixture","claimToken":"example-only","expiresAt":"2099-01-01"}'
    ;;
  *"bootstrap-install-access.cjs"*) exit 64 ;;
esac
`, { mode: 0o755 });
});
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

function install(args: string[] = [], ssh = "192.168.12.21 23456 192.168.12.20 22", loopback = false, overrides: Record<string, string> = {}, json = true) {
  return spawnSync("bash", [installer, "--dir", join(root, "config"), ...(json ? ["--json"] : []), ...args], {
    encoding: "utf8", timeout: 5000,
    env: { ...process.env, PATH: root + ":" + process.env.PATH, FAKE_OPS: join(root, "ops"),
      SSH_CONNECTION: ssh, FAKE_CONFIG: join(root, "config"), FAKE_BOUND: join(root, "bound"), FAKE_RUNNING: join(root, "running"), FAKE_LOOPBACK: loopback ? "1" : "0", FAKE_IP: "192.168.12.20", FAKE_INSTANCE: "gc-fixture", ...overrides },
  });
}

it("prints and reuses a direct claim address without invoking the tunnel bootstrap", () => {
  const first = install();
  expect(first.status, first.stderr).toBe(0);
  expect(JSON.parse(first.stdout)).toMatchObject({
    publicUrl: "", accessMode: "direct", directUrl: "http://192.168.12.20:8000",
    localUrl: "http://127.0.0.1:3003", claimUrl: "http://192.168.12.20:8000/claim#token=example-only",
  });
  expect(readFileSync(join(root, "config/docker-compose.yml"), "utf8")).toContain('192.168.12.20:');
  expect(readFileSync(join(root, "config/.env"), "utf8")).toContain("GC_INSTALLER_HTTP_ADDRESS=192.168.12.20");
  const second = install([], "");
  expect(second.status, second.stderr).toBe(0);
  expect(JSON.parse(second.stdout)).toMatchObject({ directUrl: "http://192.168.12.20:8000", changed: false });
  const ops = readFileSync(join(root, "ops"), "utf8");
  expect(ops).not.toContain("bootstrap-install-access.cjs");
  expect(ops.match(/compose up /g)).toHaveLength(1);
});

it.each(["", "1.2.3.4 23456 192.168.12.20 22", "192.168.12.21 23456 0.0.0.0 22",
  "192.168.12.21 23456 192.168.012.20 22", "192.168.12.21 23456 192.168.12.99 22"])(
  "falls back to loopback without a verified trusted SSH address: %s", (connection) => {
    const result = install([], connection, true);
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ publicUrl: "", directUrl: "", accessMode: "private" });
    expect(readFileSync(join(root, "config/docker-compose.yml"), "utf8")).not.toContain("192.168.");
    expect(readFileSync(join(root, "ops"), "utf8")).not.toContain("bootstrap-install-access.cjs");
  });

it("does not rebind a previously installed loopback-only instance", () => {
  writeFileSync(join(root, "running"), "");
  const result = install([], undefined, true);
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({ accessMode: "private", changed: false });
  expect(readFileSync(join(root, "ops"), "utf8")).not.toMatch(/compose up|^stop |^restart /m);
});


it("uses the assigned public IPv4 even without an SSH session", () => {
  const result = install([], "", false, { FAKE_IP: "8.8.4.4" });
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({ directUrl: "http://8.8.4.4:8000", publicUrl: "" });
  expect(readFileSync(join(root, "config/docker-compose.yml"), "utf8")).toContain('"8.8.4.4:8000:3000"');
  expect(readFileSync(join(root, "ops"), "utf8")).not.toContain("bootstrap-install-access.cjs");
});

it("advertises the public SSH destination on NAT without binding to it", () => {
  const result = install([], "8.8.4.3 23456 192.168.12.20 22", false, { GC_INSTALLER_SSH_ADDRESS: "8.8.4.4" });
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({ directUrl: "http://8.8.4.4:8000" });
  expect(readFileSync(join(root, "config/docker-compose.yml"), "utf8")).toContain('"192.168.12.20:8000:3000"');
});

it("can retry the same install after a port conflict", () => {
  const result = install([], "", true, { FAKE_IP: "8.8.4.4", FAKE_BUSY: "1" });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("Free that port and rerun");
  expect(existsSync(join(root, "config/.env"))).toBe(false);
  const retry = install([], "", false, { FAKE_IP: "8.8.4.4" }, false);
  expect(retry.status, retry.stdout).toBe(0);
  expect(retry.stdout).toContain("http://8.8.4.4:8000/claim#token=example-only");
});

it("does not print a localhost claim when the sandbox gives no routable address", () => {
  const result = install([], "", true, {}, false);
  expect(result.status).toBe(1);
  expect(result.stdout).toContain("TCP 8000 allowed from trusted clients");
  expect(result.stdout).toContain("forward TCP 3003");
  expect(result.stdout).toContain("--dashboard-url");
  expect(result.stdout).not.toMatch(/127\.0\.0\.1|example-only/);
});

it("does not hand off a claim when the host port is not serving this instance", () => {
  const result = install([], "", false, { FAKE_IP: "8.8.4.4", FAKE_INSTANCE: "wrong" }, false);
  expect(result.status).toBe(1);
  expect(result.stdout).toContain("did not answer on TCP 8000");
  expect(result.stdout).not.toContain("example-only");
});

function existingLoopback() {
  const original = install([], "", true);
  expect(original.status, original.stderr).toBe(0);
  return {
    env: readFileSync(join(root, "config/.env"), "utf8"),
    compose: readFileSync(join(root, "config/docker-compose.yml"), "utf8"),
  };
}

it("repairs an old canonical localhost-only install and reuses the binding on subsequent runs", () => {
  const original = existingLoopback();
  const result = install([], "", true, { FAKE_IP: "8.8.4.4" }, false);
  expect(result.status, result.stdout).toBe(0);
  expect(result.stdout).toContain("http://8.8.4.4:8000/claim");
  expect(readFileSync(join(root, "config/docker-compose.yml"), "utf8").replace('      - "8.8.4.4:8000:3000"\n', '')).toBe(original.compose);
  expect(readFileSync(join(root, "config/.env"), "utf8")).toContain(original.env.split("\n")[0]);
  const retry = install([], "", true, { FAKE_IP: "8.8.4.4" }, false);
  expect(retry.status, retry.stdout).toBe(0);
  expect(readFileSync(join(root, "ops"), "utf8").match(/ up -d --no-deps --no-build --pull never web/g)).toHaveLength(1);
});

it.each([{ fakeSettings: "configured", busy: "0" }, { fakeSettings: "unset", busy: "1" }])(
  "preserves the existing runtime when access is configured or 8000 is busy", ({ fakeSettings, busy }) => {
    const original = existingLoopback();
    const result = install([], "", true, { FAKE_IP: "8.8.4.4", FAKE_SETTINGS: fakeSettings, FAKE_BUSY: busy }, false);
    expect(result.status, result.stdout).toBe(1);
    expect(readFileSync(join(root, "config/.env"), "utf8")).toBe(original.env);
    expect(readFileSync(join(root, "config/docker-compose.yml"), "utf8")).toBe(original.compose);
    expect(readFileSync(join(root, "ops"), "utf8")).not.toContain("up -d --no-deps");
  },
);

it("restores the original files and runtime if the dashboard identity fails verification", () => {
  const original = existingLoopback();
  const result = install([], "", true, { FAKE_IP: "8.8.4.4", FAKE_INSTANCE: "wrong" }, false);
  expect(result.status, result.stdout).toBe(1);
  expect(result.stdout).toContain("original dashboard binding was restored");
  expect(result.stdout).not.toContain("example-only");
  expect(readFileSync(join(root, "config/.env"), "utf8")).toBe(original.env);
  expect(readFileSync(join(root, "config/docker-compose.yml"), "utf8")).toBe(original.compose);
  expect(existsSync(join(root, "bound"))).toBe(false);
});

function mockInstaBox() {
  writeFileSync(join(root, "instabox-port"), `#!/bin/bash
printf '%s\\n' "$*" >> "$FAKE_OPS"
printf 'https://%s-testbox.ports.example/?_token=ibp_fixture\\n' "$2"
`, {mode: 0o755});
  writeFileSync(join(root, "curl"), `#!/bin/bash
case "$*" in
  *"--config - "*)
    request="$(cat)"
    [[ "$request" == *"ibp_fixture"* && "$request" != *"example-only"* ]] || exit 1
    while [ "$#" -gt 0 ]; do
      case "$1" in
        -D) shift; printf 'HTTP/1.1 302 Found\\r\\nLocation: %s\\r\\n' "\${FAKE_REDIRECT:-/claim}" > "$1" ;;
        -c) shift; printf '__Host-instabox_port_auth\\n' > "$1" ;;
      esac
      shift
    done ;;
  *"%{http_code}"*) printf '%s' "\${FAKE_ANON_STATUS:-401}" ;;
  *"-b "*"/api/auth/claim") printf '{"instanceId":"%s"}' "$FAKE_INSTANCE" ;;
  *) exit 1 ;;
esac
`, {mode: 0o755});
}

it("hands over one private InstaBox browser URL using the actual dashboard port and reuses it", () => {
  mockInstaBox();
  const first = install(["--port", "3771"], "", true, {}, false);
  expect(first.status, first.stdout).toBe(0);
  expect(first.stdout).toContain("https://3771-testbox.ports.example/claim?_token=ibp_fixture#token=example-only");
  expect(first.stdout).not.toContain("127.0.0.1");
  expect(readFileSync(join(root, "config/docker-compose.yml"), "utf8")).not.toContain("8000");
  const second = install(["--port", "3771"], "", true, { FAKE_LOOPBACK_PORT: "3771" });
  expect(second.status, second.stderr).toBe(0);
  expect(JSON.parse(second.stdout)).toMatchObject({
    accessMode: "instabox_private",
    browserLink: "https://3771-testbox.ports.example/claim?_token=ibp_fixture#token=example-only",
    changed: false,
  });
  expect(readFileSync(join(root, "ops"), "utf8").match(/publish 3771 --private/g)).toHaveLength(1);
});

it.each<Record<string, string>>([{ FAKE_ANON_STATUS: "200" }, { FAKE_REDIRECT: "/" }, { FAKE_INSTANCE: "wrong" }])(
  "does not print either credential when provider protection, redirect or identity checks fail",
  overrides => {
    mockInstaBox();
    const result = install([], "", true, overrides, false);
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("could not be verified");
    expect(result.stdout + result.stderr).not.toMatch(/ibp_fixture|example-only|127[.]0[.]0[.]1/);
  },
);
