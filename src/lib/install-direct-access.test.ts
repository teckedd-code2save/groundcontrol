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
  writeFileSync(join(root, "ip"), '#!/bin/bash\n[[ "$*" != *tailscale0* ]] || exit 1\necho "2: lan inet 192.168.12.20/24 scope global lan"\n', { mode: 0o755 });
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
    if [ "$FAKE_LOOPBACK" != 1 ]; then echo '192.168.12.20:3003'; fi
    ;;
  *"create-install-claim.cjs"*)
    echo '{"stage":"claim_required","instanceId":"gc-fixture","claimToken":"example-only","expiresAt":"2099-01-01"}'
    ;;
  *"bootstrap-install-access.cjs"*) exit 64 ;;
esac
`, { mode: 0o755 });
});
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

function install(args: string[] = [], ssh = "192.168.12.21 23456 192.168.12.20 22", loopback = false) {
  return spawnSync("bash", [installer, "--dir", join(root, "config"), "--json", ...args], {
    encoding: "utf8", timeout: 5000,
    env: { ...process.env, PATH: root + ":" + process.env.PATH, FAKE_OPS: join(root, "ops"),
      SSH_CONNECTION: ssh, FAKE_RUNNING: join(root, "running"), FAKE_LOOPBACK: loopback ? "1" : "0" },
  });
}

it("prints and reuses a direct claim address without invoking the tunnel bootstrap", () => {
  const first = install();
  expect(first.status, first.stderr).toBe(0);
  expect(JSON.parse(first.stdout)).toMatchObject({
    publicUrl: "", accessMode: "direct", directUrl: "http://192.168.12.20:3003",
    localUrl: "http://127.0.0.1:3003", claimUrl: "http://192.168.12.20:3003/claim#token=example-only",
  });
  expect(readFileSync(join(root, "config/docker-compose.yml"), "utf8")).toContain('192.168.12.20:');
  expect(readFileSync(join(root, "config/.env"), "utf8")).toContain("GC_INSTALLER_TRUSTED_IP=192.168.12.20");
  const second = install([], "");
  expect(second.status, second.stderr).toBe(0);
  expect(JSON.parse(second.stdout)).toMatchObject({ directUrl: "http://192.168.12.20:3003", changed: false });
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
