// -----------------------------------------------------------------------------
// SNMP v1 / v2c client (GET and SET), over UDP unicast.
//
// UPS network cards (Eaton Network-M2/M3, Gigabit, ConnectUPS; CyberPower
// RMCARD) answer SNMP on port 161. Unicast UDP crosses the bridge network of
// the integration container both ways, so no mediated discovery is needed.
// SNMPv3 is not supported: the cards also accept v1, the default on Eaton.
//
// The transport is injectable: the tests play the agent in memory, without
// any socket.
// -----------------------------------------------------------------------------

import dgram from 'node:dgram';
import net from 'node:net';
import {
  TAG,
  decodeChildren,
  decodeInteger,
  decodeOid,
  decodeTlv,
  decodeValue,
  encodeInteger,
  encodeNull,
  encodeOctetString,
  encodeOid,
  encodeSequence,
  encodeValue,
} from './ber.js';

export const SNMP_VERSIONS = { v1: 0, v2c: 1 };

// RFC 3416 error-status values, for readable errors.
const ERROR_STATUS = {
  1: 'tooBig',
  2: 'noSuchName',
  3: 'badValue',
  4: 'readOnly',
  5: 'genErr',
  6: 'noAccess',
  7: 'wrongType',
  8: 'wrongLength',
  9: 'wrongEncoding',
  10: 'wrongValue',
  11: 'noCreation',
  12: 'inconsistentValue',
  13: 'resourceUnavailable',
  14: 'commitFailed',
  15: 'undoFailed',
  16: 'authorizationError',
  17: 'notWritable',
  18: 'inconsistentName',
};
const NO_SUCH_NAME = 2;
const TOO_BIG = 1;

// A GET carries at most this many OIDs: keeps every datagram far below the
// 484-byte minimum an SNMP agent must accept.
const MAX_OIDS_PER_GET = 12;

export class SnmpError extends Error {
  constructor(message, { status, timeout = false } = {}) {
    super(message);
    this.name = 'SnmpError';
    this.status = status;
    this.timeout = timeout;
  }
}

export function encodeMessage({ version, community, pduType, requestId, varbinds }) {
  const encodedVarbinds = varbinds.map(({ oid, value }) =>
    encodeSequence([encodeOid(oid), value === undefined ? encodeNull() : encodeValue(value)]),
  );
  return encodeSequence([
    encodeInteger(version),
    encodeOctetString(community),
    encodeSequence(
      [
        encodeInteger(requestId),
        encodeInteger(0),
        encodeInteger(0),
        encodeSequence(encodedVarbinds),
      ],
      pduType,
    ),
  ]);
}

export function decodeMessage(buffer) {
  const message = decodeTlv(buffer);
  if (message.tag !== TAG.SEQUENCE) {
    throw new Error('Not an SNMP message');
  }
  const [version, community, pdu] = decodeChildren(message.content);
  if (!pdu) {
    throw new Error('Truncated SNMP message');
  }
  const [requestId, errorStatus, errorIndex, varbindList] = decodeChildren(pdu.content);
  if (!varbindList) {
    throw new Error('Truncated SNMP PDU');
  }
  return {
    version: decodeInteger(version.content),
    community: community.content.toString('utf8'),
    pduType: pdu.tag,
    requestId: decodeInteger(requestId.content),
    errorStatus: decodeInteger(errorStatus.content),
    errorIndex: decodeInteger(errorIndex.content),
    varbinds: decodeChildren(varbindList.content).map((varbind) => {
      const [oid, value] = decodeChildren(varbind.content);
      return { oid: decodeOid(oid.content), ...decodeValue(value) };
    }),
  };
}

/**
 * Default transport: send one datagram, resolve the first answer. One socket
 * per exchange, closed right after: a poll every few seconds does not need
 * a long-lived socket, and nothing leaks when a card stops answering.
 */
export function udpTransport({ host, port, payload, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket(net.isIPv6(host) ? 'udp6' : 'udp4');
    const timer = setTimeout(() => {
      socket.close();
      reject(new SnmpError(`No SNMP answer from ${host}:${port}`, { timeout: true }));
    }, timeoutMs);
    socket.once('message', (message) => {
      clearTimeout(timer);
      socket.close();
      resolve(message);
    });
    socket.once('error', (err) => {
      clearTimeout(timer);
      socket.close();
      reject(err);
    });
    socket.send(payload, port, host);
  });
}

let nextRequestId = Math.floor(Math.random() * 0x3fffffff);
function newRequestId() {
  nextRequestId = (nextRequestId + 1) % 0x7fffffff;
  return nextRequestId;
}

/**
 * Create a session to one SNMP agent.
 * @param {object} options
 * @param {string} options.host
 * @param {number} [options.port=161]
 * @param {string} options.community
 * @param {'v1' | 'v2c'} [options.version='v1']
 * @param {number} [options.timeoutMs=2000]
 * @param {number} [options.retries=1] new attempts after a timeout
 * @param {Function} [options.transport=udpTransport]
 */
export function createSnmpSession({
  host,
  port = 161,
  community,
  version = 'v1',
  timeoutMs = 2000,
  retries = 1,
  transport = udpTransport,
}) {
  const versionNumber = SNMP_VERSIONS[version] ?? SNMP_VERSIONS.v1;

  async function exchange(pduType, varbinds) {
    let lastError;
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      const requestId = newRequestId();
      const payload = encodeMessage({
        version: versionNumber,
        community,
        pduType,
        requestId,
        varbinds,
      });
      try {
        const response = decodeMessage(await transport({ host, port, payload, timeoutMs }));
        if (response.requestId !== requestId || response.pduType !== TAG.RESPONSE) {
          // A late answer to a previous attempt: try again.
          lastError = new SnmpError(`Unexpected SNMP answer from ${host}:${port}`);
          continue;
        }
        return response;
      } catch (err) {
        lastError = err;
        if (!(err instanceof SnmpError && err.timeout)) {
          throw err;
        }
      }
    }
    throw lastError;
  }

  /**
   * GET a list of OIDs. Resolves a Map `oid -> { type, value }` holding only
   * the OIDs the agent knows: an SNMP v1 agent refuses the WHOLE request when
   * one OID is unknown (noSuchName + its index), so that OID is dropped and
   * the request sent again; v2c marks it noSuchObject in place.
   * `missing` (optional Set) collects the unknown OIDs, so the caller can
   * skip them on the next poll.
   */
  async function get(oids, missing = new Set()) {
    const values = new Map();
    for (let start = 0; start < oids.length; start += MAX_OIDS_PER_GET) {
      let pending = oids.slice(start, start + MAX_OIDS_PER_GET);
      while (pending.length > 0) {
        const response = await exchange(
          TAG.GET_REQUEST,
          pending.map((oid) => ({ oid })),
        );
        if (response.errorStatus === NO_SUCH_NAME && response.errorIndex >= 1) {
          const [unknown] = pending.splice(response.errorIndex - 1, 1);
          if (unknown === undefined) {
            throw new SnmpError(`Invalid noSuchName index from ${host}:${port}`);
          }
          missing.add(unknown);
          continue;
        }
        if (response.errorStatus === TOO_BIG && pending.length > 1) {
          // Should not happen with small batches: split and go on.
          const half = Math.ceil(pending.length / 2);
          const first = await get(pending.slice(0, half), missing);
          const second = await get(pending.slice(half), missing);
          for (const [oid, value] of [...first, ...second]) {
            values.set(oid, value);
          }
          break;
        }
        if (response.errorStatus !== 0) {
          throw new SnmpError(
            `SNMP error ${ERROR_STATUS[response.errorStatus] ?? response.errorStatus} from ${host}:${port}`,
            { status: response.errorStatus },
          );
        }
        for (const varbind of response.varbinds) {
          if (varbind.type === 'missing' || varbind.type === 'unknown') {
            missing.add(varbind.oid);
          } else {
            values.set(varbind.oid, { type: varbind.type, value: varbind.value });
          }
        }
        break;
      }
    }
    return values;
  }

  /** SET one OID to a typed value (`{ type: 'integer' | 'string' | 'oid', value }`). */
  async function set(oid, value) {
    const response = await exchange(TAG.SET_REQUEST, [{ oid, value }]);
    if (response.errorStatus !== 0) {
      throw new SnmpError(
        `SNMP SET refused by ${host}:${port}: ${ERROR_STATUS[response.errorStatus] ?? response.errorStatus}`,
        { status: response.errorStatus },
      );
    }
  }

  return { get, set };
}
