import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import {
  DEVICE_TYPE,
  FEATURE,
  FEATURES,
  availableFeatureKeys,
  buildDevice,
  deviceName,
  platformIdOf,
  statesOf,
} from '../src/devices/ups.js';
import { makeReading } from '../src/ups/reading.js';
import { upsReading } from './helpers.js';

const TARGET = { key: 'snmp://192.0.2.10:161', protocol: 'snmp', host: '192.0.2.10', port: 161 };

function entryOf(reading, { target = TARGET, upsName = null } = {}) {
  return {
    target,
    upsName,
    reading,
    platformId: platformIdOf(target, upsName, reading),
    featureKeys: new Set(availableFeatureKeys(reading)),
  };
}

test('the external id is built from the serial number, stable whatever the address', () => {
  const gladys = createFakeGladys();
  const reading = upsReading({ serial: ' GB 1234/567890 ' });
  const here = entryOf(reading);
  const elsewhere = entryOf(reading, { target: { ...TARGET, host: '10.0.0.9' } });
  assert.equal(here.platformId, 'gb-1234-567890');
  assert.equal(buildDevice(gladys, here).external_id, buildDevice(gladys, elsewhere).external_id);
  assert.equal(
    buildDevice(gladys, here).external_id,
    gladys.externalIds(DEVICE_TYPE, 'gb-1234-567890').device,
  );
});

test('a UPS without a serial number is identified by its address (and NUT name)', () => {
  const reading = upsReading({ serial: null });
  assert.equal(platformIdOf(TARGET, null, reading), '192.0.2.10');
  assert.equal(
    platformIdOf({ ...TARGET, protocol: 'nut', host: 'NAS.lan' }, 'Office_UPS', reading),
    'nas.lan-office_ups',
  );
});

test('Gladys accepts the discovery payload, every feature carrying its NOT NULL columns', async () => {
  const gladys = createFakeGladys();
  const device = buildDevice(gladys, entryOf(upsReading()));
  await gladys.publishDiscoveredDevices([device]);
  assert.equal(gladys.fake.discoveredDevices.length, 1);
  for (const feature of device.features) {
    const where = `${device.name} / ${feature.name}`;
    assert.ok(typeof feature.name === 'string' && feature.name.length > 0, `${where}: name`);
    assert.ok(Number.isFinite(feature.min), `${where}: min`);
    assert.ok(Number.isFinite(feature.max), `${where}: max`);
    assert.ok(feature.min <= feature.max, `${where}: min <= max`);
    assert.equal(feature.read_only, true, `${where}: a UPS feature is a measurement`);
    assert.equal(feature.has_feedback, false, `${where}: has_feedback`);
  }
  assert.equal(device.should_poll, false, 'the monitor reads the UPS on its own timer');
  assert.equal(device.poll_frequency, undefined);
});

test('a full reading publishes every feature, a small USB UPS only what it measures', () => {
  const gladys = createFakeGladys();
  const full = buildDevice(gladys, entryOf(upsReading()));
  assert.equal(full.features.length, FEATURES.length);
  assert.equal(full.name, 'CyberPower PR1500ELCDRT2U');

  const small = buildDevice(
    gladys,
    entryOf(makeReading({ model: 'Ellipse ECO 650', statusTokens: 'OL', batteryCharge: 100 })),
  );
  const keys = small.features.map((feature) => feature.external_id.split(':').pop());
  assert.deepEqual(keys, [
    FEATURE.ON_BATTERY,
    FEATURE.BATTERY_CHARGE,
    FEATURE.BATTERY_LOW,
    FEATURE.STATUS,
  ]);
  assert.equal(small.name, 'Ellipse ECO 650');
});

test('the device name does not repeat the manufacturer, and falls back to the address', () => {
  assert.equal(
    deviceName(entryOf(makeReading({ manufacturer: 'Eaton', model: 'Eaton 5PX 1500' }))),
    'Eaton 5PX 1500',
  );
  assert.equal(deviceName(entryOf(makeReading({}))), 'UPS 192.0.2.10');
  assert.equal(deviceName(entryOf(makeReading({}), { upsName: 'rack' })), 'UPS rack');
});

test('the device params tell the monitor where the UPS is', () => {
  const gladys = createFakeGladys();
  const nutTarget = { key: 'nut://nas:3493', protocol: 'nut', host: 'nas', port: 3493 };
  const device = buildDevice(gladys, entryOf(upsReading(), { target: nutTarget, upsName: 'rack' }));
  assert.deepEqual(device.params, [
    { name: 'PROTOCOL', value: 'nut' },
    { name: 'HOST', value: 'nas' },
    { name: 'UPS_NAME', value: 'rack' },
  ]);
});

test('the states of a reading are accepted by Gladys', async () => {
  const gladys = createFakeGladys();
  const entry = entryOf(
    upsReading({ statusTokens: 'OB LB', batteryCharge: 12.4, runtimeSeconds: 95 }),
  );
  const states = statesOf(gladys, entry);
  await gladys.publishStates(states);
  const ids = gladys.externalIds(DEVICE_TYPE, entry.platformId);
  assert.equal(gladys.fake.lastState(ids.feature(FEATURE.ON_BATTERY)), 1);
  assert.equal(gladys.fake.lastState(ids.feature(FEATURE.BATTERY_LOW)), 1);
  assert.equal(gladys.fake.lastState(ids.feature(FEATURE.BATTERY_CHARGE)), 12);
  assert.equal(gladys.fake.lastState(ids.feature(FEATURE.RUNTIME)), 2, 'minutes');
  const status = states.find(
    (state) => state.device_feature_external_id === ids.feature(FEATURE.STATUS),
  );
  assert.equal(status.text, 'On battery, low battery');
});
