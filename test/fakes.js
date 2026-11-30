// -----------------------------------------------------------------------------
// In-memory stand-ins for the UPS side, so the tests never touch the network:
//   - createFakeAgent(): an SNMP v1/v2c agent, plugged in as the transport of
//     the SNMP session (src/protocols/snmp.js);
//   - createFakeNutServer(): a NUT `upsd`, plugged in as the socket factory
//     of the NUT client (src/protocols/nut.js).
// Both are built on the real codecs, so the bytes and lines exchanged are
// those of the real protocols.
// -----------------------------------------------------------------------------

import { Duplex } from 'node:stream';
import {
  TAG,
  encodeInteger,
  encodeOctetString,
  encodeOid,
  encodeSequence,
  encodeTlv,
} from '../src/protocols/ber.js';
import { SnmpError, decodeMessage } from '../src/protocols/snmp.js';

export const EATON_SYS_OBJECT_ID = '1.3.6.1.4.1.534.1';
export const CYBERPOWER_SYS_OBJECT_ID = '1.3.6.1.4.1.3808.1.1.1';

function encodeAgentValue(entry) {
  if (!entry) {
    return encodeTlv(TAG.NO_SUCH_OBJECT, Buffer.alloc(0));
  }
  switch (entry.type) {
    case 'integer':
      return encodeInteger(entry.value);
    case 'gauge':
      return encodeInteger(entry.value, TAG.GAUGE32);
    case 'timeticks':
      return encodeInteger(entry.value, TAG.TIMETICKS);
    case 'string':
      return encodeOctetString(entry.value);
    case 'oid':
      return encodeOid(entry.value);
    default:
      throw new Error(`fake agent: unknown type ${entry.type}`);
  }
}

function encodeResponse({ version, community, requestId, errorStatus, errorIndex, varbinds }) {
  return encodeSequence([
    encodeInteger(version),
    encodeOctetString(community),
    encodeSequence(
      [
        encodeInteger(requestId),
        encodeInteger(errorStatus),
        encodeInteger(errorIndex),
        encodeSequence(
          varbinds.map(({ oid, encoded }) => encodeSequence([encodeOid(oid), encoded])),
        ),
      ],
      TAG.RESPONSE,
    ),
  ]);
}

/**
 * @param {object} options
 * @param {Record<string, { type: string, value: unknown }>} options.values
 * @param {string} [options.community='public']
 * @param {string} [options.writeCommunity='private']
 * @param {string[]} [options.writable] OIDs a SET may change
 */
export function createFakeAgent({
  values,
  community = 'public',
  writeCommunity = 'private',
  writable = [],
}) {
  const agent = {
    values: { ...values },
    requests: [],
    sets: [],
    down: false,
    // Drop the next N requests (a lost datagram).
    dropNext: 0,
    transport: async ({ payload }) => {
      const request = decodeMessage(payload);
      agent.requests.push(request);
      const isSet = request.pduType === TAG.SET_REQUEST;
      const expectedCommunity = isSet ? writeCommunity : community;
      // A wrong community is silently ignored by real agents: a timeout.
      if (agent.down || request.community !== expectedCommunity || agent.dropNext > 0) {
        agent.dropNext = Math.max(0, agent.dropNext - 1);
        throw new SnmpError('No SNMP answer', { timeout: true });
      }
      const respond = (errorStatus, errorIndex, varbinds) =>
        encodeResponse({
          version: request.version,
          community: request.community,
          requestId: request.requestId,
          errorStatus,
          errorIndex,
          varbinds,
        });
      const echo = request.varbinds.map(({ oid }) => ({
        oid,
        encoded: encodeTlv(TAG.NULL, Buffer.alloc(0)),
      }));

      if (isSet) {
        const index = request.varbinds.findIndex(({ oid }) => !writable.includes(oid));
        if (index !== -1) {
          // notWritable (v2c) / noSuchName (v1)
          return respond(request.version === 0 ? 2 : 17, index + 1, echo);
        }
        for (const { oid, type, value } of request.varbinds) {
          agent.sets.push({ oid, type, value });
        }
        return respond(0, 0, echo);
      }

      if (request.version === 0) {
        // SNMP v1: one unknown OID refuses the whole request.
        const index = request.varbinds.findIndex(({ oid }) => !agent.values[oid]);
        if (index !== -1) {
          return respond(2, index + 1, echo);
        }
      }
      return respond(
        0,
        0,
        request.varbinds.map(({ oid }) => ({ oid, encoded: encodeAgentValue(agent.values[oid]) })),
      );
    },
  };
  return agent;
}

const quote = (text) => `"${String(text).replace(/(["\\])/g, '\\$1')}"`;
const unquote = (text) => text.replace(/^"|"$/g, '').replace(/\\(.)/g, '$1');

/**
 * @param {object} options
 * @param {Record<string, { description?: string, vars: Record<string, string>, commands?: string[] }>} options.ups
 * @param {Record<string, string>} [options.users] username -> password
 */
export function createFakeNutServer({ ups, users = {} }) {
  const server = {
    ups,
    down: false,
    commandsRun: [],
    sessions: 0,
    connect: ({ host, port }) => {
      server.sessions += 1;
      if (server.down) {
        const socket = new Duplex({
          read() {},
          write(_chunk, _encoding, callback) {
            callback();
          },
        });
        process.nextTick(() => socket.destroy(new Error(`connect ECONNREFUSED ${host}:${port}`)));
        return socket;
      }
      let username = null;
      let password = null;
      let pending = '';
      const socket = new Duplex({
        read() {},
        write(chunk, _encoding, callback) {
          pending += chunk.toString();
          let newline = pending.indexOf('\n');
          while (newline !== -1) {
            const line = pending.slice(0, newline);
            pending = pending.slice(newline + 1);
            for (const answer of handle(line)) {
              socket.push(`${answer}\n`);
            }
            if (line === 'LOGOUT') {
              socket.push(null);
            }
            newline = pending.indexOf('\n');
          }
          callback();
        },
      });
      const handle = (line) => {
        const [verb, ...args] = line.split(' ');
        if (line === 'LIST UPS') {
          return [
            'BEGIN LIST UPS',
            ...Object.entries(server.ups).map(
              ([name, { description = '' }]) => `UPS ${name} ${quote(description)}`,
            ),
            'END LIST UPS',
          ];
        }
        if (verb === 'LIST' && args[0] === 'VAR') {
          const name = args[1];
          if (!server.ups[name]) {
            return ['ERR UNKNOWN-UPS'];
          }
          return [
            `BEGIN LIST VAR ${name}`,
            ...Object.entries(server.ups[name].vars).map(
              ([key, value]) => `VAR ${name} ${key} ${quote(value)}`,
            ),
            `END LIST VAR ${name}`,
          ];
        }
        if (verb === 'USERNAME') {
          username = unquote(args.join(' '));
          return ['OK'];
        }
        if (verb === 'PASSWORD') {
          password = unquote(args.join(' '));
          return ['OK'];
        }
        if (verb === 'INSTCMD') {
          const [name, command] = args;
          if (!username || users[username] !== password) {
            return ['ERR ACCESS-DENIED'];
          }
          if (!server.ups[name]) {
            return ['ERR UNKNOWN-UPS'];
          }
          if (!(server.ups[name].commands ?? []).includes(command)) {
            return ['ERR CMD-NOT-SUPPORTED'];
          }
          server.commandsRun.push({ ups: name, command });
          return ['OK'];
        }
        if (verb === 'LOGOUT') {
          return ['OK Goodbye'];
        }
        return ['ERR UNKNOWN-COMMAND'];
      };
      return socket;
    },
  };
  return server;
}

// --- Realistic UPS fixtures --------------------------------------------------

const IETF = '1.3.6.1.2.1.33.1.';
const XUPS = '1.3.6.1.4.1.534.1.';
const CPS = '1.3.6.1.4.1.3808.1.1.1.';

/** A CyberPower RMCARD on a PR1500 (CPS-MIB and UPS-MIB). */
export function cyberpowerCardValues() {
  return {
    '1.3.6.1.2.1.1.2.0': { type: 'oid', value: CYBERPOWER_SYS_OBJECT_ID },
    [`${CPS}1.1.1.0`]: { type: 'string', value: 'PR1500ELCDRT2U' },
    [`${CPS}1.2.1.0`]: { type: 'string', value: 'FW 1.0' },
    [`${CPS}1.2.3.0`]: { type: 'string', value: 'GB1234567890' },
    [`${CPS}2.1.1.0`]: { type: 'integer', value: 2 },
    [`${CPS}2.2.1.0`]: { type: 'gauge', value: 97 },
    [`${CPS}2.2.2.0`]: { type: 'gauge', value: 272 },
    [`${CPS}2.2.3.0`]: { type: 'gauge', value: 24 },
    [`${CPS}2.2.4.0`]: { type: 'timeticks', value: 312000 },
    [`${CPS}2.2.5.0`]: { type: 'integer', value: 1 },
    [`${CPS}3.2.1.0`]: { type: 'gauge', value: 2312 },
    [`${CPS}3.2.4.0`]: { type: 'gauge', value: 500 },
    [`${CPS}4.1.1.0`]: { type: 'integer', value: 2 },
    [`${CPS}4.2.1.0`]: { type: 'gauge', value: 2300 },
    [`${CPS}4.2.3.0`]: { type: 'gauge', value: 18 },
    [`${CPS}4.2.5.0`]: { type: 'gauge', value: 240 },
    [`${IETF}2.1.0`]: { type: 'integer', value: 2 },
  };
}

/** An Eaton Network-M2 card on a 5PX (XUPS-MIB and UPS-MIB). */
export function eatonCardValues() {
  return {
    '1.3.6.1.2.1.1.2.0': { type: 'oid', value: '1.3.6.1.4.1.534.1' },
    [`${XUPS}1.1.0`]: { type: 'string', value: 'EATON' },
    [`${XUPS}1.2.0`]: { type: 'string', value: 'Eaton 5PX 1500' },
    [`${XUPS}1.3.0`]: { type: 'string', value: '02.14.0026' },
    [`${XUPS}2.1.0`]: { type: 'integer', value: 2400 },
    [`${XUPS}2.2.0`]: { type: 'integer', value: 54 },
    [`${XUPS}2.4.0`]: { type: 'integer', value: 100 },
    [`${XUPS}3.1.0`]: { type: 'integer', value: 499 },
    [`${XUPS}3.4.1.2.1`]: { type: 'integer', value: 229 },
    [`${XUPS}4.1.0`]: { type: 'integer', value: 23 },
    [`${XUPS}4.4.1.2.1`]: { type: 'integer', value: 230 },
    [`${XUPS}4.4.1.4.1`]: { type: 'integer', value: 310 },
    [`${XUPS}4.5.0`]: { type: 'integer', value: 3 },
    [`${IETF}1.1.0`]: { type: 'string', value: 'EATON' },
    [`${IETF}1.2.0`]: { type: 'string', value: '5PX 1500' },
    [`${IETF}2.1.0`]: { type: 'integer', value: 2 },
    [`${IETF}2.4.0`]: { type: 'integer', value: 100 },
    [`${IETF}2.7.0`]: { type: 'integer', value: 26 },
    [`${IETF}4.1.0`]: { type: 'integer', value: 3 },
  };
}

/** The NUT variables of a CyberPower CP1500 read by usbhid-ups. */
export function cyberpowerNutVars() {
  return {
    'battery.charge': '100',
    'battery.runtime': '2310',
    'battery.voltage': '24.0',
    'device.mfr': 'CPS',
    'device.model': 'CP1500EPFCLCD',
    'device.serial': 'CRMKV2000123',
    'input.voltage': '232.0',
    'output.voltage': '232.0',
    'ups.load': '12',
    'ups.realpower.nominal': '900',
    'ups.status': 'OL',
  };
}
