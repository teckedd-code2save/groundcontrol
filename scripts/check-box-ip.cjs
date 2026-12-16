const assert = require('node:assert/strict');
const { test } = require('node:test');
const { boxIpAccess } = require('./bootstrap-box-ip.cjs');

const ip = '93.184.216.34';
const origin = `https://${ip}`;
function fixture(config = {}, response = { ok: true, json: async () => ({ instanceId: 'gc-installed' }) }) {
  let fetchCount = 0;
  const data = { groundcontrol_instance_id: 'gc-installed', ...config };
  const appConfig = {
    async findUnique({ where: { key } }) { return data[key] ? { value: data[key] } : null; },
    async upsert({ where: { key }, update: { value } }) { data[key] = value; },
  };
  const prisma = { appConfig, $transaction: async operation => operation({ appConfig }) };
  const fetchUrl = async (url, opts) => {
    assert.equal(url, `${origin}/api/auth/claim`);
    assert.equal(opts.redirect, 'error');
    assert.ok(opts.signal);
    fetchCount++;
    return response;
  };
  return { data, prisma, get fetchCount() { return fetchCount; },
    run(action) { return boxIpAccess({ prisma, action, address: ip, fetchUrl }); } };
}

test('default bootstrap verifies instance over HTTPS before saving, then reuses the URL', async () => {
  const f = fixture();
  assert.deepEqual(await f.run('check'), { state: 'empty' });
  assert.equal(f.fetchCount, 0);
  assert.deepEqual(await f.run('save'), {
    state: 'ready', publicUrl: origin, accessMode: 'box_ip', accessChanged: true,
  });
  assert.equal(f.data.groundcontrol_public_url, origin);
  assert.equal(f.data.groundcontrol_publish_mode, 'box_ip');
  assert.deepEqual(await f.run('check'), { state: 'saved' });
  assert.equal((await f.run('verify')).accessChanged, false);
});

test('another app, TLS failure or missing receipt cannot make an address ready', async () => {
  for (const response of [{ ok: true, json: async () => ({ instanceId: 'other-app' }) }, { ok: false },
    { ok: true, json: async () => { throw new Error('invalid'); } }]) {
    const f = fixture({}, response);
    assert.deepEqual(await f.run('save'), { state: 'unverified' });
    assert.equal(f.data.groundcontrol_public_url, undefined);
  }
});

test('existing access choice is never overwritten or duplicated', async () => {
  for (const mode of ['caddy', 'cloudflare', 'quick_tunnel', 'private']) {
    const f = fixture({ groundcontrol_publish_mode: mode });
    assert.deepEqual(await f.run('check'), { state: 'preserved' });
    assert.deepEqual(await f.run('save'), { state: 'preserved' });
    assert.equal(f.data.groundcontrol_publish_mode, mode);
    assert.equal(f.fetchCount, 0);
  }
});

test('an address saved concurrently wins', async () => {
  const f = fixture();
  const transaction = f.prisma.$transaction;
  f.prisma.$transaction = operation => {
    f.data.groundcontrol_publish_mode = 'private';
    return transaction(operation);
  };
  assert.deepEqual(await f.run('save'), { state: 'preserved' });
  assert.equal(f.data.groundcontrol_publish_mode, 'private');
});

test('cannot verify one IP using another saved address', async () => {
  const f = fixture({ groundcontrol_publish_mode: 'box_ip', groundcontrol_public_url: 'https://1.2.3.4' });
  assert.deepEqual(await f.run('verify'), { state: 'preserved' });
  assert.equal(f.fetchCount, 0);
});
