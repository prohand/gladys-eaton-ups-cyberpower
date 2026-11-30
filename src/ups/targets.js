// -----------------------------------------------------------------------------
// The UPS to read, from the `hosts` field of the configuration.
//
// One entry per network card (SNMP) or NUT server, separated by commas,
// semicolons or spaces:
//   SNMP: `192.168.1.20`, `ups.lan:1161`
//   NUT:  `192.168.1.5` (every UPS of the server), `eaton@192.168.1.5:3493`
// -----------------------------------------------------------------------------

import net from 'node:net';

export const DEFAULT_PORTS = { snmp: 161, nut: 3493 };

const HOSTNAME = /^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$/;
const UPS_NAME = /^[A-Za-z0-9._-]+$/;

function splitHostPort(text) {
  // [IPv6]:port or [IPv6]
  const bracketed = text.match(/^\[([^\]]+)\](?::(\d+))?$/);
  if (bracketed) {
    return { host: bracketed[1], port: bracketed[2] };
  }
  // A bare IPv6 address has several colons and no port.
  if (net.isIPv6(text)) {
    return { host: text, port: undefined };
  }
  const [host, port, extra] = text.split(':');
  return extra === undefined ? { host, port } : { host: '', port: undefined };
}

/**
 * Parse one entry. Resolves `null` when it is not a valid address.
 */
export function parseTarget(entry, protocol) {
  let rest = entry.trim();
  let upsName;
  if (protocol === 'nut' && rest.includes('@')) {
    [upsName, rest] = rest.split('@', 2);
    if (!UPS_NAME.test(upsName)) {
      return null;
    }
  }
  const { host, port: portText } = splitHostPort(rest);
  if (!host || !(net.isIP(host) || HOSTNAME.test(host))) {
    return null;
  }
  const port = portText === undefined ? DEFAULT_PORTS[protocol] : Number(portText);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return null;
  }
  const address = net.isIPv6(host) ? `[${host}]:${port}` : `${host}:${port}`;
  return {
    // Stable key of the target, used to track it across polls.
    key: `${protocol}://${upsName ? `${upsName}@` : ''}${address}`,
    protocol,
    host,
    port,
    upsName,
  };
}

/**
 * Every target of the configuration, plus the entries that could not be
 * parsed (shown to the user by the "Test the connection" action).
 */
export function parseTargets(config) {
  const entries = String(config.hosts ?? '')
    .split(/[\s,;]+/)
    .filter(Boolean);
  const targets = [];
  const invalid = [];
  for (const entry of entries) {
    const target = parseTarget(entry, config.protocol);
    if (!target) {
      invalid.push(entry);
    } else if (!targets.some((known) => known.key === target.key)) {
      targets.push(target);
    }
  }
  return { targets, invalid };
}
