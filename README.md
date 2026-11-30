# Eaton UPS / CyberPower

Monitor Eaton and CyberPower UPS from [Gladys Assistant](https://gladysassistant.com), on the local network: over SNMP for network cards (Eaton Network-M2/M3, Gigabit, ConnectUPS; CyberPower RMCARD; any RFC 1628 card), or through a NUT server for UPS plugged in USB. Power cuts, low battery and unreachable UPS fire scene triggers; a dashboard widget shows the essentials.

_Surveillez vos onduleurs Eaton et CyberPower depuis Gladys, en local (SNMP ou NUT)._

An external integration for [Gladys Assistant](https://gladysassistant.com), built with the official SDK [`@gladysassistant/integration-sdk`](https://github.com/GladysAssistant/integration-sdk-js) (`^0.16.1`), from the [official JavaScript template](https://github.com/GladysAssistant/integration-template-js).

> Status: first version. Follow the progress in the [issues](https://github.com/prohand/gladys-eaton-ups-cyberpower/issues).

## Install

From Gladys: **Integrations** → external integrations store → **Eaton UPS / CyberPower** → **Install**.

User documentation: [English](docs/en.md) · [Français](docs/fr.md) · [Deutsch](docs/de.md) · [Español](docs/es.md).

## Develop

```bash
npm install
npm test
npm run lint
npm run format:check
```

Edit in the browser: https://github.dev/prohand/gladys-eaton-ups-cyberpower · Open in a codespace: https://codespaces.new/prohand/gladys-eaton-ups-cyberpower

The Docker image is published by the **Release** workflow as `ghcr.io/prohand/gladys-eaton-ups-cyberpower:1.0.0`. SDK reference: [SDK README](https://github.com/GladysAssistant/integration-sdk-js#readme). Manifest and release process: [template README](https://github.com/GladysAssistant/integration-template-js#readme).

## License

[Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0)
