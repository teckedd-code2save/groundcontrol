#!/usr/bin/env node
// Host-admin only: invoked via docker exec by the canonical installer, never an HTTP API.
const NAME = 'groundcontrol-quick-tunnel';
const URL_KEY = 'groundcontrol_public_url';
const MODE_KEY = 'groundcontrol_publish_mode';
async function bootstrap({ prisma, docker, privateOnly = false, externalUrl = '', fetchUrl = fetch, sleep = (ms) => new Promise(r => setTimeout(r, ms)) }) {
  const get = async key => (await prisma.appConfig.findUnique({ where: { key } }))?.value || '';
  const id = await get('groundcontrol_instance_id');
  if (!id) throw new Error('Instance identity missing. Run the claim initializer first.');
  const oldUrl = await get(URL_KEY);
  const oldMode = await get(MODE_KEY);
  if (privateOnly || (oldMode === 'private' && !externalUrl)) {
    if (privateOnly && !oldMode && !oldUrl) await prisma.appConfig.upsert({ where: { key: MODE_KEY }, create: { key: MODE_KEY, value: 'private' }, update: {} });
    return { publicUrl: '', accessMode: 'private', accessStatus: 'private', accessChanged: privateOnly && !oldMode && !oldUrl };
  }
  async function verify(url) {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.origin !== url) return false;
    } catch { return false; }
    try {
      const response = await fetchUrl(`${url}/api/auth/claim`, { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000) });
      return response.ok && (await response.json()).instanceId === id;
    } catch { return false; }
  }
  async function savePublicAccess(publicUrl, mode) {
    await prisma.$transaction(async tx => {
      const currentUrl = (await tx.appConfig.findUnique({ where: { key: URL_KEY } }))?.value || '';
      const currentMode = (await tx.appConfig.findUnique({ where: { key: MODE_KEY } }))?.value || '';
      if (currentUrl !== oldUrl || currentMode !== oldMode) throw new Error('Publishing settings changed during bootstrap. Existing settings preserved; inspect access before retrying.');
      for (const [key, value] of [[URL_KEY, publicUrl], [MODE_KEY, mode], ['groundcontrol_publish_evidence', '']]) {
        await tx.appConfig.upsert({ where: { key }, create: { key, value }, update: { value } });
      }
    });
  }
  if (externalUrl) {
    const candidate = new URL(externalUrl);
    if (candidate.protocol !== 'https:' || candidate.username || candidate.password
      || candidate.pathname !== '/' || candidate.search || candidate.hash || candidate.port
      || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(candidate.hostname)
      || /(^|\.)trycloudflare\.com$/i.test(candidate.hostname.replace(/\.$/, ''))) {
      throw new Error('Enter a stable HTTPS hostname without a port, credentials, path or query.');
    }
    if (oldUrl && oldMode !== 'quick_tunnel' && !(oldMode === 'external' && oldUrl === candidate.origin)) {
      throw new Error('An existing permanent address is configured. It was not changed.');
    }
    if (!await verify(candidate.origin)) throw new Error('The supplied address did not reach this exact GroundControl instance. Existing access was not changed.');
    const changed = oldUrl !== candidate.origin || oldMode !== 'external';
    if (changed) await savePublicAccess(candidate.origin, 'external');
    return { publicUrl: candidate.origin, accessMode: 'permanent', accessStatus: 'ready', accessChanged: changed };
  }
  if (oldUrl) {
    if (!await verify(oldUrl)) throw new Error('Saved public access could not be verified. It was not changed. Inspect it or rerun with --private.');
    return { publicUrl: oldUrl, accessMode: oldMode === 'quick_tunnel' ? 'quick_tunnel' : 'permanent', accessStatus: 'ready', accessChanged: false };
  }
  if (oldMode && oldMode !== 'quick_tunnel') throw new Error('Existing publishing configuration needs inspection; no temporary access was created.');
  const names = docker(['ps', '-a', '--format', '{{.Names}}']).trim().split('\n');
  if (!names.includes(NAME)) {
    const networks = JSON.parse(docker(['inspect', 'groundcontrol-web', '--format', '{{json .NetworkSettings.Networks}}']));
    const network = Object.keys(networks).find(n => n !== 'host' && n !== 'none');
    if (!network) throw new Error('GroundControl Docker network unavailable.');
    docker(['run', '-d', '--name', NAME, '--restart', 'no', '--network', network,
      'cloudflare/cloudflared:latest', 'tunnel', '--no-autoupdate', '--url', 'http://groundcontrol-web:3000']);
  }
  // Never remove/restart an existing connector. Recover its URL on interrupted installs.
  let publicUrl = '';
  for (let attempt = 0; attempt < 30; attempt++) {
    const logs = docker(['logs', '--tail', '100', NAME]);
    publicUrl = logs.match(/https:\/\/[A-Za-z0-9-]+\.trycloudflare\.com/g)?.at(-1) || '';
    if (publicUrl && await verify(publicUrl)) break;
    publicUrl = '';
    await sleep(2000);
  }
  if (!publicUrl) throw new Error('Temporary HTTPS could not be verified. Connector retained for inspection; rerun to recover or use --private.');
  await savePublicAccess(publicUrl, 'quick_tunnel');
  return { publicUrl, accessMode: 'quick_tunnel', accessStatus: 'ready', accessChanged: true };
}
module.exports = { bootstrap };
if (require.main === module) {
  const { PrismaClient } = require('@prisma/client');
  const prisma = new PrismaClient();
  const docker = args => {
    // cloudflared writes its assigned URL to stderr; capture both, never relay logs.
    const { spawnSync } = require('node:child_process');
    const result = spawnSync('docker', args, { encoding: 'utf8', timeout: 120000, maxBuffer: 1024 * 1024 });
    if (result.error || result.status !== 0) throw new Error(`Docker ${args[0]} failed; inspect the host and retry.`);
    return `${result.stdout || ''}${result.stderr || ''}`;
  };
  const externalIndex = process.argv.indexOf('--public-url');
  bootstrap({ prisma, docker, privateOnly: process.argv.includes('--private'), externalUrl: externalIndex < 0 ? '' : process.argv[externalIndex + 1] }).then(result => process.stdout.write(JSON.stringify(result) + '\n'))
    .catch(() => { console.error(externalIndex < 0 ? 'Temporary/public HTTPS could not be verified. Existing access was not rotated.' : 'The stable HTTPS address could not be adopted. Confirm it reaches this instance and no different permanent address is already saved. Existing access was not changed.'); process.exitCode = 1; })
    .finally(() => prisma.$disconnect());
}
