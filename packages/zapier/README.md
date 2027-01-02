# Teslemetry for Zapier

Starts Zaps from your vehicle and Powerwall, and controls them from any other app on Zapier. The integration is private: ask [Teslemetry](https://teslemetry.com) for an invitation.

## Setup

1. Open the invitation link and add Teslemetry to your Zapier account.
2. Make a Zap, choose Teslemetry, and sign in to Teslemetry when Zapier asks. Zapier can then use your whole Teslemetry account until you remove the connection in the Teslemetry console.
3. Choose the vehicle or energy site in each step.

**Turning on a Zap can change your vehicle's streaming settings.** A vehicle trigger needs one field to be streaming: `DetailedChargeState`, `BatteryLevel` or `LocatedAtHome`. If yours is missing it, the integration adds it for you and keeps any interval you have set. It stays there when you turn the Zap off. Removing it in Teslemetry stops the Zap's events.

## Triggers

| Trigger | Starts when |
| --- | --- |
| Vehicle Plugged In | A charge cable is plugged in |
| Charging Started, Charging Finished, Charging Stopped | Charging starts, reaches the limit, or ends before it |
| Vehicle Battery Below Level | The battery falls below the level you choose |
| Vehicle Arrived Home, Vehicle Left Home | The vehicle arrives at or leaves the home saved in its active driver profile |
| Grid Lost, Grid Restored | A power cut starts or ends |
| Powerwall Above Level, Powerwall Below Level | The Powerwall's charge passes the level you choose |

Vehicle triggers are instant. Energy site triggers can take about 30 seconds, because Teslemetry checks the site about that often. No trigger uses command credits. Turning on a Zap does not start it for the present state: a battery already below the level starts it only after rising and falling again.

## Actions

- **Charging**: Start Charging, Stop Charging, Set Charge Limit
- **Climate**: Turn Climate On, Turn Climate Off, Set Temperature
- **Doors and windows**: Lock Vehicle, Unlock Vehicle, Open Front Trunk, Open or Close Rear Trunk, Vent Windows, Close Windows
- **Wake Vehicle**
- **Powerwall**: Set Powerwall Reserve, Set Powerwall Mode
- **Status**: Get Vehicle Telemetry, Get Legacy Vehicle Data, Get Energy Site Status

A vehicle command uses 1 command credit, and 20 more if the vehicle is asleep and has to be woken. Getting vehicle telemetry is free and returns only the fields the vehicle streams. Use it unless your vehicle cannot stream. Getting legacy vehicle data uses up to 2 credits. Neither wakes the vehicle. Legacy data is free if Teslemetry's copy is under 20 minutes old or the vehicle is not online. Energy site actions use no credits.

## Development

```bash
pnpm --filter @teslemetry/zapier test
pnpm --filter @teslemetry/zapier verify:package  # check the definition, build the upload and load it
```

Releases are uploaded from CI: see [RELEASE.md](../../RELEASE.md).
