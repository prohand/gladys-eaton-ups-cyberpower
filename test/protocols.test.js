import { test } from 'node:test';
import { Duplex } from 'node:stream';
import assert from 'node:assert/strict';
import {
  TAG,
  decodeInteger,
  decodeOid,
  decodeTlv,
  encodeInteger,
  encodeOid,
  encodeTlv,
} from '../src/protocols/ber.js';
import { createSnmpSession, decodeMessage, encodeMessage } from '../src/protocols/snmp.js';
import { createNutClient } from '../src/protocols/nut.js';
import { createFakeAgent, createFakeNutServer, cyberpowerNutVars } from './fakes.js';

// --- BER ---------------------------------------------------------------------

test('integers encode in the shortest two-complement form and decode back', () => {
  const cases = [
    [0, '020100'],
    [127, '02017f'],
    [128, '02020080'],
    [256, '02020100'],
    [-1, '0201ff'],
    [-129, '0202ff7f'],
    [2147483647, '02047fffffff'],
  ];
  for (const [value, hex] of cases) {
    const encoded = encodeInteger(value);
    assert.equal(encoded.toString('hex'), hex, `encoding ${value}`);
    assert.equal(decodeInteger(decodeTlv(encoded).content), value, `decoding ${value}`);
  }
});

test('OIDs encode in base 128 and decode back', () => {
  // The classic sysDescr example, and an arc above 127 (CyberPower 3808).
  assert.equal(encodeOid('1.3.6.1.2.1.1.1.0').toString('hex'), '06082b06010201010100');
  for (const oid of ['1.3.6.1.4.1.3808.1.1.1.2.2.1.0', '1.3.6.1.2.1.33.1.7.7.2', '2.999.1']) {
    assert.equal(decodeOid(decodeTlv(encodeOid(oid)).content), oid);
  }
  assert.throws(() => encodeOid('1'), /Invalid OID/);
  assert.throws(() => encodeOid('1.3.x'), /Invalid OID/);
});

test('long lengths round-trip, truncated elements are refused', () => {
  const content = Buffer.alloc(300, 1);
  const encoded = encodeTlv(TAG.OCTET_STRING, content);
  assert.equal(encoded.subarray(0, 4).toString('hex'), '0482012c');
  assert.equal(decodeTlv(encoded).content.length, 300);
  assert.throws(() => decodeTlv(encoded.subarray(0, 100)), /Truncated/);
  assert.throws(() => decodeTlv(Buffer.from([0x04])), /Truncated/);
});

test('an SNMP message round-trips through the codec', () => {
  const payload = encodeMessage({
    version: 1,
    community: 'public',
    pduType: TAG.SET_REQUEST,
    requestId: 4242,
    varbinds: [
      { oid: '1.3.6.1.2.1.33.1.7.1.0', value: { type: 'oid', value: '1.3.6.1.2.1.33.1.7.7.2' } },
      { oid: '1.3.6.1.2.1.33.1.9.8.0', value: { type: 'integer', value: 3 } },
    ],
  });
  const message = decodeMessage(payload);
  assert.equal(message.version, 1);
  assert.equal(message.community, 'public');
  assert.equal(message.pduType, TAG.SET_REQUEST);
  assert.equal(message.requestId, 4242);
  assert.deepEqual(message.varbinds, [
    { oid: '1.3.6.1.2.1.33.1.7.1.0', type: 'oid', value: '1.3.6.1.2.1.33.1.7.7.2' },
    { oid: '1.3.6.1.2.1.33.1.9.8.0', type: 'integer', value: 3 },
  ]);
});

// --- SNMP --------------------------------------------------------------------

const VALUES = {
  '1.3.6.1.2.1.33.1.2.4.0': { type: 'integer', value: 87 },
  '1.3.6.1.2.1.33.1.1.2.0': { type: 'string', value: '5PX 1500' },
  '1.3.6.1.4.1.3808.1.1.1.2.2.4.0': { type: 'timeticks', value: 120000 },
};
const OIDS = [
  '1.3.6.1.2.1.33.1.2.4.0',
  '1.3.6.1.2.1.33.1.9.9.9.0',
  '1.3.6.1.2.1.33.1.1.2.0',
  '1.3.6.1.4.1.3808.1.1.1.2.2.4.0',
];

for (const version of ['v1', 'v2c']) {
  test(`SNMP ${version}: GET returns the known OIDs and reports the unknown ones`, async () => {
    const agent = createFakeAgent({ values: VALUES });
    const session = createSnmpSession({
      host: '192.0.2.10',
      community: 'public',
      version,
      transport: agent.transport,
    });
    const missing = new Set();
    const answers = await session.get(OIDS, missing);
    assert.deepEqual(answers.get('1.3.6.1.2.1.33.1.2.4.0'), { type: 'integer', value: 87 });
    assert.deepEqual(answers.get('1.3.6.1.2.1.33.1.1.2.0'), { type: 'string', value: '5PX 1500' });
    assert.deepEqual(answers.get('1.3.6.1.4.1.3808.1.1.1.2.2.4.0'), {
      type: 'timeticks',
      value: 120000,
    });
    assert.equal(answers.has('1.3.6.1.2.1.33.1.9.9.9.0'), false);
    assert.deepEqual([...missing], ['1.3.6.1.2.1.33.1.9.9.9.0']);
    // v1 needs a second request without the unknown OID, v2c does not.
    assert.equal(agent.requests.length, version === 'v1' ? 2 : 1);
    assert.equal(agent.requests[0].version, version === 'v1' ? 0 : 1);
  });
}

test('SNMP retries a lost datagram, then gives up with a timeout error', async () => {
  const agent = createFakeAgent({ values: VALUES });
  const session = createSnmpSession({
    host: '192.0.2.10',
    community: 'public',
    retries: 1,
    transport: agent.transport,
  });
  agent.dropNext = 1;
  const answers = await session.get(['1.3.6.1.2.1.33.1.2.4.0']);
  assert.equal(answers.get('1.3.6.1.2.1.33.1.2.4.0').value, 87);

  agent.down = true;
  await assert.rejects(session.get(['1.3.6.1.2.1.33.1.2.4.0']), (err) => err.timeout === true);
});

test('SNMP GETs of many OIDs are split into small requests', async () => {
  const values = {};
  const oids = [];
  for (let i = 1; i <= 30; i += 1) {
    const oid = `1.3.6.1.4.1.99999.${i}.0`;
    values[oid] = { type: 'integer', value: i };
    oids.push(oid);
  }
  const agent = createFakeAgent({ values });
  const session = createSnmpSession({
    host: 'ups.lan',
    community: 'public',
    transport: agent.transport,
  });
  const answers = await session.get(oids);
  assert.equal(answers.size, 30);
  assert.ok(agent.requests.length >= 3);
  assert.ok(agent.requests.every((request) => request.varbinds.length <= 12));
});

test('SNMP SET sends the typed value with the write community', async () => {
  const oid = '1.3.6.1.2.1.33.1.9.8.0';
  const agent = createFakeAgent({ values: VALUES, writable: [oid] });
  const session = createSnmpSession({
    host: '192.0.2.10',
    community: 'private',
    version: 'v2c',
    transport: agent.transport,
  });
  await session.set(oid, { type: 'integer', value: 3 });
  assert.deepEqual(agent.sets, [{ oid, type: 'integer', value: 3 }]);
  await assert.rejects(
    session.set('1.3.6.1.2.1.33.1.2.4.0', { type: 'integer', value: 1 }),
    /notWritable/,
  );
});

// --- NUT ---------------------------------------------------------------------

function nutServer() {
  return createFakeNutServer({
    ups: {
      cp1500: {
        description: 'Office "rack" UPS',
        vars: cyberpowerNutVars(),
        commands: ['test.battery.start.quick', 'beeper.disable'],
      },
      ellipse: { description: '', vars: { 'ups.status': 'OB LB', 'battery.charge': '9' } },
    },
    users: { monuser: 'pa ss"word' },
  });
}

test('NUT: lists the UPS of a server, with escaped descriptions', async () => {
  const server = nutServer();
  const client = createNutClient({ host: 'nas.lan', connect: server.connect });
  assert.deepEqual(await client.listUps(), [
    { name: 'cp1500', description: 'Office "rack" UPS' },
    { name: 'ellipse', description: '' },
  ]);
});

test('NUT: reads every UPS of a server in one session', async () => {
  const server = nutServer();
  const client = createNutClient({ host: 'nas.lan', connect: server.connect });
  const all = await client.readUps();
  assert.deepEqual(Object.keys(all), ['cp1500', 'ellipse']);
  assert.equal(all.cp1500['battery.charge'], '100');
  assert.equal(all.ellipse['ups.status'], 'OB LB');
  assert.equal(server.sessions, 1);
});

test('NUT: an unknown UPS name is a clear error', async () => {
  const server = nutServer();
  const client = createNutClient({ host: 'nas.lan', connect: server.connect });
  await assert.rejects(client.readUps(['nope']), (err) => err.code === 'UNKNOWN-UPS');
});

test('NUT: instant commands log in first, and need credentials', async () => {
  const server = nutServer();
  const client = createNutClient({
    host: 'nas.lan',
    username: 'monuser',
    password: 'pa ss"word',
    connect: server.connect,
  });
  await client.instantCommand('cp1500', 'test.battery.start.quick');
  assert.deepEqual(server.commandsRun, [{ ups: 'cp1500', command: 'test.battery.start.quick' }]);
  await assert.rejects(
    client.instantCommand('cp1500', 'beeper.mute'),
    (err) => err.code === 'CMD-NOT-SUPPORTED',
  );

  const wrongPassword = createNutClient({
    host: 'nas.lan',
    username: 'monuser',
    password: 'nope',
    connect: server.connect,
  });
  await assert.rejects(
    wrongPassword.instantCommand('cp1500', 'test.battery.start.quick'),
    (err) => err.code === 'ACCESS-DENIED',
  );
  const anonymous = createNutClient({ host: 'nas.lan', connect: server.connect });
  await assert.rejects(
    anonymous.instantCommand('cp1500', 'test.battery.start.quick'),
    (err) => err.code === 'NO_CREDENTIALS',
  );
  await assert.rejects(anonymous.instantCommand('cp1500', 'x\nLIST UPS'), /Invalid command/);
});

test('NUT: a server that refuses the connection is an error, not a hang', async () => {
  const server = nutServer();
  server.down = true;
  const client = createNutClient({ host: 'nas.lan', connect: server.connect });
  await assert.rejects(client.readUps(), /ECONNREFUSED/);
});

test('NUT: a server that never answers times out', async () => {
  const client = createNutClient({
    host: 'nas.lan',
    timeoutMs: 50,
    connect: () =>
      new Duplex({
        read() {},
        write(_chunk, _encoding, callback) {
          callback();
        },
      }),
  });
  await assert.rejects(client.readUps(), (err) => err.code === 'TIMEOUT');
});
