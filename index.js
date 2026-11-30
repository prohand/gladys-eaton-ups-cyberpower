// -----------------------------------------------------------------------------
// Entry point of the Eaton UPS / CyberPower integration.
//
// Role of this file: instantiate the SDK (connection, auth, reconnection are
// handled for you), register the handlers BEFORE connect() (src/app.js), and
// connect.
//
// The SDK reads GLADYS_HOST_API_URL, GLADYS_INTEGRATION_TOKEN and
// GLADYS_INTEGRATION_SELECTOR from the environment the supervisor provides.
// -----------------------------------------------------------------------------

import { GladysIntegration, logger } from '@gladysassistant/integration-sdk';
import { registerHandlers } from './src/app.js';

const gladys = new GladysIntegration();
registerHandlers(gladys);

// --- Startup -----------------------------------------------------------------
logger.info('Starting the Eaton UPS / CyberPower integration...');
gladys.connect().catch((err) => {
  logger.error('Initial connection failed', err);
  process.exit(1);
});
