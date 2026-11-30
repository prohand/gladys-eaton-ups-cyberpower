// -----------------------------------------------------------------------------
// Device type: UPS (one Gladys device per uninterruptible power supply).
//
// External ids are forever: they are built from the serial number the UPS
// reports. A UPS that reports none (most SNMP cards outside CyberPower, some
// USB models) falls back to its address on the network (host, and the NUT
// name of the UPS): give it a fixed IP or a DNS name.
//
// The features follow what the UPS actually measures: a feature is published
// once the UPS reported its value, so a small USB model does not show empty
// voltage or temperature tiles.
// -----------------------------------------------------------------------------

import {
  DEVICE_FEATURE_CATEGORIES,
  DEVICE_FEATURE_TYPES,
  DEVICE_FEATURE_UNITS,
} from '@gladysassistant/integration-sdk';
import { round, statusText } from '../ups/reading.js';

export const DEVICE_TYPE = 'ups';

// Feature keys: stored by Gladys, never renamed.
export const FEATURE = {
  ON_BATTERY: 'on-battery',
  BATTERY_CHARGE: 'battery-charge',
  BATTERY_LOW: 'battery-low',
  RUNTIME: 'runtime',
  LOAD: 'load',
  OUTPUT_POWER: 'output-power',
  INPUT_VOLTAGE: 'input-voltage',
  OUTPUT_VOLTAGE: 'output-voltage',
  BATTERY_VOLTAGE: 'battery-voltage',
  BATTERY_TEMPERATURE: 'battery-temperature',
  STATUS: 'status',
};

const numeric = (field, digits = 1) => ({
  available: (reading) => reading[field] !== null,
  state: (reading) => round(reading[field], digits),
});

/**
 * Every feature a UPS can have. `available` tells whether the reading
 * carries it, `state` its value (a number, or `{ text }`).
 */
export const FEATURES = [
  {
    key: FEATURE.ON_BATTERY,
    name: 'On battery',
    category: DEVICE_FEATURE_CATEGORIES.ENERGY_SENSOR,
    type: DEVICE_FEATURE_TYPES.ENERGY_SENSOR.BINARY,
    min: 0,
    max: 1,
    available: () => true,
    state: (reading) => (reading.onBattery ? 1 : 0),
  },
  {
    key: FEATURE.BATTERY_CHARGE,
    name: 'Battery charge',
    category: DEVICE_FEATURE_CATEGORIES.BATTERY,
    type: DEVICE_FEATURE_TYPES.BATTERY.INTEGER,
    unit: DEVICE_FEATURE_UNITS.PERCENT,
    min: 0,
    max: 100,
    ...numeric('batteryCharge', 0),
  },
  {
    key: FEATURE.BATTERY_LOW,
    name: 'Battery low',
    category: DEVICE_FEATURE_CATEGORIES.BATTERY_LOW,
    type: DEVICE_FEATURE_TYPES.BATTERY_LOW.BINARY,
    min: 0,
    max: 1,
    available: () => true,
    state: (reading) => (reading.batteryLow ? 1 : 0),
  },
  {
    key: FEATURE.RUNTIME,
    name: 'Battery runtime',
    category: DEVICE_FEATURE_CATEGORIES.DURATION,
    type: DEVICE_FEATURE_TYPES.DURATION.INTEGER,
    unit: DEVICE_FEATURE_UNITS.MINUTES,
    min: 0,
    max: 10000,
    available: (reading) => reading.runtimeSeconds !== null,
    state: (reading) => Math.round(reading.runtimeSeconds / 60),
  },
  {
    key: FEATURE.LOAD,
    name: 'Load',
    // Gladys has no category for a percentage of a capacity: a generic sensor.
    category: DEVICE_FEATURE_CATEGORIES.UNKNOWN,
    type: DEVICE_FEATURE_TYPES.UNKNOWN.UNKNOWN,
    unit: DEVICE_FEATURE_UNITS.PERCENT,
    min: 0,
    max: 100,
    ...numeric('load', 0),
  },
  {
    key: FEATURE.OUTPUT_POWER,
    name: 'Output power',
    category: DEVICE_FEATURE_CATEGORIES.ENERGY_SENSOR,
    type: DEVICE_FEATURE_TYPES.ENERGY_SENSOR.POWER,
    unit: DEVICE_FEATURE_UNITS.WATT,
    min: 0,
    max: 100000,
    ...numeric('outputPower', 0),
  },
  {
    key: FEATURE.INPUT_VOLTAGE,
    name: 'Input voltage',
    category: DEVICE_FEATURE_CATEGORIES.ENERGY_SENSOR,
    type: DEVICE_FEATURE_TYPES.ENERGY_SENSOR.VOLTAGE,
    unit: DEVICE_FEATURE_UNITS.VOLT,
    min: 0,
    max: 500,
    ...numeric('inputVoltage'),
  },
  {
    key: FEATURE.OUTPUT_VOLTAGE,
    name: 'Output voltage',
    category: DEVICE_FEATURE_CATEGORIES.ENERGY_SENSOR,
    type: DEVICE_FEATURE_TYPES.ENERGY_SENSOR.VOLTAGE,
    unit: DEVICE_FEATURE_UNITS.VOLT,
    min: 0,
    max: 500,
    ...numeric('outputVoltage'),
  },
  {
    key: FEATURE.BATTERY_VOLTAGE,
    name: 'Battery voltage',
    category: DEVICE_FEATURE_CATEGORIES.ENERGY_SENSOR,
    type: DEVICE_FEATURE_TYPES.ENERGY_SENSOR.VOLTAGE,
    unit: DEVICE_FEATURE_UNITS.VOLT,
    min: 0,
    max: 1000,
    ...numeric('batteryVoltage'),
  },
  {
    key: FEATURE.BATTERY_TEMPERATURE,
    name: 'Battery temperature',
    category: DEVICE_FEATURE_CATEGORIES.TEMPERATURE_SENSOR,
    type: DEVICE_FEATURE_TYPES.SENSOR.DECIMAL,
    unit: DEVICE_FEATURE_UNITS.CELSIUS,
    min: -40,
    max: 100,
    ...numeric('batteryTemperature'),
  },
  {
    key: FEATURE.STATUS,
    name: 'Status',
    category: DEVICE_FEATURE_CATEGORIES.TEXT,
    type: DEVICE_FEATURE_TYPES.TEXT.TEXT,
    min: 0,
    max: 0,
    available: () => true,
    state: (reading) => ({ text: statusText(reading) }),
  },
];

/** Lowercase, and only the characters an external id safely carries. */
function sanitize(text) {
  return String(text)
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * The unique id of a UPS on its platform: its serial number, or its address
 * when it reports none.
 */
export function platformIdOf(target, upsName, reading) {
  const serial = reading?.serial ? sanitize(reading.serial) : '';
  if (serial) {
    return serial;
  }
  return sanitize([target.host, upsName].filter(Boolean).join('-'));
}

export function idsOf(gladys, platformId) {
  return gladys.externalIds(DEVICE_TYPE, platformId);
}

/** The feature keys a reading carries values for. */
export function availableFeatureKeys(reading) {
  return FEATURES.filter((feature) => feature.available(reading)).map((feature) => feature.key);
}

export function deviceName(entry) {
  const { reading, target, upsName } = entry;
  const label = [reading?.manufacturer, reading?.model]
    .filter(Boolean)
    .join(' ')
    .replace(/^(\S+) \1\b/i, '$1');
  return label || `UPS ${upsName ?? target.host}`;
}

/**
 * The discovery payload of one UPS. `entry.featureKeys` holds every feature
 * the UPS reported so far (see src/monitor.js).
 */
export function buildDevice(gladys, entry) {
  const ids = idsOf(gladys, entry.platformId);
  const params = [
    { name: 'PROTOCOL', value: entry.target.protocol },
    { name: 'HOST', value: entry.target.host },
  ];
  if (entry.upsName) {
    params.push({ name: 'UPS_NAME', value: entry.upsName });
  }
  return {
    name: deviceName(entry),
    external_id: ids.device,
    params,
    // The integration reads the UPS on its own timer (see src/monitor.js),
    // fast enough to catch a power cut: Gladys has nothing to poll.
    should_poll: false,
    features: FEATURES.filter((feature) => entry.featureKeys.has(feature.key)).map((feature) => ({
      name: feature.name,
      external_id: ids.feature(feature.key),
      category: feature.category,
      type: feature.type,
      ...(feature.unit ? { unit: feature.unit } : {}),
      min: feature.min,
      max: feature.max,
      read_only: true,
      has_feedback: false,
      keep_history: feature.key !== FEATURE.STATUS,
    })),
  };
}

/** The `publishChangedStates` entries of a reading. */
export function statesOf(gladys, entry) {
  const ids = idsOf(gladys, entry.platformId);
  return FEATURES.filter(
    (feature) => entry.featureKeys.has(feature.key) && feature.available(entry.reading),
  ).map((feature) => {
    const state = feature.state(entry.reading);
    return typeof state === 'object'
      ? { device_feature_external_id: ids.feature(feature.key), text: state.text }
      : { device_feature_external_id: ids.feature(feature.key), state };
  });
}
