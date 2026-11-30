// -----------------------------------------------------------------------------
// The normalized reading of one UPS, whatever the protocol.
//
// Both readers (SNMP and NUT) produce the same object, so the devices, the
// scene triggers and the widget never depend on the protocol:
//
//   {
//     manufacturer, model, serial, firmware,         strings or null
//     status: 'online' | 'on_battery' | 'bypass' | 'off' | 'unknown',
//     onBattery, batteryLow, replaceBattery, overload, charging,   booleans
//     batteryCharge (%), runtimeSeconds (s), batteryVoltage (V),
//     batteryTemperature (°C), inputVoltage (V), inputFrequency (Hz),
//     outputVoltage (V), load (%), outputPower (W)    numbers or null
//   }
//
// The status follows the NUT `ups.status` vocabulary (OL, OB, LB, RB...),
// which the SNMP reader rebuilds from the MIB values, like NUT itself does.
// -----------------------------------------------------------------------------

export const UPS_STATUS = {
  ONLINE: 'online',
  ON_BATTERY: 'on_battery',
  BYPASS: 'bypass',
  OFF: 'off',
  UNKNOWN: 'unknown',
};

export const NUMERIC_FIELDS = [
  'batteryCharge',
  'runtimeSeconds',
  'batteryVoltage',
  'batteryTemperature',
  'inputVoltage',
  'inputFrequency',
  'outputVoltage',
  'load',
  'outputPower',
];

/** Turn NUT status tokens (`"OB LB"`, `["OL", "CHRG"]`) into the reading flags. */
export function statusFromTokens(tokens) {
  const set = new Set(
    (Array.isArray(tokens) ? tokens : String(tokens ?? '').split(/\s+/))
      .flatMap((token) => String(token).split(/\s+/))
      .filter(Boolean)
      .map((token) => token.toUpperCase()),
  );
  let status = UPS_STATUS.UNKNOWN;
  if (set.has('OB')) {
    status = UPS_STATUS.ON_BATTERY;
  } else if (set.has('BYPASS')) {
    status = UPS_STATUS.BYPASS;
  } else if (set.has('OFF')) {
    status = UPS_STATUS.OFF;
  } else if (set.has('OL')) {
    status = UPS_STATUS.ONLINE;
  }
  return {
    status,
    onBattery: set.has('OB'),
    batteryLow: set.has('LB'),
    replaceBattery: set.has('RB'),
    overload: set.has('OVER'),
    charging: set.has('CHRG'),
  };
}

function toNumber(value) {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function toText(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  return text.length > 0 ? text : null;
}

/** Keep at most `digits` decimals, without float noise (230.10000000000002). */
export function round(value, digits = 1) {
  if (value === null || value === undefined) {
    return null;
  }
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/** Build a complete reading from partial values: absent fields become null. */
export function makeReading(values) {
  const reading = {
    manufacturer: toText(values.manufacturer),
    model: toText(values.model),
    serial: toText(values.serial),
    firmware: toText(values.firmware),
    ...statusFromTokens(values.statusTokens),
  };
  for (const field of NUMERIC_FIELDS) {
    reading[field] = round(toNumber(values[field]), 2);
  }
  return reading;
}

/** Reading of a UPS from its NUT variables (`LIST VAR`). */
export function readingFromNutVars(vars) {
  return makeReading({
    manufacturer: vars['device.mfr'] ?? vars['ups.mfr'],
    model: vars['device.model'] ?? vars['ups.model'],
    serial: vars['device.serial'] ?? vars['ups.serial'],
    firmware: vars['ups.firmware'],
    statusTokens: vars['ups.status'],
    batteryCharge: vars['battery.charge'],
    runtimeSeconds: vars['battery.runtime'],
    batteryVoltage: vars['battery.voltage'],
    batteryTemperature: vars['battery.temperature'] ?? vars['ups.temperature'],
    inputVoltage: vars['input.voltage'],
    inputFrequency: vars['input.frequency'],
    outputVoltage: vars['output.voltage'],
    load: vars['ups.load'],
    outputPower: vars['ups.realpower'] ?? vars['output.realpower'],
  });
}

/** Short English summary, published as the text state of the device. */
export function statusText(reading) {
  const base = {
    [UPS_STATUS.ONLINE]: 'Online',
    [UPS_STATUS.ON_BATTERY]: 'On battery',
    [UPS_STATUS.BYPASS]: 'On bypass',
    [UPS_STATUS.OFF]: 'Output off',
    [UPS_STATUS.UNKNOWN]: 'Unknown',
  }[reading.status];
  const extras = [];
  if (reading.batteryLow) {
    extras.push('low battery');
  }
  if (reading.replaceBattery) {
    extras.push('replace battery');
  }
  if (reading.overload) {
    extras.push('overload');
  }
  return extras.length > 0 ? `${base}, ${extras.join(', ')}` : base;
}
