import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { SCENE_ACTIONS } from '../src/scenes.js';
import { idsOf } from '../src/devices/ups.js';
import { MANIFEST_ACTIONS } from '../src/actions.js';
import { SNMP_TARGET, monitorWith, upsReading } from './helpers.js';

const manifest = JSON.parse(
  await readFile(new URL('../gladys-assistant-integration.json', import.meta.url), 'utf8'),
);
const declaredOutputs = (key) =>
  manifest.scene_actions.find((entry) => entry.key === key).outputs.map((output) => output.key);

function assertDeclared(key, outputs) {
  for (const name of Object.keys(outputs)) {
    assert.ok(declaredOutputs(key).includes(name), `${key}: output "${name}" is not declared`);
  }
}

async function readyMonitor(reading = upsReading()) {
  const gladys = createFakeGladys();
  const context = monitorWith(gladys, { snmp_write_community: 'private' });
  context.reader.answers.set(SNMP_TARGET, [{ reading }]);
  await context.monitor.refresh();
  return { gladys, ...context, device: idsOf(gladys, 'gb1234567890').device };
}

test('refresh_ups reads the UPS and outputs its state', async () => {
  const { gladys, monitor, reader, device } = await readyMonitor();
  reader.answers.set(SNMP_TARGET, [
    { reading: upsReading({ statusTokens: 'OB', batteryCharge: 91, runtimeSeconds: 1800 }) },
  ]);
  const outputs = await SCENE_ACTIONS.refresh_ups(gladys, { fields: { device }, monitor });
  assert.deepEqual(outputs, {
    reachable: true,
    on_battery: true,
    status: 'On battery',
    battery_charge: 91,
    runtime_minutes: 30,
  });
  assertDeclared('refresh_ups', outputs);
});

test('refresh_ups without a device outputs the first UPS, and says when it does not answer', async () => {
  const { gladys, monitor, reader } = await readyMonitor();
  reader.answers.set(SNMP_TARGET, new Error('No SNMP answer'));
  const outputs = await SCENE_ACTIONS.refresh_ups(gladys, { fields: {}, monitor });
  assert.equal(outputs.reachable, false);
  assertDeclared('refresh_ups', outputs);
  await assert.rejects(
    SCENE_ACTIONS.refresh_ups(gladys, {
      fields: { device: 'ext:test-integration:ups:nope' },
      monitor,
    }),
    /Unknown UPS/,
  );
});

test('battery_test and mute_alarm run the command and output the result', async () => {
  const { gladys, monitor, reader, device } = await readyMonitor();
  const started = await SCENE_ACTIONS.battery_test(gladys, { fields: { device }, monitor });
  const muted = await SCENE_ACTIONS.mute_alarm(gladys, { fields: { device }, monitor });
  assert.deepEqual(started, { started: true });
  assert.deepEqual(muted, { muted: true });
  assertDeclared('battery_test', started);
  assertDeclared('mute_alarm', muted);
  assert.deepEqual(
    reader.commands.map((command) => command.command),
    ['battery_test', 'mute_alarm'],
  );
  assert.equal(gladys.fake.sceneEvents.length, 0, 'an action never fires a trigger');
});

test('a refused command is an output, not a failure of the scene', async () => {
  const { gladys, monitor, reader, device } = await readyMonitor();
  reader.commandError = new Error('SNMP SET refused: notWritable');
  assert.deepEqual(await SCENE_ACTIONS.battery_test(gladys, { fields: { device }, monitor }), {
    started: false,
  });
  assert.deepEqual(
    await SCENE_ACTIONS.mute_alarm(gladys, { fields: { device: 'unknown' }, monitor }),
    { muted: false },
  );
});

test('the test_connection action lists what answered, in four languages', async () => {
  const gladys = createFakeGladys();
  const { monitor, reader } = monitorWith(gladys, { hosts: '192.0.2.10, 192.0.2.11, bad host!' });
  reader.answers.set(SNMP_TARGET, [{ reading: upsReading({ batteryCharge: 87 }) }]);
  reader.answers.set('snmp://192.0.2.11:161', new Error('No SNMP answer'));
  const message = await MANIFEST_ACTIONS.test_connection(gladys, { fields: {}, monitor });
  assert.deepEqual(Object.keys(message), ['en', 'fr', 'de', 'es']);
  assert.match(message.en, /1 UPS read\. CyberPower PR1500ELCDRT2U: on mains, 87 %/);
  assert.match(message.en, /No answer from: 192\.0\.2\.11:161/);
  assert.match(message.en, /Invalid addresses: host!/);
  assert.match(message.fr, /sur secteur, 87 %/);
});

test('the test_connection action asks for an address when there is none', async () => {
  const gladys = createFakeGladys();
  const { monitor } = monitorWith(gladys, { hosts: '' });
  const message = await MANIFEST_ACTIONS.test_connection(gladys, { fields: {}, monitor });
  assert.match(message.en, /Enter the address/);
  assert.ok(message.de && message.es);
});
