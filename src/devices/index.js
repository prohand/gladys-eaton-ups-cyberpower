// -----------------------------------------------------------------------------
// Device registry.
//
// The integration has one device type, the UPS (src/devices/ups.js): one
// Gladys device per UPS found behind the configured addresses. The devices
// are dynamic, built from the readings kept by the monitor (src/monitor.js),
// which also publishes their states and fires the scene triggers.
// -----------------------------------------------------------------------------

import * as ups from './ups.js';

export { ups };
export { SCENE_TRIGGER_KEYS } from '../monitor.js';

export const DEVICE_TYPES = [ups.DEVICE_TYPE];
