// -----------------------------------------------------------------------------
// SDK wiring: every handler of the integration, registered on the client
// passed in (the real one in index.js, the SDK's fake Gladys in the tests).
// It holds NO protocol logic: the UPS are read by the monitor
// (src/monitor.js), the operations live in src/actions.js, src/scenes.js and
// src/widgets.js.
// -----------------------------------------------------------------------------

import { logger } from '@gladysassistant/integration-sdk';
import { normalizeConfig } from './config.js';
import { UpsMonitor } from './monitor.js';
import { MANIFEST_ACTIONS } from './actions.js';
import { SCENE_ACTIONS } from './scenes.js';
import { WIDGETS, refreshWidgets } from './widgets.js';

/**
 * Register the handlers. Call it BEFORE `gladys.connect()`.
 * @param {import('@gladysassistant/integration-sdk').GladysIntegration} gladys
 * @param {object} [options]
 * @param {object} [options.reader] UPS reader (src/ups/reader.js), injected by the tests
 * @returns {UpsMonitor}
 */
export function registerHandlers(gladys, { reader } = {}) {
  // Reads the UPS on its own timer; nudges the dashboard widget on a change.
  const monitor = new UpsMonitor(gladys, { reader, onChange: () => refreshWidgets(gladys) });

  // --- Discovery: the user clicked "Scan" in Gladys -------------------------
  gladys.onScanRequest(async () => {
    logger.info('onScanRequest -> reading the UPS');
    await monitor.refresh();
    await monitor.publishDiscoveredDevices();
  });

  // --- Manifest actions: buttons of the Configuration screen ----------------
  for (const [actionKey, handler] of Object.entries(MANIFEST_ACTIONS)) {
    gladys.onAction(actionKey, (fields) => handler(gladys, { fields, monitor }));
  }

  // --- Scene actions --------------------------------------------------------
  // Scene TRIGGERS need no handler: the monitor fires them (publishSceneEvent).
  for (const [actionKey, handler] of Object.entries(SCENE_ACTIONS)) {
    gladys.onSceneAction(actionKey, (fields) => handler(gladys, { fields, monitor }));
  }

  // --- Dashboard widgets ----------------------------------------------------
  for (const [widgetKey, widget] of Object.entries(WIDGETS)) {
    gladys.onWidgetGet(widgetKey, (request) => widget.get(gladys, { ...request, monitor }));
    gladys.onWidgetAction(widgetKey, (actionKey, params, { settings }) =>
      widget.action(gladys, { actionKey, params, settings, monitor }),
    );
  }

  // --- Configuration updated by the user ------------------------------------
  gladys.onConfigUpdated(async (newConfig) => {
    logger.info('onConfigUpdated -> new configuration received');
    monitor.setConfig(normalizeConfig(newConfig));
    await monitor.refresh();
    await reportConnectionStatus();
    refreshWidgets(gladys);
  });

  // --- Connection lifecycle -------------------------------------------------
  gladys.on('connected', async () => {
    try {
      monitor.setConfig(normalizeConfig(await gladys.getConfig()));
      // The publications sent before a disconnection may be lost: send all again.
      monitor.forgetPublications();
      await monitor.refresh();
      monitor.start();
      await reportConnectionStatus();
      refreshWidgets(gladys);
    } catch (err) {
      logger.error('Post-connection initialization failed', err);
      await gladys
        .setConnectionStatus(false, {
          en: 'Initialization failed, check the integration logs.',
          fr: "L'initialisation a échoué, consultez les logs de l'intégration.",
          de: 'Initialisierung fehlgeschlagen, prüfen Sie die Logs der Integration.',
          es: 'La inicialización ha fallado, consulte los registros de la integración.',
        })
        .catch(() => {});
    }
  });

  gladys.on('disconnected', () => {
    monitor.stop();
  });

  // Application-level status of the Configuration screen: connected when at
  // least one UPS answers.
  async function reportConnectionStatus() {
    const entries = monitor.list();
    if (monitor.targets.length === 0) {
      await gladys.setConnectionStatus(false, {
        en: 'Enter the address of a UPS network card or NUT server.',
        fr: "Saisissez l'adresse d'une carte réseau d'onduleur ou d'un serveur NUT.",
        de: 'Geben Sie die Adresse einer USV-Netzwerkkarte oder eines NUT-Servers ein.',
        es: 'Introduzca la dirección de una tarjeta de red del SAI o de un servidor NUT.',
      });
      return;
    }
    if (entries.some((entry) => entry.reachable && entry.reading)) {
      await gladys.setConnectionStatus(true);
      return;
    }
    await gladys.setConnectionStatus(false, {
      en: 'No UPS answers: check the addresses, the protocol and the SNMP community.',
      fr: 'Aucun onduleur ne répond : vérifiez les adresses, le protocole et la communauté SNMP.',
      de: 'Keine USV antwortet: Prüfen Sie Adressen, Protokoll und SNMP-Community.',
      es: 'Ningún SAI responde: compruebe las direcciones, el protocolo y la comunidad SNMP.',
    });
  }

  // --- Graceful shutdown ----------------------------------------------------
  gladys.handleShutdown((signal) => {
    logger.info(`Received ${signal} -> graceful shutdown`);
    monitor.stop();
  });

  return monitor;
}
