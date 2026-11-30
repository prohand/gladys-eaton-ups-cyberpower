import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSnmpSession } from '../src/protocols/snmp.js';
import { createNutClient } from '../src/protocols/nut.js';
import { CommandUnavailableError, UPS_COMMANDS, createReader } from '../src/ups/reader.js';
import {
  UPS_STATUS,
  readingFromNutVars,
  statusFromTokens,
  statusText,
} from '../src/ups/reading.js';
import { parseTargets } from '../src/ups/targets.js';
import { normalizeConfig } from '../src/config.js';
import {
  createFakeAgent,
  createFakeNutServer,
  cyberpowerCardValues,
  cyberpowerNutVars,
  eatonCardValues,
} from './fakes.js';

const snmpConfig = (overrides = {}) =>
  normalizeConfig({ protocol: 'snmp', hosts: '192.0.2.10', ...overrides });
const nutConfig = (overrides = {}) =>
  normalizeConfig({ protocol: 'nut', hosts: 'nas.lan', ...overrides });

function snmpReader(agent) {
  return createReader({
    createSnmp: (options) => createSnmpSession({ ...options, transport: agent.transport }),
  });
}

function nutReader(server) {
  return createReader({
    createNut: (options) => createNutClient({ ...options, connect: server.connect }),
  });
}

// --- Targets -----------------------------------------------------------------

test('targets: addresses, ports and NUT UPS names are parsed', () => {
  const { targets, invalid } = parseTargets(
    normalizeConfig({
      protocol: 'nut',
      hosts: 'nas.lan, eaton@192.168.1.5:3500;[fe80::1]:3493 bad@ ,',
    }),
  );
  assert.deepEqual(
    targets.map(({ key, host, port, upsName }) => ({ key, host, port, upsName })),
    [
      { key: 'nut://nas.lan:3493', host: 'nas.lan', port: 3493, upsName: undefined },
      { key: 'nut://eaton@192.168.1.5:3500', host: '192.168.1.5', port: 3500, upsName: 'eaton' },
      { key: 'nut://[fe80::1]:3493', host: 'fe80::1', port: 3493, upsName: undefined },
    ],
  );
  assert.deepEqual(invalid, ['bad@']);
});

test('targets: SNMP defaults to port 161, refuses junk and duplicates', () => {
  const { targets, invalid } = parseTargets(
    snmpConfig({ hosts: '192.0.2.10 192.0.2.10:161 ups.lan:99999 not_a_host! 10.0.0.2:1161' }),
  );
  assert.deepEqual(
    targets.map((target) => target.key),
    ['snmp://192.0.2.10:161', 'snmp://10.0.0.2:1161'],
  );
  assert.deepEqual(invalid, ['ups.lan:99999', 'not_a_host!']);
});

// --- Status ------------------------------------------------------------------

test('NUT status tokens become the reading flags', () => {
  assert.deepEqual(statusFromTokens('OL CHRG'), {
    status: UPS_STATUS.ONLINE,
    onBattery: false,
    batteryLow: false,
    replaceBattery: false,
    overload: false,
    charging: true,
  });
  const outage = statusFromTokens('OB DISCHRG LB');
  assert.equal(outage.status, UPS_STATUS.ON_BATTERY);
  assert.equal(outage.onBattery, true);
  assert.equal(outage.batteryLow, true);
  assert.equal(statusFromTokens(['OL BYPASS', '']).status, UPS_STATUS.BYPASS);
  assert.equal(statusFromTokens('').status, UPS_STATUS.UNKNOWN);
  assert.equal(
    statusText(statusFromTokens('OB LB RB')),
    'On battery, low battery, replace battery',
  );
});

// --- SNMP readings -----------------------------------------------------------

test('a CyberPower RMCARD is read through the CyberPower MIB', async () => {
  const agent = createFakeAgent({ values: cyberpowerCardValues() });
  const reader = snmpReader(agent);
  const [target] = parseTargets(snmpConfig()).targets;
  const [{ upsName, vendor, reading }] = await reader.read(target, snmpConfig());
  assert.equal(upsName, null);
  assert.equal(vendor, 'cyberpower');
  assert.equal(reading.manufacturer, 'CyberPower');
  assert.equal(reading.model, 'PR1500ELCDRT2U');
  assert.equal(reading.serial, 'GB1234567890');
  assert.equal(reading.status, UPS_STATUS.ONLINE);
  assert.equal(reading.batteryCharge, 97);
  assert.equal(reading.runtimeSeconds, 3120, 'TimeTicks are hundredths of a second');
  assert.equal(reading.batteryVoltage, 27.2);
  assert.equal(reading.inputVoltage, 231.2);
  assert.equal(reading.inputFrequency, 50);
  assert.equal(reading.outputVoltage, 230);
  assert.equal(reading.load, 18);
  assert.equal(reading.outputPower, 240);
  assert.equal(reading.batteryTemperature, 24);
  assert.equal(reading.batteryLow, false);
  assert.equal(reading.replaceBattery, false);
});

test('a CyberPower card on battery with a battery to replace', async () => {
  const values = cyberpowerCardValues();
  values['1.3.6.1.4.1.3808.1.1.1.4.1.1.0'].value = 3; // onBattery
  values['1.3.6.1.4.1.3808.1.1.1.2.1.1.0'].value = 3; // batteryLow
  values['1.3.6.1.4.1.3808.1.1.1.2.2.5.0'].value = 2; // batteryNeedsReplacing
  const reader = snmpReader(createFakeAgent({ values }));
  const [target] = parseTargets(snmpConfig()).targets;
  const [{ reading }] = await reader.read(target, snmpConfig());
  assert.equal(reading.status, UPS_STATUS.ON_BATTERY);
  assert.equal(reading.onBattery, true);
  assert.equal(reading.batteryLow, true);
  assert.equal(reading.replaceBattery, true);
});

test('an Eaton card is read through XUPS, the IETF MIB filling the gaps (SNMP v1)', async () => {
  const agent = createFakeAgent({ values: eatonCardValues() });
  const reader = snmpReader(agent);
  const config = snmpConfig({ snmp_version: 'v1' });
  const [target] = parseTargets(config).targets;
  const [{ vendor, reading }] = await reader.read(target, config);
  assert.equal(vendor, 'eaton');
  assert.equal(reading.manufacturer, 'EATON');
  assert.equal(reading.model, 'Eaton 5PX 1500');
  assert.equal(reading.serial, null, 'Eaton cards report no serial: the address identifies it');
  assert.equal(reading.runtimeSeconds, 2400);
  assert.equal(reading.batteryCharge, 100);
  assert.equal(reading.inputFrequency, 49.9);
  assert.equal(reading.inputVoltage, 229);
  assert.equal(reading.outputPower, 310);
  assert.equal(reading.batteryTemperature, 26, 'from the IETF MIB');
  assert.equal(reading.status, UPS_STATUS.ONLINE);

  // The OIDs the card does not know are skipped from the next read on: no
  // more noSuchName round-trips.
  const before = agent.requests.length;
  await reader.read(target, config);
  const second = agent.requests.slice(before);
  assert.ok(second.every((request) => request.errorStatus === 0));
  assert.equal(second.length, 2, 'two batches of OIDs, no retry');
});

test('a generic UPS-MIB card is read through the IETF MIB only', async () => {
  const values = {
    '1.3.6.1.2.1.1.2.0': { type: 'oid', value: '1.3.6.1.4.1.8072.3.2.10' },
    '1.3.6.1.2.1.33.1.1.1.0': { type: 'string', value: 'ACME' },
    '1.3.6.1.2.1.33.1.1.2.0': { type: 'string', value: 'Smart 1000' },
    '1.3.6.1.2.1.33.1.2.1.0': { type: 'integer', value: 3 },
    '1.3.6.1.2.1.33.1.2.3.0': { type: 'integer', value: 4 },
    '1.3.6.1.2.1.33.1.2.4.0': { type: 'integer', value: 18 },
    '1.3.6.1.2.1.33.1.4.1.0': { type: 'integer', value: 5 },
  };
  const reader = snmpReader(createFakeAgent({ values }));
  const config = snmpConfig({ snmp_version: 'v2c' });
  const [target] = parseTargets(config).targets;
  const [{ vendor, reading }] = await reader.read(target, config);
  assert.equal(vendor, 'generic');
  assert.equal(reading.manufacturer, 'ACME');
  assert.equal(reading.runtimeSeconds, 240, 'upsEstimatedMinutesRemaining is in minutes');
  assert.equal(reading.status, UPS_STATUS.ON_BATTERY);
  assert.equal(reading.batteryLow, true);
  assert.equal(reading.inputVoltage, null);
});

test('a card without any UPS MIB is an error, a silent one a timeout', async () => {
  const agent = createFakeAgent({
    values: { '1.3.6.1.2.1.1.2.0': { type: 'oid', value: '1.3.6.1.4.1.9.1.1' } },
  });
  const reader = snmpReader(agent);
  const [target] = parseTargets(snmpConfig()).targets;
  await assert.rejects(reader.read(target, snmpConfig()), /no UPS MIB/);

  const wrongCommunity = snmpReader(createFakeAgent({ values: cyberpowerCardValues() }));
  await assert.rejects(
    wrongCommunity.read(target, snmpConfig({ snmp_community: 'secret' })),
    (err) => err.timeout === true,
  );
});

// --- NUT readings ------------------------------------------------------------

test('NUT variables become a reading', () => {
  const reading = readingFromNutVars(cyberpowerNutVars());
  assert.equal(reading.manufacturer, 'CPS');
  assert.equal(reading.model, 'CP1500EPFCLCD');
  assert.equal(reading.serial, 'CRMKV2000123');
  assert.equal(reading.status, UPS_STATUS.ONLINE);
  assert.equal(reading.batteryCharge, 100);
  assert.equal(reading.runtimeSeconds, 2310);
  assert.equal(reading.load, 12);
  assert.equal(reading.outputPower, null, 'no measured power: none is invented');
  assert.equal(reading.batteryTemperature, null);
});

test('a NUT server is read whole, or one named UPS of it', async () => {
  const server = createFakeNutServer({
    ups: {
      cp1500: { vars: cyberpowerNutVars() },
      ellipse: { vars: { 'ups.status': 'OB', 'battery.charge': '64' } },
    },
  });
  const reader = nutReader(server);
  const config = nutConfig({ hosts: 'nas.lan, ellipse@nas.lan' });
  const [all, one] = parseTargets(config).targets;
  const readings = await reader.read(all, config);
  assert.deepEqual(
    readings.map(({ upsName }) => upsName),
    ['cp1500', 'ellipse'],
  );
  const [ellipse] = await reader.read(one, config);
  assert.equal(ellipse.upsName, 'ellipse');
  assert.equal(ellipse.reading.onBattery, true);
  assert.equal(ellipse.reading.batteryCharge, 64);
});

// --- Commands ----------------------------------------------------------------

test('SNMP commands use the vendor MIB with the write community', async () => {
  const agent = createFakeAgent({
    values: cyberpowerCardValues(),
    writable: ['1.3.6.1.4.1.3808.1.1.1.7.2.2.0', '1.3.6.1.2.1.33.1.9.8.0'],
  });
  const reader = snmpReader(agent);
  const config = snmpConfig({ snmp_write_community: 'private' });
  const [target] = parseTargets(config).targets;
  await reader.command(target, null, UPS_COMMANDS.BATTERY_TEST, config);
  await reader.command(target, null, UPS_COMMANDS.MUTE_ALARM, config);
  assert.deepEqual(agent.sets, [
    { oid: '1.3.6.1.4.1.3808.1.1.1.7.2.2.0', type: 'integer', value: 2 },
    { oid: '1.3.6.1.2.1.33.1.9.8.0', type: 'integer', value: 3 },
  ]);
});

test('an Eaton battery test falls back to the IETF test when XUPS refuses it', async () => {
  const agent = createFakeAgent({
    values: eatonCardValues(),
    writable: ['1.3.6.1.2.1.33.1.7.1.0'],
  });
  const reader = snmpReader(agent);
  const config = snmpConfig({ snmp_write_community: 'private' });
  const [target] = parseTargets(config).targets;
  await reader.command(target, null, UPS_COMMANDS.BATTERY_TEST, config);
  assert.deepEqual(agent.sets, [
    { oid: '1.3.6.1.2.1.33.1.7.1.0', type: 'oid', value: '1.3.6.1.2.1.33.1.7.7.2' },
  ]);
});

test('commands without credentials are refused before any request', async () => {
  const agent = createFakeAgent({ values: cyberpowerCardValues() });
  const reader = snmpReader(agent);
  const [target] = parseTargets(snmpConfig()).targets;
  await assert.rejects(
    reader.command(target, null, UPS_COMMANDS.BATTERY_TEST, snmpConfig()),
    (err) => err instanceof CommandUnavailableError && err.reason === 'snmp_write_community',
  );
  assert.equal(agent.requests.length, 0);

  const server = createFakeNutServer({ ups: { cp1500: { vars: cyberpowerNutVars() } } });
  const [nutTarget] = parseTargets(nutConfig()).targets;
  await assert.rejects(
    nutReader(server).command(nutTarget, 'cp1500', UPS_COMMANDS.MUTE_ALARM, nutConfig()),
    (err) => err instanceof CommandUnavailableError && err.reason === 'nut_credentials',
  );
});

test('NUT commands fall back to the next instant command the driver supports', async () => {
  const server = createFakeNutServer({
    ups: {
      cp1500: { vars: cyberpowerNutVars(), commands: ['beeper.disable', 'test.battery.start'] },
    },
    users: { admin: 'secret' },
  });
  const config = nutConfig({ nut_username: 'admin', nut_password: 'secret' });
  const [target] = parseTargets(config).targets;
  const reader = nutReader(server);
  assert.equal(
    await reader.command(target, 'cp1500', UPS_COMMANDS.MUTE_ALARM, config),
    'beeper.disable',
  );
  assert.equal(
    await reader.command(target, 'cp1500', UPS_COMMANDS.BATTERY_TEST, config),
    'test.battery.start',
  );
  assert.deepEqual(server.commandsRun, [
    { ups: 'cp1500', command: 'beeper.disable' },
    { ups: 'cp1500', command: 'test.battery.start' },
  ]);
});
