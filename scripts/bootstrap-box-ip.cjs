#!/usr/bin/env node
// Installer-only via docker exec. Never expose this as a public endpoint.
const { isIP } = require('node:net');
const ID = 'groundcontrol_instance_id';
const PUBLIC_URL_KEY = 'groundcontrol_public_url';
const MODE = 'groundcontrol_publish_mode';

async function readConfig(db, key) {
  return (await db.appConfig.findUnique({ where: { key } }))?.value || '';
}

async function boxIpAccess({ prisma, action, address, fetchUrl = fetch }) {
  if (!['check', 'save', 'verify'].includes(action) || isIP(address) !== 4) {
    throw new Error('Invalid installer access request.');
  }
  const origin = `https://${address}`;
  const [id, oldUrl, oldMode] = await Promise.all([ID, PUBLIC_URL_KEY, MODE].map(key => readConfig(prisma, key)));
  if (!id) throw new Error('Install identity unavailable.');
  const own = oldUrl === origin && oldMode === 'box_ip';
  const empty = !oldUrl && !oldMode;
  if (action === 'check') return { state: own ? 'saved' : empty ? 'empty' : 'preserved' };
  const existing = action === 'verify' && Boolean(oldUrl) && oldMode !== 'box_ip' && oldMode !== 'private' && oldMode !== 'quick_tunnel';
  if (!own && !existing && !(empty && action === 'save')) return { state: 'preserved' };
  const target = existing ? oldUrl : origin;

  try {
    const parsed = new URL(target);
    if (parsed.protocol !== 'https:' || parsed.origin !== target || parsed.username || parsed.password) return { state: 'unverified' };
    const response = await fetchUrl(`${target}/api/auth/claim`, {
      redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(5000),
    });
    if (!response.ok || (await response.json()).instanceId !== id) return { state: 'unverified' };
  } catch {
    return { state: 'unverified' };
  }
  if (existing) return { state: 'ready', publicUrl: target, accessMode: 'permanent', accessChanged: false };
  if (!own) {
    const applied = await prisma.$transaction(async tx => {
      const [currentId, currentUrl, currentMode] = await Promise.all([ID, PUBLIC_URL_KEY, MODE].map(key => readConfig(tx, key)));
      if (currentId !== id || currentUrl || currentMode) return false;
      for (const [key, value] of [[PUBLIC_URL_KEY, origin], [MODE, 'box_ip']]) {
        await tx.appConfig.upsert({ where: { key }, create: { key, value }, update: { value } });
      }
      return true;
    });
    if (!applied) return { state: 'preserved' };
  }
  return { state: 'ready', publicUrl: origin, accessMode: 'box_ip', accessChanged: !own };
}

module.exports = { boxIpAccess };
if (require.main === module) {
  const { PrismaClient } = require('@prisma/client');
  const prisma = new PrismaClient();
  boxIpAccess({ prisma, action: process.argv[2], address: process.argv[3] })
    .then(result => process.stdout.write(JSON.stringify(result) + '\n'))
    .catch(() => {
      console.error('Could not safely verify or save box-IP access.');
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
