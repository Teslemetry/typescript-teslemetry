/**
 * Energy Site Accessory
 *
 * Represents a Tesla energy site (Powerwall/Solar) as a Homebridge accessory with multiple services
 */

import type { PlatformAccessory } from "homebridge";
import type { EnergyDetails, SseLiveStatus, SseSiteInfo } from "@teslemetry/api";
import type { TeslemetryPlatform } from "./platform.js";
import type { BaseEnergyService } from "./energy-services/base.js";

// Import services
import { EnergyInformationService } from "./energy-services/information.js";
import { EnergyBatteryService } from "./energy-services/battery.js";
import { BackupReserveService } from "./energy-services/backup-reserve.js";
import { StormWatchService } from "./energy-services/storm-watch.js";
import { OperationModeService } from "./energy-services/operation-mode.js";
import { GridChargingService } from "./energy-services/grid-charging.js";
import { GridOutageService } from "./energy-services/grid-outage.js";
import { StormWatchActiveService } from "./energy-services/storm-watch-active.js";
import { WallConnectorService } from "./energy-services/wall-connector.js";

/** WallConnectorService doesn't extend BaseEnergyService (its contact sensors
 *  are created lazily per DIN), but shares the same destroy() contract. */
type DestroyableService = BaseEnergyService | WallConnectorService;

/**
 * EnergyAccessory
 *
 * Manages all services for a single Tesla energy site
 */
export class EnergyAccessory {
  private readonly services: DestroyableService[] = [];
  private streamCleanup: Array<() => void> = [];

  constructor(
    private readonly platform: TeslemetryPlatform,
    private readonly accessory: PlatformAccessory,
    private readonly site: EnergyDetails,
  ) {
    this.platform.log.debug(
      `Initializing energy site accessory: ${this.site.name} (ID: ${this.site.id})`,
    );

    // Initialize all services
    this.initializeServices();

    this.fetchInitialState();

    // Consume the account stream this platform already opens for continuous updates
    this.setupStreamListeners();
  }

  /**
   * Initialize all energy site services
   */
  private initializeServices(): void {
    // Always include information service
    this.services.push(
      new EnergyInformationService(this.platform, this.accessory, this.site),
    );

    // Add Powerwall/battery services
    this.services.push(
      new EnergyBatteryService(this.platform, this.accessory, this.site),
    );

    // Add control services
    this.services.push(
      new BackupReserveService(this.platform, this.accessory, this.site),
    );
    this.services.push(
      new StormWatchService(this.platform, this.accessory, this.site),
    );
    this.services.push(
      new OperationModeService(this.platform, this.accessory, this.site),
    );
    this.services.push(
      new GridChargingService(this.platform, this.accessory, this.site),
    );
    this.services.push(
      new GridOutageService(this.platform, this.accessory, this.site),
    );
    this.services.push(
      new StormWatchActiveService(this.platform, this.accessory, this.site),
    );
    this.services.push(
      new WallConnectorService(this.platform, this.accessory, this.site),
    );

    this.platform.log.info(
      `Initialized ${this.services.length} services for ${this.site.name}`,
    );
  }

  /**
   * Fetch the site's current state once, so characteristics have a
   * deterministic value before the first stream event lands. The stream keeps
   * both documents current from then on.
   */
  private fetchInitialState(): void {
    this.site.api.getSiteInfo().catch((error) => {
      this.platform.log.warn(
        `Initial site info fetch failed for ${this.site.name}:`,
        error,
      );
    });

    this.site.api.getLiveStatus().catch((error) => {
      this.platform.log.warn(
        `Initial live status fetch failed for ${this.site.name}:`,
        error,
      );
    });
  }

  /**
   * Register persistent stream listeners for continuous energy site updates.
   *
   * Registered before any wait on stream data (no once()) so
   * TeslemetryEnergySiteStream's on-registration cache replay - which fires on
   * every reconnect - is never missed.
   */
  private setupStreamListeners(): void {
    const onLiveStatus = (event: SseLiveStatus) => {
      const liveStatus = {
        response: event.live_status,
      } as NonNullable<typeof this.site.api.cache.liveStatus>;

      this.site.api.cache.liveStatus = liveStatus;
      this.site.api.emit("liveStatus", liveStatus);
    };
    this.site.sse.on("live_status", onLiveStatus);
    this.streamCleanup.push(() => this.site.sse.off("live_status", onLiveStatus));

    // The stream sends site_info whole on connect and on every change, except the
    // tariffs. Merge rather than replace, to keep the tariffs from the REST response.
    const onSiteInfo = (event: SseSiteInfo) => {
      const siteInfo = {
        response: {
          ...this.site.api.cache.siteInfo?.response,
          ...event.site_info,
        },
      } as NonNullable<typeof this.site.api.cache.siteInfo>;

      this.site.api.cache.siteInfo = siteInfo;
      this.site.api.emit("siteInfo", siteInfo);
    };
    this.site.sse.on("site_info", onSiteInfo);
    this.streamCleanup.push(() => this.site.sse.off("site_info", onSiteInfo));

    this.platform.log.debug(`Started stream listeners for ${this.site.name}`);
  }

  /**
   * Reflect terminal stream health across every service that has an honest
   * HomeKit fault characteristic.
   */
  setStreamFault(faulted: boolean): void {
    for (const service of this.services) {
      if ("setStreamFault" in service) {
        service.setStreamFault(faulted);
      }
    }
  }

  /**
   * Cleanup all services and stop streaming
   */
  destroy(): void {
    this.platform.log.debug(`Destroying energy site accessory: ${this.site.name}`);

    // Stop stream listeners
    this.streamCleanup.forEach((stop) => stop());
    this.streamCleanup.length = 0;

    // Clean up services
    this.services.forEach((service) => service.destroy());
    this.services.length = 0;
  }
}
