# n8n Teslemetry Integration

[![npm version](https://img.shields.io/npm/v/@teslemetry/n8n-nodes-teslemetry.svg)](https://www.npmjs.com/package/@teslemetry/n8n-nodes-teslemetry)
[![License](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)

n8n community nodes for controlling Tesla vehicles and energy sites via the [Teslemetry](https://teslemetry.com) API.

## Features

- 🚗 **Vehicle Control**: Lock/unlock, climate, charging, navigation, and more
- ⚡ **Energy Management**: Monitor and control Powerwall and Solar systems
- 📡 **Change Events**: Trigger workflows when vehicle telemetry or energy site status changes

## Installation

### Community Nodes Installation (Recommended)

1. In your n8n instance, go to **Settings** → **Community Nodes**
2. Search for `@teslemetry/n8n-nodes-teslemetry`
3. Click **Install**
4. Restart n8n

### Manual Installation

```bash
npm install @teslemetry/n8n-nodes-teslemetry
```

For self-hosted n8n instances, you can also install via:

```bash
cd ~/.n8n/nodes
npm install @teslemetry/n8n-nodes-teslemetry
```

Then restart your n8n instance.

## Prerequisites

1. **Teslemetry Account**: Sign up at [teslemetry.com](https://teslemetry.com)
2. **Access Token**: Generate an API access token from your Teslemetry dashboard
3. **Tesla Virtual Key**: Configure virtual key access for your vehicle(s)

## Configuration

1. In n8n, add a new credential of type **Teslemetry API**
2. Enter your Teslemetry access token
3. Save the credential

## Nodes

### Teslemetry Vehicle
Perform operations on your Tesla vehicles. Operations are grouped by resource: **Vehicle**, **Doors and Closure**, **Climate**, **Charging**, **Display**, **Light**, **Media**, **Power** and **Security**.

**Operations:**
- **Get Vehicle Data**: Retrieves comprehensive data.
- **Wake Up**: Wakes up the vehicle.
- **Flash Lights**: Flashes the headlights.
- **Honk Horn**: Honks the horn.
- **Lock/Unlock Doors**: Controls door locks.
- **Remote Start**: Enables keyless driving.
- **Actuate Trunk**: Opens/Closes front or rear trunk.
- **Climate Control**: Start/Stop HVAC, Set Temps, Seat Heaters, Steering Wheel Heater.
- **Charging**: Start/Stop, Open/Close Port, Set Limit, Set Amps.
- **Sentry Mode**: Enable/Disable Sentry Mode.
- **Homelink**: Trigger Homelink.
- **Navigation Request**: Send a destination to the vehicle navigation.
- **Navigate to Coordinates, Supercharger or Waypoints**: Start navigation, or add a stop to the current trip.
- **Ping, Save Dashcam Clip, Send Calendar Entries, Set Suspension Level, Set Tent Mode, Set Vehicle Name, Cancel State-of-Health Test**: Other general commands.
- **Move Several**: Move several doors, trunks, the charge port or the tonneau at once. **Auto Secure Vehicle** secures the vehicle.
- **Set Multiple Seat Heaters** and **Set HVAC Recirculation**: More climate control.
- **Battery Preconditioning**: Start or stop warming the battery for fast charging. Needs vehicle firmware 2026.44 or later.
- **Charging Sites**: Get Nearby Charging Sites, and get, add or remove the Powerwall sites (managed charging sites) the vehicle charges on solar at.
- **Get Charge on Solar** and **Get Rate Tariff**: Read the settings stored on the vehicle.
- **Display**: Set the distance, energy, temperature, time and tire pressure units shown in the vehicle.
- **Light**: Start or stop a light show, and control the lightbar, zone lights, truck bed light and trailer light test.
- **Media**: Play or pause, change track or favorite, turn the volume down, play a boombox sound or a video.
- **Power**: Powershare feature, request and discharge limit, low power mode, keep accessory power, and the Cybertruck outlets and power feeds with their battery limits.
- **Security**: Guest Mode, Valet Mode, PIN to Drive, speed limit mode and parental controls. A PIN typed into the node is saved in the workflow, so anyone who can open or export the workflow can read it.

### Teslemetry Energy
Interact with Tesla Energy sites (Solar/Powerwall). Operations are grouped by resource: **Status**, **Setting**, **Backup Event** and **Gateway**.

**Operations:**
- **Get Live Status**: Live power usage details.
- **Get Site Info**: Configuration and site details.
- **Get Tariff**: Time-of-use rate schedule.
- **Get Programs**: The site's programs.
- **Set Backup Reserve**: Set the battery reserve percentage.
- **Set Operation Mode**: Self Consumption, Backup, or Autonomous.
- **Set Storm Mode**: Enable/Disable Storm Mode.
- **Grid Import/Export**: Configure grid export rules.
- **Off-Grid Reserve**: Set vehicle charging reserve for off-grid operation.
- **Dispatch Battery Power**: Charge or discharge the Powerwall at a set power (W, positive discharges, negative charges) for a set duration (1 to 86400 seconds). The battery returns to normal by itself when the duration ends, and a new dispatch replaces the previous one.
- **Resume Battery Operation**: End a dispatch early.
- **Set Island Mode**: Go off-grid or reconnect to the grid. Going off-grid runs the whole home from the battery until you reconnect. The node fails with the reason when the gateway refuses, for example because the battery is low. Check `island_status` from Get Live Status afterwards.
- **Set Gateway Power Limits**: Set the grid export limit (kW, -1000 to 0), the grid import limit (kW, 0 to 1000) and whether solar may be curtailed to hold the export limit. Settings you do not add stay as they are. The node fails when the gateway does not apply all of them; run **Get Config File** to check the limits before trying again.
- **Set Time-of-Use Tariff**: Replace the site's tariff, in the `tariff_content_v2` format Get Tariff returns.
- **Schedule, Cancel and Get Backup Events**: Put the Powerwall in backup mode for a set time.
- **Gateway**: Read system information, networking, cellular, configuration, the device certificate, authorized clients and the signed commands public key; scan for Wi-Fi; check the internet connection and firmware updates.

Teslemetry signs the dispatch, island mode, backup event and power limit operations, and most Gateway operations. For these the site list shows only sites with Teslemetry's key verified on the gateway (from the Teslemetry console).

### Teslemetry Trigger
A polling trigger: it checks Teslemetry on the node's **Poll Times** schedule (every minute by default) and starts the workflow once for each value that changed since the previous check. The first check after you activate the workflow only records the current values. A manual test run returns the current values.

A vehicle value counts as changed only when the value itself differs. Teslemetry receives many values again without a change, which updates `createdAt`, and the `timestamp` and `gps_as_of` times inside Vehicle Data, but does not start the workflow. A new time inside an alert or error does start it. The item still carries the `createdAt` of the value it reports.

**Vehicle events** read the vehicle's cached telemetry (`GET /api/1/vehicles/{vin}/telemetry`). This read never wakes the vehicle, never calls Tesla, and costs no credits, so a short poll interval is free. The vehicle must stream the fields you watch (add them in the Teslemetry console).
- **Any Change**: Any change to the topics below
- **Data**: Any telemetry field changed (the item lists only the changed fields)
- **Signal**: One telemetry field changed (choose the field)
- **State**: The vehicle went online, asleep or offline
- **Connectivity**: A network interface connected or disconnected
- **Alerts**, **Errors**, **Vehicle Data**: The topic's cached value changed

**Energy site events** read the site's `live_status` or `site_info`. Teslemetry serves both from its own cache, which it refreshes about every 30 seconds (live status) and every 5 minutes (site info), so polling faster than that returns the same values. Credits are charged only when Teslemetry fetches fresh data from Tesla, not for cache reads.
- **Live Status**: Power flows, battery level and grid status. Any difference starts the workflow, even 1 W, except a new `timestamp` alone
- **Site Info**: Settings such as backup reserve and operation mode
- **Tariff Content**: The site tariff changed, or was removed (`tariff_content_v2: null`)

Earlier versions streamed events over Server-Sent Events (SSE). n8n Cloud does not allow the long-lived reconnecting connection a stream needs, so the trigger now polls. The stream-only events **Credits**, **Config** and **Energy Totals**, and the "all vehicles"/"all sites" choice, are no longer available.

## Usage Examples

### Example 1: Lock Vehicle When Leaving Home

1. Add a **Teslemetry Vehicle** node
2. Select your vehicle VIN
3. Choose operation: **Lock Doors**
4. Trigger this workflow based on your location or schedule

### Example 2: Start Climate Control Before Departure

1. Add a **Schedule Trigger** for your departure time
2. Add a **Teslemetry Vehicle** node
3. Select operation: **Start HVAC**
4. Set desired temperatures

### Example 3: Monitor Charging Status

1. Add a **Teslemetry Trigger** node
2. Set event type to **Signal** and the field to `DetailedChargeState`
3. Add an **IF** node that checks `{{ $json.value }}` is `DetailedChargeStateComplete`
4. Send a notification when charging completes

### Example 4: Alert on Low Battery

1. Add a **Teslemetry Trigger** node
2. Set event type to **Signal**
3. Select the field `BatteryLevel`
4. Add an **IF** node to check if `{{ $json.value }}` < 20
5. Send notification via email/SMS

## Resources

- **Teslemetry Documentation**: https://teslemetry.com/docs
- **API Reference**: https://teslemetry.com/docs
- **Support**: https://github.com/Teslemetry/typescript-teslemetry/issues

## License

MIT License - see [LICENSE](LICENSE) file for details

## Contributing

Contributions are welcome! Please see the [main repository](https://github.com/Teslemetry/typescript-teslemetry) for contribution guidelines.