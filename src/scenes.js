// -----------------------------------------------------------------------------
// Scene actions (manifest `scene_actions`, Gladys 5.1+).
//
// Each handler receives the RESOLVED fields (a `"source": "devices"` field is
// the chosen device external_id) and resolves the declared `outputs`. A
// scene action is never a condition: a command the UPS refuses resolves
// `false` in its output, the scene author gates the next actions on it.
//
// Scene TRIGGERS go the other way: the monitor fires them on the transitions
// it observes (src/monitor.js). None is fired as a consequence of an action
// received here, so a scene can never loop through the integration.
// -----------------------------------------------------------------------------

import { createLogger } from '@gladysassistant/integration-sdk';
import { UPS_COMMANDS, runUpsCommand } from './actions.js';
import { runtimeMinutes } from './monitor.js';
import { statusText } from './ups/reading.js';

const logger = createLogger({ name: 'scenes' });

export const SCENE_ACTIONS = {
  // Read the UPS now; outputs the state of the chosen one (or the first).
  async refresh_ups(_gladys, { fields, monitor }) {
    logger.info(`Scene action refresh_ups <- ${fields.device ?? 'all'}`);
    await monitor.refresh();
    const entry = fields.device ? monitor.find(fields.device) : monitor.list()[0];
    if (!entry) {
      throw new Error('Unknown UPS');
    }
    const { reading } = entry;
    const outputs = { reachable: entry.reachable && entry.failures === 0 };
    if (reading) {
      outputs.on_battery = reading.onBattery;
      outputs.status = statusText(reading);
      if (reading.batteryCharge !== null) {
        outputs.battery_charge = reading.batteryCharge;
      }
      const runtime = runtimeMinutes(reading);
      if (runtime !== null) {
        outputs.runtime_minutes = runtime;
      }
    }
    return outputs;
  },

  async battery_test(_gladys, { fields, monitor }) {
    logger.info(`Scene action battery_test <- ${fields.device}`);
    const { ok } = await runUpsCommand(monitor, fields.device, UPS_COMMANDS.BATTERY_TEST);
    return { started: ok };
  },

  async mute_alarm(_gladys, { fields, monitor }) {
    logger.info(`Scene action mute_alarm <- ${fields.device}`);
    const { ok } = await runUpsCommand(monitor, fields.device, UPS_COMMANDS.MUTE_ALARM);
    return { muted: ok };
  },
};
