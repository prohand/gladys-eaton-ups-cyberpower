import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateWidgetContent } from '@gladysassistant/integration-sdk';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { UPS_STATUS_WIDGET, WIDGETS, refreshWidgets } from '../src/widgets.js';
import { idsOf } from '../src/devices/ups.js';
import { OFFLINE_AFTER_FAILURES } from '../src/monitor.js';
import { SNMP_TARGET, monitorWith, upsReading } from './helpers.js';

const widget = WIDGETS[UPS_STATUS_WIDGET];

async function setup(reading = upsReading()) {
  const gladys = createFakeGladys();
  const context = monitorWith(gladys, { snmp_write_community: 'private' });
  context.reader.answers.set(SNMP_TARGET, [{ reading }]);
  await context.monitor.refresh();
  const get = (settings = {}) =>
    widget.get(gladys, { settings, language: 'en', units: 'metric', monitor: context.monitor });
  return { gladys, ...context, get, device: idsOf(gladys, 'gb1234567890').device };
}

const statusValue = (content, label) =>
  content.components
    .find((component) => component.type === 'status')
    .items.find((item) => item.label.en === label);

test('the ups_status content is rendered exactly as sent', async () => {
  const { get } = await setup();
  assert.deepEqual(validateWidgetContent(await get()), []);
});

test('the live tiles reference features the integration publishes', async () => {
  const { gladys, get } = await setup();
  const published = new Set(
    gladys.fake.discoveredDevices.flatMap((device) => device.features.map((f) => f.external_id)),
  );
  const tiles = (await get()).components.filter((component) => component.device_feature);
  assert.equal(tiles.length, 4);
  for (const tile of tiles) {
    assert.ok(published.has(tile.device_feature), `unknown feature ${tile.device_feature}`);
  }
});

test('an outage shows in red, a low battery in orange', async () => {
  const { get } = await setup(upsReading({ statusTokens: 'OB LB' }));
  const content = await get();
  assert.deepEqual(validateWidgetContent(content), []);
  assert.equal(statusValue(content, 'Power source').value.en, 'On battery');
  assert.equal(statusValue(content, 'Power source').color, 'danger');
  assert.equal(statusValue(content, 'Battery').color, 'warning');
});

test('an unreachable UPS and the empty state are valid contents too', async () => {
  const { get, reader, monitor } = await setup();
  reader.answers.set(SNMP_TARGET, new Error('down'));
  for (let failure = 0; failure < OFFLINE_AFTER_FAILURES; failure += 1) {
    await monitor.refresh();
  }
  const unreachable = await get();
  assert.deepEqual(validateWidgetContent(unreachable), []);
  assert.equal(statusValue(unreachable, 'Connection').value.en, 'Unreachable');

  const empty = await get({ device: 'ext:test-integration:ups:unknown' });
  assert.deepEqual(validateWidgetContent(empty), []);
  assert.equal(empty.components[0].type, 'text');
});

test('the chosen UPS is shown, every text in four languages', async () => {
  const { get, device } = await setup();
  const content = await get({ device });
  const texts = content.components.flatMap((component) => [
    component.label,
    ...(component.items ?? []).flatMap((item) => [item.label, item.value]),
  ]);
  for (const text of texts.filter((value) => value && typeof value === 'object')) {
    assert.deepEqual(Object.keys(text), ['en', 'fr', 'de', 'es']);
  }
});

test('every button action is handled and answers a short toast', async () => {
  const { gladys, get, monitor, reader } = await setup();
  const buttons = (await get()).components.filter((component) => component.type === 'button');
  assert.deepEqual(
    buttons.map((button) => button.action.key),
    ['refresh', 'battery_test', 'mute_alarm'],
  );
  for (const { action } of buttons) {
    const message = await widget.action(gladys, {
      actionKey: action.key,
      params: action.params,
      settings: {},
      monitor,
    });
    assert.ok(message.en && message.fr && message.de && message.es);
    assert.ok(message.en.length <= 200, 'toasts are capped at 200 characters');
  }
  assert.deepEqual(
    reader.commands.map((command) => command.command),
    ['battery_test', 'mute_alarm'],
  );
});

test('a command without credentials explains what to configure', async () => {
  const { gladys, monitor, device } = await setup();
  monitor.setConfig({ ...monitor.config, snmp_write_community: '' });
  monitor.reader.command = async () => {
    const { CommandUnavailableError } = await import('../src/ups/reader.js');
    throw new CommandUnavailableError('missing', 'snmp_write_community');
  };
  const message = await widget.action(gladys, {
    actionKey: 'battery_test',
    params: { device },
    settings: {},
    monitor,
  });
  assert.match(message.en, /write community/);
});

test('an unknown widget action fails, so the user sees the error', async () => {
  const { gladys, monitor } = await setup();
  await assert.rejects(
    widget.action(gladys, { actionKey: 'unknown', params: {}, settings: {}, monitor }),
    /Unknown widget action/,
  );
});

test('refreshWidgets nudges every widget', () => {
  const fresh = createFakeGladys();
  refreshWidgets(fresh);
  assert.deepEqual(fresh.fake.widgetRefreshes, Object.keys(WIDGETS));
});
