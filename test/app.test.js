// -----------------------------------------------------------------------------
// End to end: the real handlers (src/app.js) on the SDK's fake Gladys, the
// real readers and protocol codecs on an in-memory SNMP agent and NUT server.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEVICE_TRANSPORTS } from '@gladysassistant/integration-sdk';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { registerHandlers } from '../src/app.js';
import { createReader } from '../src/ups/reader.js';
import { createSnmpSession } from '../src/protocols/snmp.js';
import { createNutClient } from '../src/protocols/nut.js';
import { FEATURE, idsOf } from '../src/devices/ups.js';
import { UPS_STATUS_WIDGET } from '../src/widgets.js';
import {
  createFakeAgent,
  createFakeNutServer,
  cyberpowerCardValues,
  cyberpowerNutVars,
} from './fakes.js';

const CPS_OUTPUT_STATUS = '1.3.6.1.4.1.3808.1.1.1.4.1.1.0';

async function startWithSnmp(config) {
  const agent = createFakeAgent({
    values: cyberpowerCardValues(),
    writable: ['1.3.6.1.4.1.3808.1.1.1.7.2.2.0'],
  });
  const reader = createReader({
    createSnmp: (options) => createSnmpSession({ ...options, transport: agent.transport }),
  });
  const gladys = createFakeGladys({ config });
  const monitor = registerHandlers(gladys, { reader });
  await gladys.connect();
  return { gladys, monitor, agent };
}

test('on connection, the UPS of the configuration are read and published', async (t) => {
  const { gladys, monitor } = await startWithSnmp({ protocol: 'snmp', hosts: '192.0.2.10' });
  t.after(() => gladys.fake.shutdown());
  const ids = idsOf(gladys, 'gb1234567890');
  assert.equal(gladys.fake.discoveredDevices.length, 1);
  assert.equal(gladys.fake.discoveredDevices[0].name, 'CyberPower PR1500ELCDRT2U');
  assert.equal(gladys.fake.lastState(ids.feature(FEATURE.BATTERY_CHARGE)), 97);
  assert.equal(gladys.fake.lastState(ids.feature(FEATURE.RUNTIME)), 52);
  assert.deepEqual(gladys.fake.transports.at(-1), {
    device_external_id: ids.device,
    transport: DEVICE_TRANSPORTS.LOCAL,
  });
  assert.equal(gladys.fake.connectionStatus.connected, true);
  assert.ok(monitor.timer, 'the poll timer runs');
  assert.ok(gladys.fake.widgetRefreshes.includes(UPS_STATUS_WIDGET));
});

test('a power cut seen by the card reaches the scenes', async (t) => {
  const { gladys, monitor, agent } = await startWithSnmp({ protocol: 'snmp', hosts: '192.0.2.10' });
  t.after(() => gladys.fake.shutdown());
  agent.values[CPS_OUTPUT_STATUS] = { type: 'integer', value: 3 };
  await monitor.refresh();
  assert.equal(gladys.fake.sceneEvents.at(-1).key, 'power_outage');
  assert.equal(gladys.fake.lastState(idsOf(gladys, 'gb1234567890').feature(FEATURE.ON_BATTERY)), 1);
});

test('the scene actions, widget and manifest action are wired', async (t) => {
  const { gladys, agent } = await startWithSnmp({
    protocol: 'snmp',
    hosts: '192.0.2.10',
    snmp_write_community: 'private',
  });
  t.after(() => gladys.fake.shutdown());
  const device = idsOf(gladys, 'gb1234567890').device;

  const test = await gladys.fake.sceneAction('battery_test', { device });
  assert.deepEqual(test, { success: true, data: { outputs: { started: true } } });
  assert.equal(agent.sets.length, 1);

  const widget = await gladys.fake.widgetGet(UPS_STATUS_WIDGET, { settings: { device } });
  assert.equal(widget.success, true);
  assert.ok(widget.data.content.components.length > 0);

  const toast = await gladys.fake.widgetAction(UPS_STATUS_WIDGET, 'refresh', { device }, {});
  assert.equal(toast.data.message.en, 'UPS read again.');

  const report = await gladys.fake.action('test_connection', {});
  assert.match(report.data.message.en, /^1 UPS read\./);
});

test('a new configuration is applied at once', async (t) => {
  const { gladys } = await startWithSnmp({ protocol: 'snmp', hosts: '' });
  t.after(() => gladys.fake.shutdown());
  assert.equal(gladys.fake.connectionStatus.connected, false);
  assert.equal(gladys.fake.discoveredDevices.length, 0);

  await gladys.fake.configUpdated({ protocol: 'snmp', hosts: '192.0.2.10' });
  assert.equal(gladys.fake.discoveredDevices.length, 1);
  assert.equal(gladys.fake.connectionStatus.connected, true);
});

test('a NUT server is read through the same handlers', async (t) => {
  const server = createFakeNutServer({ ups: { cp1500: { vars: cyberpowerNutVars() } } });
  const reader = createReader({
    createNut: (options) => createNutClient({ ...options, connect: server.connect }),
  });
  const gladys = createFakeGladys({ config: { protocol: 'nut', hosts: 'nas.lan' } });
  registerHandlers(gladys, { reader });
  await gladys.connect();
  t.after(() => gladys.fake.shutdown());
  const [device] = gladys.fake.discoveredDevices;
  assert.equal(device.name, 'CPS CP1500EPFCLCD');
  assert.deepEqual(device.params, [
    { name: 'PROTOCOL', value: 'nut' },
    { name: 'HOST', value: 'nas.lan' },
    { name: 'UPS_NAME', value: 'cp1500' },
  ]);
});

test('a scan request reads the UPS and publishes them again', async (t) => {
  const { gladys } = await startWithSnmp({ protocol: 'snmp', hosts: '192.0.2.10' });
  t.after(() => gladys.fake.shutdown());
  const before = gladys.fake.requests.filter((r) => r.path.includes('discover')).length;
  await gladys.fake.scanRequest();
  const after = gladys.fake.requests.filter((r) => r.path.includes('discover')).length;
  assert.equal(after, before + 1);
});

test('the shutdown stops the poll timer', async () => {
  const { gladys, monitor } = await startWithSnmp({ protocol: 'snmp', hosts: '192.0.2.10' });
  await gladys.fake.shutdown();
  assert.equal(monitor.timer, null);
});
