// -----------------------------------------------------------------------------
// Dashboard widget `ups_status` (manifest `widgets`, Gladys 5.1+).
//
// One UPS at a glance: battery charge, runtime, load and power as LIVE tiles
// (bound to the device features, they follow the published states with no
// reload), the power source and battery health as a status list, and the
// three commands as buttons. The UPS is chosen per widget instance (setting
// `device`); without one, the first UPS found is shown.
// -----------------------------------------------------------------------------

import {
  WIDGET_BUTTON_STYLES,
  WIDGET_COLORS,
  createLogger,
} from '@gladysassistant/integration-sdk';
import { UPS_COMMANDS, runUpsCommand } from './actions.js';
import { FEATURE, idsOf } from './devices/ups.js';
import { STATUS_LABELS, TEXTS } from './i18n.js';
import { entryName } from './monitor.js';
import { UPS_STATUS } from './ups/reading.js';

const logger = createLogger({ name: 'widgets' });

// Widget key, as declared in the manifest `widgets` field.
export const UPS_STATUS_WIDGET = 'ups_status';

// Keys of the `button` actions of the content.
export const WIDGET_ACTIONS = {
  REFRESH: 'refresh',
  BATTERY_TEST: 'battery_test',
  MUTE_ALARM: 'mute_alarm',
};

const STATUS_COLORS = {
  [UPS_STATUS.ONLINE]: WIDGET_COLORS.SUCCESS,
  [UPS_STATUS.ON_BATTERY]: WIDGET_COLORS.DANGER,
  [UPS_STATUS.BYPASS]: WIDGET_COLORS.WARNING,
  [UPS_STATUS.OFF]: WIDGET_COLORS.DANGER,
  [UPS_STATUS.UNKNOWN]: WIDGET_COLORS.NEUTRAL,
};

// Live tiles, in display order. The content budget is 8 components: 4 tiles,
// the status list and the 3 buttons.
const TILES = [
  {
    feature: FEATURE.BATTERY_CHARGE,
    type: 'gauge',
    icon: 'battery-charging',
    label: { en: 'Battery', fr: 'Batterie', de: 'Batterie', es: 'Batería' },
  },
  {
    feature: FEATURE.RUNTIME,
    type: 'value',
    icon: 'clock',
    label: { en: 'Runtime', fr: 'Autonomie', de: 'Laufzeit', es: 'Autonomía' },
  },
  {
    feature: FEATURE.LOAD,
    type: 'value',
    icon: 'activity',
    label: { en: 'Load', fr: 'Charge', de: 'Last', es: 'Carga' },
  },
  {
    feature: FEATURE.OUTPUT_POWER,
    type: 'value',
    icon: 'zap',
    label: { en: 'Power', fr: 'Puissance', de: 'Leistung', es: 'Potencia' },
  },
];

function pickEntry(monitor, settings) {
  if (settings?.device) {
    return monitor.find(settings.device);
  }
  return monitor.list()[0];
}

function batteryStatus(reading) {
  if (reading.replaceBattery) {
    return { value: TEXTS.replaceBattery, color: WIDGET_COLORS.DANGER };
  }
  if (reading.batteryLow) {
    return { value: TEXTS.batteryLow, color: WIDGET_COLORS.WARNING };
  }
  return { value: TEXTS.batteryNormal, color: WIDGET_COLORS.SUCCESS };
}

function statusItems(entry) {
  const { reading } = entry;
  const reachable = entry.reachable && reading;
  const items = [
    {
      label: { en: 'UPS', fr: 'Onduleur', de: 'USV', es: 'SAI' },
      icon: 'server',
      value: entryName(entry).slice(0, 40),
      color: WIDGET_COLORS.NEUTRAL,
    },
    {
      label: { en: 'Connection', fr: 'Connexion', de: 'Verbindung', es: 'Conexión' },
      icon: 'wifi',
      value: reachable ? TEXTS.reachable : TEXTS.unreachable,
      color: reachable ? WIDGET_COLORS.SUCCESS : WIDGET_COLORS.DANGER,
    },
  ];
  if (!reading) {
    return items;
  }
  items.splice(
    1,
    0,
    {
      label: { en: 'Power source', fr: 'Alimentation', de: 'Stromquelle', es: 'Alimentación' },
      icon: 'power',
      value: STATUS_LABELS[reading.status],
      color: STATUS_COLORS[reading.status],
    },
    {
      label: { en: 'Battery', fr: 'Batterie', de: 'Batterie', es: 'Batería' },
      icon: 'battery',
      ...batteryStatus(reading),
    },
  );
  if (reading.inputVoltage !== null) {
    items.push({
      label: {
        en: 'Input voltage',
        fr: "Tension d'entrée",
        de: 'Eingangsspannung',
        es: 'Tensión de entrada',
      },
      icon: 'zap',
      value: `${reading.inputVoltage} V`,
      color: WIDGET_COLORS.NEUTRAL,
    });
  }
  if (reading.inputFrequency !== null) {
    items.push({
      label: {
        en: 'Input frequency',
        fr: "Fréquence d'entrée",
        de: 'Eingangsfrequenz',
        es: 'Frecuencia de entrada',
      },
      icon: 'activity',
      value: `${reading.inputFrequency} Hz`,
      color: WIDGET_COLORS.NEUTRAL,
    });
  }
  return items;
}

function buttons(entry) {
  const params = { device: entry.externalId };
  return [
    {
      type: 'button',
      label: { en: 'Refresh', fr: 'Actualiser', de: 'Aktualisieren', es: 'Actualizar' },
      icon: 'refresh-cw',
      style: WIDGET_BUTTON_STYLES.SECONDARY,
      action: { key: WIDGET_ACTIONS.REFRESH, params },
    },
    {
      type: 'button',
      label: {
        en: 'Battery test',
        fr: 'Tester batterie',
        de: 'Batterietest',
        es: 'Probar batería',
      },
      icon: 'check-circle',
      style: WIDGET_BUTTON_STYLES.SECONDARY,
      action: { key: WIDGET_ACTIONS.BATTERY_TEST, params, confirm: true },
    },
    {
      type: 'button',
      label: { en: 'Mute alarm', fr: "Couper l'alarme", de: 'Alarm stumm', es: 'Silenciar alarma' },
      icon: 'volume-x',
      style: WIDGET_BUTTON_STYLES.SECONDARY,
      action: { key: WIDGET_ACTIONS.MUTE_ALARM, params },
    },
  ];
}

/** The widget content for one UPS (or the empty state). */
export function buildUpsStatusContent(gladys, monitor, settings) {
  const entry = pickEntry(monitor, settings);
  if (!entry) {
    return {
      ttl_seconds: 60,
      components: [{ type: 'text', variant: 'body', text: TEXTS.noUps }],
    };
  }
  const components = [];
  if (entry.platformId) {
    const ids = idsOf(gladys, entry.platformId);
    for (const tile of TILES.filter(({ feature }) => entry.featureKeys.has(feature))) {
      components.push({
        type: tile.type,
        label: tile.label,
        icon: tile.icon,
        device_feature: ids.feature(tile.feature),
      });
    }
  }
  components.push({ type: 'status', items: statusItems(entry) });
  components.push(...buttons(entry));
  // The tiles are live; the status list changes on a transition, and the
  // monitor nudges the widget then (requestWidgetRefresh): the TTL is a
  // safety net.
  return { ttl_seconds: 120, components };
}

export const WIDGETS = {
  [UPS_STATUS_WIDGET]: {
    async get(gladys, { settings, monitor }) {
      logger.debug(`onWidgetGet <- ${UPS_STATUS_WIDGET}`);
      return buildUpsStatusContent(gladys, monitor, settings);
    },

    // `params` are those the content declared (never user input): the
    // device external id of the UPS shown.
    async action(_gladys, { actionKey, params, monitor }) {
      logger.info(`onWidgetAction <- ${UPS_STATUS_WIDGET}.${actionKey}`);
      if (actionKey === WIDGET_ACTIONS.REFRESH) {
        await monitor.refresh();
        return TEXTS.refreshed;
      }
      const command = {
        [WIDGET_ACTIONS.BATTERY_TEST]: UPS_COMMANDS.BATTERY_TEST,
        [WIDGET_ACTIONS.MUTE_ALARM]: UPS_COMMANDS.MUTE_ALARM,
      }[actionKey];
      if (!command) {
        // Throwing acks the action as failed: the message reaches the user.
        throw new Error(`Unknown widget action: ${actionKey}`);
      }
      // A refused command resolves its reason as the toast: a thrown error
      // would only reach the user in English.
      const { message } = await runUpsCommand(monitor, params.device, command);
      return message;
    },
  },
};

/**
 * Freshness nudge: ask the core to re-pull every widget now (rate-limited
 * core-side, dropped while disconnected).
 */
export function refreshWidgets(gladys) {
  for (const key of Object.keys(WIDGETS)) {
    gladys.requestWidgetRefresh(key);
  }
}
