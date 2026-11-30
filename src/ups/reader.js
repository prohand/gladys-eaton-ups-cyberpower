// -----------------------------------------------------------------------------
// Read a target (SNMP card or NUT server) and run commands on its UPS.
//
// `createReader()` keeps, per SNMP target, the vendor found once through
// sysObjectID and the OIDs the card does not know: an SNMP v1 card refuses a
// whole GET for one unknown OID, so they are skipped from the next poll on.
//
// The protocol clients are injectable (`createSnmp`, `createNut`): the tests
// run the readers against in-memory agents.
// -----------------------------------------------------------------------------

import { createSnmpSession } from '../protocols/snmp.js';
import { createNutClient } from '../protocols/nut.js';
import { makeReading, readingFromNutVars } from './reading.js';
import {
  SYS_OBJECT_ID,
  commandSets,
  oidsFor,
  valuesFromSnmp,
  vendorFromSysObjectId,
} from './snmpMibs.js';

export const UPS_COMMANDS = { BATTERY_TEST: 'battery_test', MUTE_ALARM: 'mute_alarm' };

// NUT instant commands of each command, tried in order (the first one the
// driver supports wins).
const NUT_COMMANDS = {
  [UPS_COMMANDS.BATTERY_TEST]: ['test.battery.start.quick', 'test.battery.start'],
  [UPS_COMMANDS.MUTE_ALARM]: ['beeper.mute', 'beeper.disable'],
};

/** Raised when the configuration lacks what a command needs. */
export class CommandUnavailableError extends Error {
  constructor(message, reason) {
    super(message);
    this.name = 'CommandUnavailableError';
    this.reason = reason;
  }
}

export function createReader({ createSnmp = createSnmpSession, createNut = createNutClient } = {}) {
  // SNMP target key -> { vendor, missing: Set<oid> }
  const snmpProfiles = new Map();

  function snmpSession(target, config, community) {
    return createSnmp({
      host: target.host,
      port: target.port,
      community,
      version: config.snmp_version,
    });
  }

  function nutClient(target, config) {
    return createNut({
      host: target.host,
      port: target.port,
      username: config.nut_username,
      password: config.nut_password,
    });
  }

  async function snmpProfile(target, session) {
    let profile = snmpProfiles.get(target.key);
    if (!profile) {
      const answers = await session.get([SYS_OBJECT_ID]);
      profile = {
        vendor: vendorFromSysObjectId(answers.get(SYS_OBJECT_ID)?.value),
        missing: new Set(),
      };
      snmpProfiles.set(target.key, profile);
    }
    return profile;
  }

  async function readSnmp(target, config) {
    const session = snmpSession(target, config, config.snmp_community);
    const profile = await snmpProfile(target, session);
    const oids = oidsFor(profile.vendor).filter((oid) => !profile.missing.has(oid));
    const answers = await session.get(oids, profile.missing);
    if (answers.size === 0) {
      throw new Error(`${target.host} answers SNMP but exposes no UPS MIB`);
    }
    return [
      {
        upsName: null,
        vendor: profile.vendor,
        reading: makeReading(valuesFromSnmp(profile.vendor, answers)),
      },
    ];
  }

  async function readNut(target, config) {
    const all = await nutClient(target, config).readUps(
      target.upsName ? [target.upsName] : undefined,
    );
    return Object.entries(all).map(([upsName, vars]) => ({
      upsName,
      vendor: null,
      reading: readingFromNutVars(vars),
    }));
  }

  /**
   * Read every UPS of a target: `[{ upsName, vendor, reading }]` (one entry
   * for an SNMP card, one per UPS for a NUT server). Throws when the target
   * does not answer.
   */
  async function read(target, config) {
    return target.protocol === 'nut' ? readNut(target, config) : readSnmp(target, config);
  }

  /**
   * Run a command (UPS_COMMANDS) on one UPS. Throws a
   * CommandUnavailableError when the configuration lacks the credentials.
   */
  async function command(target, upsName, commandKey, config) {
    if (target.protocol === 'nut') {
      if (!config.nut_username || !config.nut_password) {
        throw new CommandUnavailableError('NUT credentials missing', 'nut_credentials');
      }
      const client = nutClient(target, config);
      let lastError;
      for (const nutCommand of NUT_COMMANDS[commandKey]) {
        try {
          await client.instantCommand(upsName, nutCommand);
          return nutCommand;
        } catch (err) {
          lastError = err;
          if (err.code !== 'CMD-NOT-SUPPORTED' && err.code !== 'UNKNOWN-COMMAND') {
            throw err;
          }
        }
      }
      throw lastError;
    }

    if (!config.snmp_write_community) {
      throw new CommandUnavailableError('SNMP write community missing', 'snmp_write_community');
    }
    const session = snmpSession(target, config, config.snmp_write_community);
    const profile = await snmpProfile(target, snmpSession(target, config, config.snmp_community));
    let lastError;
    for (const { oid, value } of commandSets(profile.vendor, commandKey)) {
      try {
        await session.set(oid, value);
        return oid;
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError;
  }

  /** Forget what was learned about the cards (the configuration changed). */
  function reset() {
    snmpProfiles.clear();
  }

  return { read, command, reset };
}
