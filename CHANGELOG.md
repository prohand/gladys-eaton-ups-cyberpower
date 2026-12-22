# Changelog

All notable changes to this integration are documented in this file. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
uses [semantic versioning](https://semver.org/).

Describe each change under `## [Unreleased]` as you make it. The Release
workflow moves that section under the version it ships, and the section becomes
the notes of the version's GitHub Release.

## [Unreleased]

## [1.1.1] - 2026-12-22

- Maintenance release, no functional change.

## [1.1.0] - 2026-11-30

### Added

- First version of the Eaton UPS / CyberPower integration, created from the Gladys JavaScript template.
- Local monitoring of Eaton and CyberPower UPS, without cloud: over SNMP v1/v2c for network cards (Eaton Network-M2/M3, Gigabit, ConnectUPS through the XUPS-MIB; CyberPower RMCARD through the CPS-MIB; any card through the standard UPS-MIB, RFC 1628), and through a NUT server (Network UPS Tools) for UPS plugged in USB.
- One device per UPS, identified by its serial number: on battery, battery low, battery charge, runtime, load, output power, input, output and battery voltages, battery temperature and status, published as the UPS reports them.
- Read on the integration's own timer (30 s by default, 10 s minimum), with a local / unreachable transport badge per UPS.
- Scene triggers: power outage, power restored, UPS battery low, UPS unreachable.
- Scene actions: read the UPS, start a battery test, mute the alarm.
- Dashboard widget "UPS status": live battery, runtime, load and power tiles, power source and battery health, refresh, battery test and mute buttons.
- "Test the connection" action in the configuration screen.
- Documentation in English, French, German and Spanish, and a cover image.

### Changed

- `@gladysassistant/integration-sdk` checked at its latest version, 0.16.1 (already the one of the template).

### Removed

- The template's demonstration devices (weather station, switch, light, plug, motion sensor, camera), the Open-Meteo example and their manifest entries, tests and documentation.

[Unreleased]: https://github.com/prohand/gladys-eaton-ups-cyberpower/compare/v1.1.1...HEAD
[1.1.1]: https://github.com/prohand/gladys-eaton-ups-cyberpower/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/prohand/gladys-eaton-ups-cyberpower/releases/tag/v1.1.0
