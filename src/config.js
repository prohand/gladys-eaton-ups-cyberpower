// -----------------------------------------------------------------------------
// Integration configuration.
//
// Filled in by the user in Gladys, from the `config_schema` of
// `gladys-assistant-integration.json`. This module provides the defaults and
// normalizes the received object, so the rest of the code never deals with
// `undefined` or with numbers typed as strings.
// -----------------------------------------------------------------------------

export const PROTOCOLS = ['snmp', 'nut'];
export const SNMP_VERSIONS = ['v1', 'v2c'];

// Seconds between two reads of the UPS: fast enough to catch a power cut,
// light on the network cards.
export const MIN_POLL_FREQUENCY = 10;
export const MAX_POLL_FREQUENCY = 3600;

// Defaults: they MUST stay consistent with the `default` values declared in
// the `config_schema` of the manifest (checked by test/manifest.test.js).
export const DEFAULT_CONFIG = {
  protocol: 'snmp',
  hosts: '',
  snmp_version: 'v1',
  snmp_community: 'public',
  snmp_write_community: '',
  nut_username: '',
  nut_password: '',
  poll_frequency: 30,
};

const text = (value, fallback) => (typeof value === 'string' ? value.trim() : fallback);

/**
 * Merge the user config with the defaults.
 * @param {Record<string, unknown>} raw config returned by the SDK
 */
export function normalizeConfig(raw = {}) {
  const pollFrequency = Number(raw.poll_frequency ?? DEFAULT_CONFIG.poll_frequency);
  return {
    protocol: PROTOCOLS.includes(raw.protocol) ? raw.protocol : DEFAULT_CONFIG.protocol,
    hosts: text(raw.hosts, DEFAULT_CONFIG.hosts),
    snmp_version: SNMP_VERSIONS.includes(raw.snmp_version)
      ? raw.snmp_version
      : DEFAULT_CONFIG.snmp_version,
    snmp_community: text(raw.snmp_community, '') || DEFAULT_CONFIG.snmp_community,
    snmp_write_community: text(raw.snmp_write_community, DEFAULT_CONFIG.snmp_write_community),
    nut_username: text(raw.nut_username, DEFAULT_CONFIG.nut_username),
    // A password is kept as typed: spaces may be part of it.
    nut_password:
      typeof raw.nut_password === 'string' ? raw.nut_password : DEFAULT_CONFIG.nut_password,
    poll_frequency: Number.isFinite(pollFrequency)
      ? Math.min(MAX_POLL_FREQUENCY, Math.max(MIN_POLL_FREQUENCY, Math.round(pollFrequency)))
      : DEFAULT_CONFIG.poll_frequency,
  };
}
