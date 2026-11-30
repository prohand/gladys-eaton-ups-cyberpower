// -----------------------------------------------------------------------------
// Operations shared by the three surfaces that trigger them: the manifest
// `actions` (Configuration screen), the `scene_actions` (src/scenes.js) and
// the buttons of the dashboard widget (src/widgets.js).
// -----------------------------------------------------------------------------

import { createLogger } from '@gladysassistant/integration-sdk';
import { CommandUnavailableError, UPS_COMMANDS } from './ups/reader.js';
import { TEXTS, commandFailed, connectionReport } from './i18n.js';
import { entryName } from './monitor.js';

const logger = createLogger({ name: 'actions' });

export { UPS_COMMANDS };

const SUCCESS_MESSAGES = {
  [UPS_COMMANDS.BATTERY_TEST]: TEXTS.batteryTestStarted,
  [UPS_COMMANDS.MUTE_ALARM]: TEXTS.alarmMuted,
};

const UNAVAILABLE_MESSAGES = {
  snmp_write_community: TEXTS.needsWriteCommunity,
  nut_credentials: TEXTS.needsNutCredentials,
};

/**
 * Run a command on the UPS of a Gladys device. Never throws: resolves
 * `{ ok, message }`, the message ready for a toast or an action result.
 */
export async function runUpsCommand(monitor, externalId, commandKey) {
  const entry = monitor.find(externalId);
  if (!entry) {
    return { ok: false, message: TEXTS.unknownUps };
  }
  try {
    await monitor.reader.command(entry.target, entry.upsName, commandKey, monitor.config);
    logger.info(`Command ${commandKey} sent to ${entryName(entry)}`);
    return { ok: true, message: SUCCESS_MESSAGES[commandKey] };
  } catch (err) {
    if (err instanceof CommandUnavailableError) {
      return { ok: false, message: UNAVAILABLE_MESSAGES[err.reason] };
    }
    logger.warn(`Command ${commandKey} failed on ${entryName(entry)}: ${err.message}`);
    return { ok: false, message: commandFailed(err.message) };
  }
}

/** Read every configured UPS now and say what answered. */
export async function testConnection(monitor) {
  if (monitor.targets.length === 0) {
    return monitor.invalid.length > 0 ? connectionReport([], [], monitor.invalid) : TEXTS.noHosts;
  }
  // Answered THIS read: a UPS turns unreachable only after a second failure.
  const answeredNow = (await monitor.refresh()).filter(
    (entry) => entry.failures === 0 && entry.reading,
  );
  const found = answeredNow.map((entry) => ({ name: entryName(entry), reading: entry.reading }));
  const answered = new Set(answeredNow.map((entry) => entry.target.key));
  const failed = monitor.targets
    .filter((target) => !answered.has(target.key))
    .map((target) => target.key.replace(/^\w+:\/\//, ''));
  return connectionReport(found, failed, monitor.invalid);
}

/**
 * Handlers of the manifest `actions`, keyed by the action `key`. index.js
 * registers each one with `gladys.onAction(key, ...)`.
 */
export const MANIFEST_ACTIONS = {
  test_connection: (_gladys, { monitor }) => testConnection(monitor),
};
