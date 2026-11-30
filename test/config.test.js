import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  MAX_POLL_FREQUENCY,
  MIN_POLL_FREQUENCY,
  normalizeConfig,
} from '../src/config.js';

test('normalizeConfig returns the defaults when called with no argument', () => {
  assert.deepEqual(normalizeConfig(), DEFAULT_CONFIG);
});

test('normalizeConfig keeps user values over the defaults, trimmed', () => {
  const config = normalizeConfig({
    protocol: 'nut',
    hosts: ' 192.168.1.5 ',
    snmp_version: 'v2c',
    snmp_community: ' monitor ',
    nut_username: ' admin ',
    nut_password: ' secret ',
  });
  assert.equal(config.protocol, 'nut');
  assert.equal(config.hosts, '192.168.1.5');
  assert.equal(config.snmp_version, 'v2c');
  assert.equal(config.snmp_community, 'monitor');
  assert.equal(config.nut_username, 'admin');
  assert.equal(config.nut_password, ' secret ', 'a password is kept as typed');
});

test('normalizeConfig refuses unknown choices and an empty community', () => {
  const config = normalizeConfig({ protocol: 'ftp', snmp_version: 'v3', snmp_community: '  ' });
  assert.equal(config.protocol, DEFAULT_CONFIG.protocol);
  assert.equal(config.snmp_version, DEFAULT_CONFIG.snmp_version);
  assert.equal(config.snmp_community, 'public');
});

test('normalizeConfig coerces and bounds the refresh interval', () => {
  assert.equal(normalizeConfig({ poll_frequency: '45' }).poll_frequency, 45);
  assert.equal(normalizeConfig({ poll_frequency: 1 }).poll_frequency, MIN_POLL_FREQUENCY);
  assert.equal(normalizeConfig({ poll_frequency: 99999 }).poll_frequency, MAX_POLL_FREQUENCY);
  assert.equal(normalizeConfig({ poll_frequency: 'abc' }).poll_frequency, 30);
});

test('normalizeConfig drops the keys it does not know', () => {
  assert.equal(normalizeConfig({ latitude: 48.8 }).latitude, undefined);
});
