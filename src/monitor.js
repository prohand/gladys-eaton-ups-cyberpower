// -----------------------------------------------------------------------------
// The UPS monitor: reads every configured UPS on its own timer, publishes the
// device states, fires the scene triggers on the transitions, and keeps the
// transport badge (local / unreachable) and the discovered devices up to date.
//
// Why its own timer rather than Gladys' `onPoll`: a power cut must be caught
// within seconds, the user picks the pace (10 s minimum), and the scene
// triggers fire even for a UPS not yet added in Gladys.
// -----------------------------------------------------------------------------

import { DEVICE_TRANSPORTS, createLogger } from '@gladysassistant/integration-sdk';
import { normalizeConfig } from './config.js';
import { parseTargets } from './ups/targets.js';
import { createReader } from './ups/reader.js';
import {
  availableFeatureKeys,
  buildDevice,
  deviceName,
  idsOf,
  platformIdOf,
  statesOf,
} from './devices/ups.js';

const defaultLogger = createLogger({ name: 'monitor' });

// Scene trigger keys, as declared in the manifest `scene_triggers`. Keys are
// forever: scenes store them.
export const SCENE_TRIGGERS = {
  POWER_OUTAGE: 'power_outage',
  POWER_RESTORED: 'power_restored',
  BATTERY_LOW: 'battery_low',
  UPS_OFFLINE: 'ups_offline',
};
export const SCENE_TRIGGER_KEYS = Object.values(SCENE_TRIGGERS);

// A UPS is declared unreachable after this many failed reads in a row: one
// lost UDP datagram is not an outage of the network card.
export const OFFLINE_AFTER_FAILURES = 2;

// publishChangedStates only sends what changed; a stable value (a UPS at
// 100 % for weeks) is re-sent this often so it stays recently dated.
const STATE_HEARTBEAT_MS = 30 * 60 * 1000;

const param = (device, name) => device.params?.find((entry) => entry.name === name)?.value;

export class UpsMonitor {
  /**
   * @param {import('@gladysassistant/integration-sdk').GladysIntegration} gladys
   * @param {object} [options]
   * @param {ReturnType<typeof createReader>} [options.reader]
   * @param {() => void} [options.onChange] called when what the widget shows changed
   */
  constructor(gladys, { reader = createReader(), onChange = () => {}, logger } = {}) {
    this.gladys = gladys;
    this.reader = reader;
    this.onChange = onChange;
    this.logger = logger ?? defaultLogger;
    this.config = normalizeConfig();
    this.targets = [];
    this.invalid = [];
    this.entries = new Map();
    this.timer = null;
    this.inflight = null;
    // Bumped on every configuration: a read started before it is stale.
    this.generation = 0;
    // Targets that failed their last read, to log a failure once.
    this.failingTargets = new Set();
    this.publishedDevices = null;
    this.publishedTransports = new Map();
  }

  /** Apply a (new) configuration. The next refresh reads the new targets. */
  setConfig(config) {
    this.config = config;
    const { targets, invalid } = parseTargets(config);
    const keys = new Set(targets.map((target) => target.key));
    for (const [key, entry] of this.entries) {
      if (!keys.has(entry.target.key)) {
        this.entries.delete(key);
      }
    }
    this.targets = targets;
    this.invalid = invalid;
    this.generation += 1;
    this.failingTargets.clear();
    this.reader.reset?.();
    this.publishedDevices = null;
    if (this.timer) {
      this.start();
    }
  }

  /** Read the UPS every `poll_frequency` seconds. */
  start() {
    this.stop();
    this.timer = setInterval(() => {
      this.refresh().catch((err) => this.logger.error('UPS refresh failed', err));
    }, this.config.poll_frequency * 1000);
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }

  /** Re-publish everything on the next refresh (after a reconnection). */
  forgetPublications() {
    this.publishedDevices = null;
    this.publishedTransports.clear();
  }

  /** The known UPS, in configuration order. */
  list() {
    return [...this.entries.values()];
  }

  /** The UPS of a Gladys device external id. */
  find(externalId) {
    return this.list().find((entry) => entry.externalId === externalId);
  }

  /**
   * Read every UPS now. Concurrent calls share the same read, unless the
   * configuration changed since it started: a new read then follows it.
   */
  refresh() {
    if (this.inflight && this.inflight.generation === this.generation) {
      return this.inflight;
    }
    const previous = this.inflight ?? Promise.resolve();
    const generation = this.generation;
    const read = previous
      .catch(() => {})
      .then(() => this.#refresh(generation))
      .finally(() => {
        if (this.inflight === read) {
          this.inflight = null;
        }
      });
    read.generation = generation;
    this.inflight = read;
    return read;
  }

  async #refresh(generation) {
    const results = await Promise.all(
      this.targets.map(async (target) => {
        try {
          return { target, upsList: await this.reader.read(target, this.config) };
        } catch (error) {
          return { target, error };
        }
      }),
    );
    if (generation !== this.generation) {
      // The configuration changed during the read: its targets may be gone.
      return this.list();
    }
    let changed = false;
    for (const { target, upsList, error } of results) {
      if (error) {
        if (!this.failingTargets.has(target.key)) {
          this.logger.warn(`Cannot read ${target.key}: ${error.message}`);
        }
        this.failingTargets.add(target.key);
      } else {
        this.failingTargets.delete(target.key);
      }
      const targetChanged = error
        ? await this.#onFailure(target)
        : await this.#onSuccess(target, upsList);
      changed = targetChanged || changed;
    }
    await this.#publishDevices();
    await this.#publishTransports();
    if (changed) {
      this.onChange();
    }
    return this.list();
  }

  async #onSuccess(target, upsList) {
    let changed = false;
    const seen = new Set();
    for (const { upsName, vendor, reading } of upsList) {
      const key = `${target.key}#${upsName ?? ''}`;
      seen.add(key);
      const platformId = platformIdOf(target, upsName, reading);
      const externalId = idsOf(this.gladys, platformId).device;
      let entry = this.entries.get(key);
      if (!entry || entry.externalId !== externalId) {
        entry = {
          key,
          target,
          upsName,
          platformId,
          externalId,
          featureKeys: new Set(),
          reading: null,
          reachable: false,
          failures: 0,
          onBatterySince: null,
          lastSeen: null,
        };
        this.entries.set(key, entry);
      }
      const previous = entry.reading;
      const wasReachable = entry.reachable;
      Object.assign(entry, {
        vendor,
        platformId,
        reading,
        reachable: true,
        failures: 0,
        lastSeen: new Date().toISOString(),
      });
      for (const featureKey of availableFeatureKeys(reading)) {
        entry.featureKeys.add(featureKey);
      }
      if (!wasReachable) {
        this.logger.info(`${deviceName(entry)} (${target.key}) is reachable`);
      }
      changed =
        changed ||
        !previous ||
        !wasReachable ||
        previous.status !== reading.status ||
        previous.batteryLow !== reading.batteryLow ||
        previous.replaceBattery !== reading.replaceBattery;
      await this.#fireTransitions(entry, previous);
      await this.#publishStates(entry);
    }
    // A UPS a NUT server no longer lists is gone from it.
    for (const entry of this.list()) {
      if (entry.target.key === target.key && !seen.has(entry.key)) {
        changed = this.#markFailure(entry) || changed;
      }
    }
    return changed;
  }

  async #onFailure(target) {
    let entries = this.list().filter((entry) => entry.target.key === target.key);
    if (entries.length === 0) {
      entries = this.#entriesFromCreatedDevices(target);
    }
    let changed = false;
    for (const entry of entries) {
      const wasReachable = entry.reachable;
      changed = this.#markFailure(entry) || changed;
      if (wasReachable && !entry.reachable && entry.reading) {
        await this.#fireEvent(SCENE_TRIGGERS.UPS_OFFLINE, entry, {});
      }
    }
    return changed;
  }

  #markFailure(entry) {
    entry.failures += 1;
    if (entry.reachable && entry.failures >= OFFLINE_AFTER_FAILURES) {
      entry.reachable = false;
      return true;
    }
    return false;
  }

  /**
   * A target unreachable since the start: the UPS the user already created
   * for it are still known to Gladys (their PROTOCOL / HOST / UPS_NAME
   * params), so their badge can turn to "unreachable".
   */
  #entriesFromCreatedDevices(target) {
    const devices = (this.gladys.devices ?? []).filter(
      (device) =>
        param(device, 'PROTOCOL') === target.protocol &&
        param(device, 'HOST') === target.host &&
        (!target.upsName || param(device, 'UPS_NAME') === target.upsName),
    );
    return devices.map((device) => {
      const upsName = param(device, 'UPS_NAME') ?? null;
      const entry = {
        key: `${target.key}#${upsName ?? ''}`,
        target,
        upsName,
        platformId: null,
        externalId: device.external_id,
        name: device.name,
        featureKeys: new Set(),
        reading: null,
        // Counted as reachable once, so the first failures turn it off.
        reachable: true,
        failures: 0,
        onBatterySince: null,
        lastSeen: null,
      };
      this.entries.set(entry.key, entry);
      return entry;
    });
  }

  async #fireTransitions(entry, previous) {
    const { reading } = entry;
    if (!previous) {
      // First read since the start: a UPS already on battery fires nothing
      // (the outage started before), but its duration is counted from now.
      entry.onBatterySince = reading.onBattery ? Date.now() : null;
      return;
    }
    if (!previous.onBattery && reading.onBattery) {
      entry.onBatterySince = Date.now();
      await this.#fireEvent(SCENE_TRIGGERS.POWER_OUTAGE, entry, {
        battery_charge: reading.batteryCharge,
        runtime_minutes: runtimeMinutes(reading),
      });
    }
    if (previous.onBattery && !reading.onBattery) {
      const since = entry.onBatterySince;
      entry.onBatterySince = null;
      await this.#fireEvent(SCENE_TRIGGERS.POWER_RESTORED, entry, {
        outage_seconds: since === null ? null : Math.round((Date.now() - since) / 1000),
        battery_charge: reading.batteryCharge,
      });
    }
    if (!previous.batteryLow && reading.batteryLow) {
      await this.#fireEvent(SCENE_TRIGGERS.BATTERY_LOW, entry, {
        battery_charge: reading.batteryCharge,
        runtime_minutes: runtimeMinutes(reading),
      });
    }
  }

  async #fireEvent(key, entry, data) {
    // `device` is what a `"source": "devices"` filter stores; `ups_name` lets
    // a scene write "{{triggerEvent.data.ups_name}} is on battery".
    const payload = { device: entry.externalId, ups_name: entryName(entry), ...data };
    this.logger.info(`Scene event ${key} <- ${payload.ups_name}`);
    try {
      await this.gladys.publishSceneEvent(key, payload);
    } catch (err) {
      this.logger.error(`Scene event ${key} refused`, err);
    }
  }

  async #publishStates(entry) {
    const states = statesOf(this.gladys, entry);
    if (states.length === 0) {
      return;
    }
    try {
      await this.gladys.publishChangedStates(states, { heartbeat: STATE_HEARTBEAT_MS });
    } catch (err) {
      this.logger.error(`States of ${entryName(entry)} refused`, err);
    }
  }

  /** The discovery payload: every UPS read at least once. */
  buildDiscoveredDevices() {
    const devices = new Map();
    for (const entry of this.list()) {
      if (entry.platformId && entry.featureKeys.size > 0 && !devices.has(entry.externalId)) {
        devices.set(entry.externalId, buildDevice(this.gladys, entry));
      }
    }
    return [...devices.values()];
  }

  async #publishDevices() {
    const devices = this.buildDiscoveredDevices();
    const serialized = JSON.stringify(devices);
    if (serialized === this.publishedDevices) {
      return;
    }
    try {
      await this.gladys.publishDiscoveredDevices(devices);
      this.publishedDevices = serialized;
    } catch (err) {
      this.logger.error('Discovered devices refused', err);
    }
  }

  async #publishTransports() {
    const changes = [];
    for (const entry of this.list()) {
      if (entry.reachable && !entry.reading) {
        // Known from its Gladys device only, not read yet: nothing to tell.
        continue;
      }
      const transport = entry.reachable ? DEVICE_TRANSPORTS.LOCAL : DEVICE_TRANSPORTS.UNREACHABLE;
      if (this.publishedTransports.get(entry.externalId) !== transport) {
        changes.push({ external_id: entry.externalId, transport });
      }
    }
    if (changes.length === 0) {
      return;
    }
    try {
      await this.gladys.publishTransports(changes);
      for (const { external_id: externalId, transport } of changes) {
        this.publishedTransports.set(externalId, transport);
      }
    } catch (err) {
      this.logger.error('Transports refused', err);
    }
  }

  /** Publish the discovered devices again, now (Gladys' "Scan" button). */
  async publishDiscoveredDevices() {
    this.publishedDevices = null;
    await this.#publishDevices();
  }
}

export function runtimeMinutes(reading) {
  return reading?.runtimeSeconds === null || reading?.runtimeSeconds === undefined
    ? null
    : Math.round(reading.runtimeSeconds / 60);
}

/** The name of a UPS, also for one only known from its Gladys device. */
export function entryName(entry) {
  return entry.reading ? deviceName(entry) : (entry.name ?? deviceName(entry));
}
