// @vitest-environment node
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
  *"/api/auth/claim") cat > "$FAKE_PROXY_HEADERS"; printf '{"instanceId":"%s"}' "$FAKE_PROXY_INSTANCE" ;;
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
  "compose up "*) touch "$FAKE_RUNNING" ;;
  "port groundcontrol-web 3000/tcp")
    echo '127.0.0.1:3003'
    if [ "$FAKE_LOOPBACK" != 1 ]; then echo "$FAKE_IP:8000"; fi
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
    env: { ...process.env, PATH: root + ":" + process.env.PATH, FAKE_OPS: join(root, "ops"), FAKE_PROXY_HEADERS: join(root, "headers"), FAKE_PROXY_INSTANCE: "gc-fixture",
      SSH_CONNECTION: ssh, FAKE_RUNNING: join(root, "running"), FAKE_LOOPBACK: loopback ? "1" : "0", FAKE_IP: "192.168.12.20", ...overrides },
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

it("uses SSH when TCP 8000 is already occupied", () => {
  const result = install([], "", true, { FAKE_IP: "8.8.4.4", FAKE_BUSY: "1" });
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({ accessMode: "private", directUrl: "" });
  expect(readFileSync(join(root, "config/docker-compose.yml"), "utf8")).not.toContain(":8000:");
});

it("does not print a localhost claim to a remote sandbox operator", () => {
  const result = install([], "", true, {}, false);
  expect(result.status).toBe(1);
  expect(result.stdout).toContain("forward TCP 3003 over HTTPS");
  expect(result.stdout).not.toMatch(/127\.0\.0\.1|example-only/);
});

it("hands off an existing installation through a verified private HTTPS URL without restarting it", () => {
  writeFileSync(join(root, "running"), "");
  const result = install([], "", true, {
    GC_INSTALLER_BROWSER_URL: "https://box.example/?_token=ibp_test",
  }, false);
  expect(result.status, result.stdout).toBe(0);
  expect(result.stdout).toContain("https://box.example/?_token=ibp_test");
  expect(result.stdout).toContain("https://box.example/claim#token=example-only");
  expect(result.stdout).not.toContain("127.0.0.1");
  expect(readFileSync(join(root, "headers"), "utf8")).toContain("Authorization: Bearer ibp_test");
  expect(readFileSync(join(root, "ops"), "utf8")).not.toMatch(/compose up|^stop |^restart /m);
});

it("withholds the setup link when the forward reaches a different instance", () => {
  const result = install([], "", true, {
    GC_INSTALLER_BROWSER_URL: "https://box.example",
    FAKE_PROXY_INSTANCE: "wrong-box",
  }, false);
  expect(result.status).toBe(1);
  expect(result.stdout).toContain("did not reach this instance");
  expect(result.stdout).not.toContain("example-only");
});

it("rejects credentials or paths in the forwarded browser URL", () => {
  const result = install([], "", true, {
    GC_INSTALLER_BROWSER_URL: "https://someone@box.example/arbitrary",
  }, false);
  expect(result.status).toBe(1);
  expect(result.stdout).toContain("Provide the forwarded HTTPS origin");
});
