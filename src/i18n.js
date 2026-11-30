// -----------------------------------------------------------------------------
// User-facing texts shown by the code (action messages, widget content), in
// the four languages of the manifest. Gladys picks the user's language from
// these multi-language objects; `en` is the mandatory fallback.
// -----------------------------------------------------------------------------

import { UPS_STATUS } from './ups/reading.js';

export const LANGUAGES = ['en', 'fr', 'de', 'es'];

export const STATUS_LABELS = {
  [UPS_STATUS.ONLINE]: { en: 'On mains', fr: 'Sur secteur', de: 'Netzbetrieb', es: 'En red' },
  [UPS_STATUS.ON_BATTERY]: {
    en: 'On battery',
    fr: 'Sur batterie',
    de: 'Batteriebetrieb',
    es: 'En batería',
  },
  [UPS_STATUS.BYPASS]: { en: 'On bypass', fr: 'En bypass', de: 'Bypass', es: 'En bypass' },
  [UPS_STATUS.OFF]: {
    en: 'Output off',
    fr: 'Sortie coupée',
    de: 'Ausgang aus',
    es: 'Salida apagada',
  },
  [UPS_STATUS.UNKNOWN]: { en: 'Unknown', fr: 'Inconnu', de: 'Unbekannt', es: 'Desconocido' },
};

export const TEXTS = {
  unreachable: { en: 'Unreachable', fr: 'Injoignable', de: 'Nicht erreichbar', es: 'Inaccesible' },
  reachable: { en: 'Reachable', fr: 'Joignable', de: 'Erreichbar', es: 'Accesible' },
  batteryNormal: { en: 'Normal', fr: 'Normale', de: 'Normal', es: 'Normal' },
  batteryLow: { en: 'Low', fr: 'Faible', de: 'Schwach', es: 'Baja' },
  replaceBattery: {
    en: 'Replace it',
    fr: 'À remplacer',
    de: 'Austauschen',
    es: 'Reemplazar',
  },
  noUps: {
    en: 'No UPS read yet: check the addresses in the configuration, then wait for the next read.',
    fr: "Aucun onduleur lu pour l'instant : vérifiez les adresses dans la configuration, puis attendez la prochaine lecture.",
    de: 'Noch keine USV gelesen: Prüfen Sie die Adressen in der Konfiguration und warten Sie auf die nächste Abfrage.',
    es: 'Aún no se ha leído ningún SAI: compruebe las direcciones en la configuración y espere a la siguiente lectura.',
  },
  noHosts: {
    en: 'Enter the address of a UPS network card or NUT server first.',
    fr: "Saisissez d'abord l'adresse d'une carte réseau d'onduleur ou d'un serveur NUT.",
    de: 'Geben Sie zuerst die Adresse einer USV-Netzwerkkarte oder eines NUT-Servers ein.',
    es: 'Introduzca primero la dirección de una tarjeta de red del SAI o de un servidor NUT.',
  },
  unknownUps: {
    en: 'This UPS is unknown to the integration.',
    fr: "Cet onduleur est inconnu de l'intégration.",
    de: 'Diese USV ist der Integration unbekannt.',
    es: 'La integración no conoce este SAI.',
  },
  refreshed: {
    en: 'UPS read again.',
    fr: 'Onduleurs relus.',
    de: 'USV neu gelesen.',
    es: 'SAI leídos de nuevo.',
  },
  batteryTestStarted: {
    en: 'Battery self-test started.',
    fr: 'Test de la batterie lancé.',
    de: 'Batterieselbsttest gestartet.',
    es: 'Autoprueba de batería iniciada.',
  },
  alarmMuted: {
    en: 'Audible alarm muted.',
    fr: 'Alarme sonore coupée.',
    de: 'Akustischer Alarm stummgeschaltet.',
    es: 'Alarma sonora silenciada.',
  },
  needsWriteCommunity: {
    en: 'Enter the SNMP write community in the configuration to send commands.',
    fr: "Renseignez la communauté SNMP d'écriture dans la configuration pour envoyer des commandes.",
    de: 'Geben Sie die SNMP-Schreib-Community in der Konfiguration ein, um Befehle zu senden.',
    es: 'Introduzca la comunidad SNMP de escritura en la configuración para enviar comandos.',
  },
  needsNutCredentials: {
    en: 'Enter the NUT username and password in the configuration to send commands.',
    fr: "Renseignez l'utilisateur et le mot de passe NUT dans la configuration pour envoyer des commandes.",
    de: 'Geben Sie NUT-Benutzer und -Passwort in der Konfiguration ein, um Befehle zu senden.',
    es: 'Introduzca el usuario y la contraseña de NUT en la configuración para enviar comandos.',
  },
};

/** "The UPS refused the command: <reason>" (the reason is technical, in English). */
export function commandFailed(reason) {
  const short = String(reason).slice(0, 120);
  return {
    en: `The UPS refused the command: ${short}`,
    fr: `L'onduleur a refusé la commande : ${short}`,
    de: `Die USV hat den Befehl abgelehnt: ${short}`,
    es: `El SAI rechazó el comando: ${short}`,
  };
}

/** One line per UPS: "Eaton 5PX: on mains, 100 %". */
function upsLine(name, reading, language) {
  const status = STATUS_LABELS[reading.status][language];
  const charge = reading.batteryCharge === null ? '' : `, ${Math.round(reading.batteryCharge)} %`;
  return `${name}: ${status.toLowerCase()}${charge}`;
}

/**
 * Message of the "Test the connection" action: what was read, what failed.
 * @param {{ name: string, reading: object | null }[]} found
 * @param {string[]} failed target keys that did not answer
 * @param {string[]} invalid entries of the configuration that are not addresses
 */
export function connectionReport(found, failed, invalid) {
  const parts = {
    en: [`${found.length} UPS read.`],
    fr: [`${found.length} onduleur(s) lu(s).`],
    de: [`${found.length} USV gelesen.`],
    es: [`${found.length} SAI leído(s).`],
  };
  for (const language of LANGUAGES) {
    for (const { name, reading } of found) {
      parts[language].push(upsLine(name, reading, language));
    }
  }
  if (failed.length > 0) {
    const list = failed.join(', ');
    parts.en.push(`No answer from: ${list}.`);
    parts.fr.push(`Pas de réponse de : ${list}.`);
    parts.de.push(`Keine Antwort von: ${list}.`);
    parts.es.push(`Sin respuesta de: ${list}.`);
  }
  if (invalid.length > 0) {
    const list = invalid.join(', ');
    parts.en.push(`Invalid addresses: ${list}.`);
    parts.fr.push(`Adresses invalides : ${list}.`);
    parts.de.push(`Ungültige Adressen: ${list}.`);
    parts.es.push(`Direcciones no válidas: ${list}.`);
  }
  return Object.fromEntries(LANGUAGES.map((language) => [language, parts[language].join(' ')]));
}
