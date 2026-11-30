import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DEVICE_TRANSPORTS } from '@gladysassistant/integration-sdk';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { FEATURE, idsOf } from '../src/devices/ups.js';
import { OFFLINE_AFTER_FAILURES, SCENE_TRIGGERS } from '../src/monitor.js';
import { SNMP_TARGET, monitorWith, upsReading } from './helpers.js';

const manifest = JSON.parse(
  await readFile(new URL('../gladys-assistant-integration.json', import.meta.url), 'utf8'),
);
const keysOf = (list) => (list ?? []).map((entry) => entry.key);

const UPS_ID = (gladys) => idsOf(gladys, 'gb1234567890').device;

test('the first read publishes the device, its states and its local transport', async () => {
  const gladys = createFakeGladys();
  const { monitor, reader, changes } = monitorWith(gladys);
  reader.answers.set(SNMP_TARGET, [{ reading: upsReading() }]);
  await monitor.refresh();

  assert.equal(gladys.fake.discoveredDevices.length, 1);
  assert.equal(gladys.fake.discoveredDevices[0].external_id, UPS_ID(gladys));
  const ids = idsOf(gladys, 'gb1234567890');
  assert.equal(gladys.fake.lastState(ids.feature(FEATURE.BATTERY_CHARGE)), 100);
  assert.equal(gladys.fake.lastState(ids.feature(FEATURE.ON_BATTERY)), 0);
  assert.deepEqual(gladys.fake.transports.at(-1), {
    device_external_id: UPS_ID(gladys),
    transport: DEVICE_TRANSPORTS.LOCAL,
  });
  assert.equal(gladys.fake.sceneEvents.length, 0, 'the first read fires nothing');
  assert.equal(changes.length, 1, 'the widget is nudged');
});

test('an unchanged UPS publishes nothing again', async () => {
  const gladys = createFakeGladys();
  const { monitor, reader, changes } = monitorWith(gladys);
  reader.answers.set(SNMP_TARGET, [{ reading: upsReading() }]);
  await monitor.refresh();
  const requests = gladys.fake.requests.length;
  await monitor.refresh();
  assert.equal(gladys.fake.requests.length, requests, 'no state, device or transport re-sent');
  assert.equal(changes.length, 1);
});

test('a power cut fires power_outage, the return of the mains power_restored', async (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  const gladys = createFakeGladys();
  const { monitor, reader } = monitorWith(gladys);
  reader.answers.set(SNMP_TARGET, [{ reading: upsReading() }]);
  await monitor.refresh();

  reader.answers.set(SNMP_TARGET, [
    {
      reading: upsReading({ statusTokens: 'OB DISCHRG', batteryCharge: 96, runtimeSeconds: 2900 }),
    },
  ]);
  await monitor.refresh();
  await monitor.refresh();
  assert.deepEqual(gladys.fake.sceneEvents, [
    {
      key: SCENE_TRIGGERS.POWER_OUTAGE,
      data: {
        device: UPS_ID(gladys),
        ups_name: 'CyberPower PR1500ELCDRT2U',
        battery_charge: 96,
        runtime_minutes: 48,
      },
    },
  ]);
  const ids = idsOf(gladys, 'gb1234567890');
  assert.equal(gladys.fake.lastState(ids.feature(FEATURE.ON_BATTERY)), 1);

  t.mock.timers.tick(125_000);
  reader.answers.set(SNMP_TARGET, [
    { reading: upsReading({ statusTokens: 'OL CHRG', batteryCharge: 80 }) },
  ]);
  await monitor.refresh();
  assert.deepEqual(gladys.fake.sceneEvents.at(-1), {
    key: SCENE_TRIGGERS.POWER_RESTORED,
    data: {
      device: UPS_ID(gladys),
      ups_name: 'CyberPower PR1500ELCDRT2U',
      outage_seconds: 125,
      battery_charge: 80,
    },
  });
  assert.equal(gladys.fake.sceneEvents.length, 2);
});

test('a low battery fires battery_low once', async () => {
  const gladys = createFakeGladys();
  const { monitor, reader } = monitorWith(gladys);
  reader.answers.set(SNMP_TARGET, [{ reading: upsReading({ statusTokens: 'OB' }) }]);
  await monitor.refresh();
  reader.answers.set(SNMP_TARGET, [
    { reading: upsReading({ statusTokens: 'OB LB', batteryCharge: 9, runtimeSeconds: 100 }) },
  ]);
  await monitor.refresh();
  await monitor.refresh();
  assert.deepEqual(gladys.fake.sceneEvents, [
    {
      key: SCENE_TRIGGERS.BATTERY_LOW,
      data: {
        device: UPS_ID(gladys),
        ups_name: 'CyberPower PR1500ELCDRT2U',
        battery_charge: 9,
        runtime_minutes: 2,
      },
    },
  ]);
});

test('a UPS that stops answering turns unreachable after repeated failures, once', async () => {
  const gladys = createFakeGladys();
  const { monitor, reader } = monitorWith(gladys);
  reader.answers.set(SNMP_TARGET, [{ reading: upsReading() }]);
  await monitor.refresh();

  reader.answers.set(SNMP_TARGET, new Error('No SNMP answer'));
  for (let failure = 1; failure < OFFLINE_AFTER_FAILURES; failure += 1) {
    await monitor.refresh();
  }
  assert.equal(gladys.fake.sceneEvents.length, 0, 'one lost answer is not an outage');
  await monitor.refresh();
  await monitor.refresh();
  assert.deepEqual(gladys.fake.sceneEvents, [
    {
      key: SCENE_TRIGGERS.UPS_OFFLINE,
      data: { device: UPS_ID(gladys), ups_name: 'CyberPower PR1500ELCDRT2U' },
    },
  ]);
  assert.deepEqual(gladys.fake.transports.at(-1), {
    device_external_id: UPS_ID(gladys),
    transport: DEVICE_TRANSPORTS.UNREACHABLE,
  });
  assert.equal(monitor.list()[0].reachable, false);

  reader.answers.set(SNMP_TARGET, [{ reading: upsReading() }]);
  await monitor.refresh();
  assert.deepEqual(gladys.fake.transports.at(-1), {
    device_external_id: UPS_ID(gladys),
    transport: DEVICE_TRANSPORTS.LOCAL,
  });
  assert.equal(gladys.fake.sceneEvents.length, 1);
});

test('a created UPS unreachable since the start is found from its device params', async () => {
  const gladys = createFakeGladys({
    devices: [
      {
        name: 'Rack UPS',
        external_id: 'ext:test-integration:ups:192.0.2.10',
        params: [
          { name: 'PROTOCOL', value: 'snmp' },
          { name: 'HOST', value: '192.0.2.10' },
        ],
        features: [],
      },
    ],
  });
  await gladys.connect();
  const { monitor, reader } = monitorWith(gladys);
  reader.answers.set(SNMP_TARGET, new Error('No SNMP answer'));
  for (let failure = 0; failure < OFFLINE_AFTER_FAILURES; failure += 1) {
    await monitor.refresh();
  }
  assert.deepEqual(gladys.fake.transports.at(-1), {
    device_external_id: 'ext:test-integration:ups:192.0.2.10',
    transport: DEVICE_TRANSPORTS.UNREACHABLE,
  });
  assert.equal(gladys.fake.sceneEvents.length, 0, 'never read: no offline transition');
  assert.equal(gladys.fake.discoveredDevices.length, 0);
  await gladys.disconnect();
});

test('a NUT server serving several UPS gives one device each', async () => {
  const gladys = createFakeGladys();
  const { monitor, reader } = monitorWith(gladys, { protocol: 'nut', hosts: 'nas.lan' });
  reader.answers.set('nut://nas.lan:3493', [
    { upsName: 'rack', reading: upsReading({ serial: null }) },
    { upsName: 'desk', reading: upsReading({ serial: 'ABC', model: 'CP900' }) },
  ]);
  await monitor.refresh();
  assert.deepEqual(
    gladys.fake.discoveredDevices.map((device) => device.external_id),
    [idsOf(gladys, 'nas.lan-rack').device, idsOf(gladys, 'abc').device],
  );

  // The server no longer lists `desk`: it turns unreachable.
  reader.answers.set('nut://nas.lan:3493', [
    { upsName: 'rack', reading: upsReading({ serial: null }) },
  ]);
  for (let failure = 0; failure < OFFLINE_AFTER_FAILURES; failure += 1) {
    await monitor.refresh();
  }
  assert.equal(monitor.find(idsOf(gladys, 'abc').device).reachable, false);
});

test('a new configuration forgets the UPS no longer configured', async () => {
  const gladys = createFakeGladys();
  const { monitor, reader } = monitorWith(gladys);
  reader.answers.set(SNMP_TARGET, [{ reading: upsReading() }]);
  await monitor.refresh();
  monitor.setConfig({ ...monitor.config, hosts: '' });
  assert.equal(monitor.list().length, 0);
  await monitor.refresh();
  assert.deepEqual(gladys.fake.discoveredDevices, []);
});

test('the timer reads the UPS at the configured interval', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const gladys = createFakeGladys();
  const { monitor, reader } = monitorWith(gladys, { poll_frequency: 15 });
  reader.answers.set(SNMP_TARGET, [{ reading: upsReading() }]);
  let reads = 0;
  const read = reader.read;
  reader.read = (...args) => {
    reads += 1;
    return read(...args);
  };
  monitor.start();
  try {
    t.mock.timers.tick(14_000);
    assert.equal(reads, 0);
    t.mock.timers.tick(1_000);
    await monitor.inflight;
    assert.equal(reads, 1);
    t.mock.timers.tick(15_000);
    await monitor.inflight;
    assert.equal(reads, 2);
  } finally {
    monitor.stop();
  }
});

test('concurrent refreshes share the same read', async () => {
  const gladys = createFakeGladys();
  const { monitor, reader } = monitorWith(gladys);
  reader.answers.set(SNMP_TARGET, [{ reading: upsReading() }]);
  let reads = 0;
  const read = reader.read;
  reader.read = (...args) => {
    reads += 1;
    return read(...args);
  };
  await Promise.all([monitor.refresh(), monitor.refresh(), monitor.refresh()]);
  assert.equal(reads, 1);
});

test('every scene event only carries keys its trigger declares', async (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  const gladys = createFakeGladys();
  const { monitor, reader } = monitorWith(gladys);
  const steps = [
    upsReading(),
    upsReading({ statusTokens: 'OB' }),
    upsReading({ statusTokens: 'OB LB' }),
    upsReading({ statusTokens: 'OL' }),
  ];
  for (const reading of steps) {
    reader.answers.set(SNMP_TARGET, [{ reading }]);
    await monitor.refresh();
  }
  reader.answers.set(SNMP_TARGET, new Error('down'));
  for (let failure = 0; failure < OFFLINE_AFTER_FAILURES; failure += 1) {
    await monitor.refresh();
  }
  const fired = new Set(gladys.fake.sceneEvents.map((event) => event.key));
  assert.deepEqual([...fired].sort(), Object.values(SCENE_TRIGGERS).sort(), 'all triggers fired');
  for (const { key, data } of gladys.fake.sceneEvents) {
    const trigger = manifest.scene_triggers.find((entry) => entry.key === key);
    const declared = [...keysOf(trigger.fields), ...keysOf(trigger.variables)];
    for (const [name, value] of Object.entries(data)) {
      assert.ok(declared.includes(name), `${key}: data.${name} is not declared`);
      assert.ok(value === null || typeof value !== 'object', `${key}: data.${name} not primitive`);
    }
    assert.equal(
      data.device,
      UPS_ID(gladys),
      'a "source": "devices" filter stores the external id',
    );
  }
});

test('a refresh asked after a new configuration reads the new targets', async () => {
  const gladys = createFakeGladys();
  const { monitor, reader } = monitorWith(gladys);
  reader.answers.set(SNMP_TARGET, [{ reading: upsReading() }]);
  reader.answers.set('snmp://192.0.2.11:161', [{ reading: upsReading({ serial: 'NEW' }) }]);
  const stale = monitor.refresh();
  monitor.setConfig({ ...monitor.config, hosts: '192.0.2.11' });
  const fresh = monitor.refresh();
  assert.notEqual(stale, fresh);
  await Promise.all([stale, fresh]);
  assert.deepEqual(
    monitor.list().map((entry) => entry.target.key),
    ['snmp://192.0.2.11:161'],
    'the stale read did not bring the old target back',
  );
  assert.deepEqual(
    gladys.fake.discoveredDevices.map((device) => device.external_id),
    [idsOf(gladys, 'new').device],
  );
});

test('a target that keeps failing is logged once, then once again when it comes back', async () => {
  const gladys = createFakeGladys();
  const { monitor, reader } = monitorWith(gladys);
  const warnings = [];
  monitor.logger = { ...monitor.logger, warn: (message) => warnings.push(message) };
  reader.answers.set(SNMP_TARGET, new Error('No SNMP answer'));
  for (let i = 0; i < 5; i += 1) {
    await monitor.refresh();
  }
  assert.equal(warnings.length, 1);
  reader.answers.set(SNMP_TARGET, [{ reading: upsReading() }]);
  await monitor.refresh();
  reader.answers.set(SNMP_TARGET, new Error('No SNMP answer'));
  await monitor.refresh();
  assert.equal(warnings.length, 2);
});
