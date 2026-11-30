// -----------------------------------------------------------------------------
// Where each value of a UPS lives in SNMP, per vendor MIB.
//
//   - IETF UPS-MIB (RFC 1628), 1.3.6.1.2.1.33: every Eaton and CyberPower
//     card implements it, and so do most other brands;
//   - Eaton XUPS-MIB (Powerware), 1.3.6.1.4.1.534.1: Network-M2/M3, Gigabit,
//     ConnectUPS cards;
//   - CyberPower CPS-MIB, 1.3.6.1.4.1.3808.1.1.1: RMCARD cards.
//
// The vendor is told by `sysObjectID`; its MIB is read first and the IETF
// MIB fills the gaps. OIDs, scales and status tables are those of the NUT
// `snmp-ups` driver (drivers/ietf-mib.c, eaton-ups-pwnm2-mib.c,
// cyberpower-mib.c), proven on real hardware.
// -----------------------------------------------------------------------------

export const SYS_OBJECT_ID = '1.3.6.1.2.1.1.2.0';

const IETF = '1.3.6.1.2.1.33.1.';
const XUPS = '1.3.6.1.4.1.534.1.';
const CPS = '1.3.6.1.4.1.3808.1.1.1.';

export const VENDORS = { EATON: 'eaton', CYBERPOWER: 'cyberpower', GENERIC: 'generic' };

export function vendorFromSysObjectId(sysObjectId) {
  const oid = String(sysObjectId ?? '').replace(/^\./, '');
  if (oid.startsWith('1.3.6.1.4.1.534.')) {
    return VENDORS.EATON;
  }
  if (oid.startsWith('1.3.6.1.4.1.3808.')) {
    return VENDORS.CYBERPOWER;
  }
  return VENDORS.GENERIC;
}

// NUT status tokens of each MIB enumeration.
const IETF_OUTPUT_SOURCE = {
  2: 'OFF',
  3: 'OL',
  4: 'OL BYPASS',
  5: 'OB',
  6: 'OL BOOST',
  7: 'OL TRIM',
};
const IETF_BATTERY_STATUS = { 3: 'LB', 4: 'LB' };
const XUPS_OUTPUT_SOURCE = {
  2: 'OFF',
  3: 'OL',
  4: 'BYPASS',
  5: 'OB',
  6: 'OL BOOST',
  7: 'OL TRIM',
  8: 'OL',
  9: 'OL',
  10: 'OL',
  11: 'BYPASS',
};
const CPS_OUTPUT_STATUS = {
  2: 'OL',
  3: 'OB',
  4: 'OL BOOST',
  5: 'OFF',
  6: 'OFF',
  7: 'OL',
  8: 'OL',
  9: 'OL BYPASS',
  10: 'OL TRIM',
  11: 'OL OVER',
};
const CPS_BATTERY_STATUS = { 3: 'LB' };
const CPS_REPLACE_BATTERY = { 2: 'RB' };

// TimeTicks are hundredths of a second; CyberPower publishes its runtime so.
const ticksOrSeconds = ({ type, value }) => (type === 'timeticks' ? value / 100 : value);
const scaled =
  (factor) =>
  ({ value }) =>
    value * factor;
const raw = ({ value }) => value;
const lookup =
  (table) =>
  ({ value }) =>
    table[value] ?? '';

/**
 * Sources of each reading field, per MIB, in OID order. A field is read from
 * the first source that answers (vendor MIB first, then IETF).
 */
const SOURCES = {
  [VENDORS.CYBERPOWER]: {
    model: [{ oid: `${CPS}1.1.1.0`, read: raw }],
    serial: [{ oid: `${CPS}1.2.3.0`, read: raw }],
    firmware: [{ oid: `${CPS}1.2.1.0`, read: raw }],
    batteryCharge: [{ oid: `${CPS}2.2.1.0`, read: raw }],
    runtimeSeconds: [{ oid: `${CPS}2.2.4.0`, read: ticksOrSeconds }],
    batteryVoltage: [{ oid: `${CPS}2.2.2.0`, read: scaled(0.1) }],
    batteryTemperature: [{ oid: `${CPS}2.2.3.0`, read: raw }],
    inputVoltage: [{ oid: `${CPS}3.2.1.0`, read: scaled(0.1) }],
    inputFrequency: [{ oid: `${CPS}3.2.4.0`, read: scaled(0.1) }],
    outputVoltage: [{ oid: `${CPS}4.2.1.0`, read: scaled(0.1) }],
    load: [{ oid: `${CPS}4.2.3.0`, read: raw }],
    outputPower: [{ oid: `${CPS}4.2.5.0`, read: raw }],
    powerStatus: [{ oid: `${CPS}4.1.1.0`, read: lookup(CPS_OUTPUT_STATUS) }],
    batteryStatus: [{ oid: `${CPS}2.1.1.0`, read: lookup(CPS_BATTERY_STATUS) }],
    replaceBattery: [{ oid: `${CPS}2.2.5.0`, read: lookup(CPS_REPLACE_BATTERY) }],
  },
  [VENDORS.EATON]: {
    manufacturer: [{ oid: `${XUPS}1.1.0`, read: raw }],
    model: [{ oid: `${XUPS}1.2.0`, read: raw }],
    firmware: [{ oid: `${XUPS}1.3.0`, read: raw }],
    runtimeSeconds: [{ oid: `${XUPS}2.1.0`, read: ticksOrSeconds }],
    batteryVoltage: [{ oid: `${XUPS}2.2.0`, read: raw }],
    batteryCharge: [{ oid: `${XUPS}2.4.0`, read: raw }],
    inputFrequency: [{ oid: `${XUPS}3.1.0`, read: scaled(0.1) }],
    inputVoltage: [{ oid: `${XUPS}3.4.1.2.1`, read: raw }],
    load: [{ oid: `${XUPS}4.1.0`, read: raw }],
    outputVoltage: [{ oid: `${XUPS}4.4.1.2.1`, read: raw }],
    outputPower: [{ oid: `${XUPS}4.4.1.4.1`, read: raw }],
    powerStatus: [{ oid: `${XUPS}4.5.0`, read: lookup(XUPS_OUTPUT_SOURCE) }],
  },
  [VENDORS.GENERIC]: {
    manufacturer: [{ oid: `${IETF}1.1.0`, read: raw }],
    model: [{ oid: `${IETF}1.2.0`, read: raw }],
    firmware: [{ oid: `${IETF}1.3.0`, read: raw }],
    batteryStatus: [{ oid: `${IETF}2.1.0`, read: lookup(IETF_BATTERY_STATUS) }],
    runtimeSeconds: [{ oid: `${IETF}2.3.0`, read: scaled(60) }],
    batteryCharge: [{ oid: `${IETF}2.4.0`, read: raw }],
    batteryVoltage: [{ oid: `${IETF}2.5.0`, read: scaled(0.1) }],
    batteryTemperature: [{ oid: `${IETF}2.7.0`, read: raw }],
    inputFrequency: [{ oid: `${IETF}3.3.1.2.1`, read: scaled(0.1) }],
    inputVoltage: [{ oid: `${IETF}3.3.1.3.1`, read: raw }],
    powerStatus: [{ oid: `${IETF}4.1.0`, read: lookup(IETF_OUTPUT_SOURCE) }],
    outputVoltage: [{ oid: `${IETF}4.4.1.2.1`, read: raw }],
    outputPower: [{ oid: `${IETF}4.4.1.4.1`, read: raw }],
    load: [{ oid: `${IETF}4.4.1.5.1`, read: raw }],
  },
};

const DEFAULT_MANUFACTURER = { [VENDORS.CYBERPOWER]: 'CyberPower', [VENDORS.EATON]: 'Eaton' };

/** The sources of each field for a vendor: its own MIB, then the IETF one. */
export function sourcesFor(vendor) {
  const own = vendor === VENDORS.GENERIC ? {} : (SOURCES[vendor] ?? {});
  const fields = new Set([...Object.keys(own), ...Object.keys(SOURCES[VENDORS.GENERIC])]);
  const sources = {};
  for (const field of fields) {
    sources[field] = [...(own[field] ?? []), ...(SOURCES[VENDORS.GENERIC][field] ?? [])];
  }
  return sources;
}

/** Every OID to GET for a vendor. */
export function oidsFor(vendor) {
  return [
    ...new Set(
      Object.values(sourcesFor(vendor))
        .flat()
        .map((source) => source.oid),
    ),
  ];
}

/**
 * Turn the GET answers (Map oid -> { type, value }) into the values
 * `makeReading` expects.
 */
export function valuesFromSnmp(vendor, answers) {
  const values = {};
  const statusTokens = [];
  for (const [field, sources] of Object.entries(sourcesFor(vendor))) {
    const source = sources.find(({ oid }) => answers.has(oid));
    if (!source) {
      continue;
    }
    const value = source.read(answers.get(source.oid));
    if (['powerStatus', 'batteryStatus', 'replaceBattery'].includes(field)) {
      statusTokens.push(value);
    } else {
      values[field] = value;
    }
  }
  values.statusTokens = statusTokens;
  values.manufacturer = values.manufacturer || DEFAULT_MANUFACTURER[vendor];
  return values;
}

/**
 * The SNMP SETs of a command, by vendor, tried in order until one is
 * accepted: the vendor MIB first, then the IETF one.
 *   - battery_test: quick battery self-test;
 *   - mute_alarm:   silence the audible alarm of the ongoing event.
 */
export function commandSets(vendor, command) {
  const ietfQuickTest = {
    oid: `${IETF}7.1.0`, // upsTestId
    value: { type: 'oid', value: `${IETF}7.7.2` }, // upsTestQuickBatteryTest
  };
  if (command === 'battery_test') {
    const own = {
      [VENDORS.CYBERPOWER]: [
        { oid: `${CPS}7.2.2.0`, value: { type: 'integer', value: 2 } }, // upsAdvanceTestDiagnostics
      ],
      [VENDORS.EATON]: [
        { oid: `${XUPS}8.1.0`, value: { type: 'integer', value: 1 } }, // xupsTestBattery startTest
      ],
    };
    return [...(own[vendor] ?? []), ietfQuickTest];
  }
  if (command === 'mute_alarm') {
    // upsConfigAudibleStatus: muted(3) silences the current alarm only.
    return [{ oid: `${IETF}9.8.0`, value: { type: 'integer', value: 3 } }];
  }
  throw new Error(`Unknown UPS command: ${command}`);
}
