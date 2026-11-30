// -----------------------------------------------------------------------------
// Shared test helpers: a scripted UPS reader, to drive the monitor through
// power cuts and network failures without any protocol.
// -----------------------------------------------------------------------------

import { makeReading } from '../src/ups/reading.js';
import { normalizeConfig } from '../src/config.js';
import { UpsMonitor } from '../src/monitor.js';

export const SILENT_LOGGER = {
  debug() {},
  info() {},
  warn() {},
  error() {},
};

/** A reading of a CyberPower UPS on mains (override any field). */
export function upsReading(overrides = {}) {
  return makeReading({
    manufacturer: 'CyberPower',
    model: 'PR1500ELCDRT2U',
    serial: 'GB1234567890',
    statusTokens: 'OL',
    batteryCharge: 100,
    runtimeSeconds: 3120,
    batteryVoltage: 27.2,
    inputVoltage: 231.2,
    inputFrequency: 50,
    outputVoltage: 230,
    load: 18,
    outputPower: 240,
    batteryTemperature: 24,
    ...overrides,
  });
}

/**
 * A reader whose answers the test sets per target key:
 *   reader.answers.set('snmp://192.0.2.10:161', [{ upsName: null, reading }])
 *   reader.answers.set('snmp://192.0.2.10:161', new Error('timeout'))
 */
export function scriptedReader() {
  const reader = {
    answers: new Map(),
    commands: [],
    commandError: null,
    async read(target) {
      const answer = reader.answers.get(target.key);
      if (answer instanceof Error) {
        throw answer;
      }
      if (!answer) {
        throw new Error(`no answer scripted for ${target.key}`);
      }
      return answer.map((ups) => ({ upsName: null, vendor: 'cyberpower', ...ups }));
    },
    async command(target, upsName, command) {
      if (reader.commandError) {
        throw reader.commandError;
      }
      reader.commands.push({ target: target.key, upsName, command });
    },
    reset() {},
  };
  return reader;
}

export const SNMP_TARGET = 'snmp://192.0.2.10:161';

/** A monitor on one SNMP card, read by a scripted reader. */
export function monitorWith(gladys, { hosts = '192.0.2.10', ...config } = {}) {
  const reader = scriptedReader();
  const changes = [];
  const monitor = new UpsMonitor(gladys, {
    reader,
    logger: SILENT_LOGGER,
    onChange: () => changes.push(Date.now()),
  });
  monitor.setConfig(normalizeConfig({ protocol: 'snmp', hosts, ...config }));
  return { monitor, reader, changes };
}
