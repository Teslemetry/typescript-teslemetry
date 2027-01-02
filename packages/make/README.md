# Teslemetry for Make

Start [Make](https://www.make.com) scenarios from Tesla vehicle and Powerwall events, and control both, through [Teslemetry](https://teslemetry.com).

## Connect

You need a Teslemetry account with a vehicle or an energy site. Add a Teslemetry module to a scenario, select **Add** next to the connection, sign in to Teslemetry and allow access. There is no key to copy.

## Triggers

Teslemetry calls Make when it sees an event. Vehicle events are instant. Energy site events can take about 30 seconds, because Teslemetry checks the site about that often.

- **Watch vehicle events:** plugged in, charging started, charging finished, charging stopped, battery below a level, arrived home, left home.
- **Watch energy site events:** grid lost, grid restored, Powerwall above a level, Powerwall below a level.

### Your streaming settings

Each vehicle event needs one field of the vehicle's data to be streamed to Teslemetry. If that field is not streamed yet, saving the webhook **adds it to the vehicle's streaming settings**. A field that is already there keeps its interval. The field stays when you delete the webhook; you can remove it in the [Teslemetry console](https://teslemetry.com/console).

| Event | Field |
| --- | --- |
| Plugged in, charging started, finished or stopped | `DetailedChargeState` |
| Battery below a level | `BatteryLevel` |
| Arrived home, left home | `LocatedAtHome` |

If the vehicle cannot stream the field, the webhook is not saved and Make shows the reason, such as a missing virtual key.

## Actions

- **Vehicles:** get telemetry, get legacy data, start or stop charging, set a charge limit, turn climate on or off, set a temperature, lock or unlock, open or close a trunk, vent or close windows, wake.
- **Energy sites:** get a status, set a Powerwall reserve, set a Powerwall mode.

A vehicle command uses 1 command credit, and 20 more if the vehicle is asleep and has to be woken. Getting telemetry is free and returns only the fields the vehicle streams. Use it unless your vehicle cannot stream. Getting legacy vehicle data uses up to 2 credits. Neither wakes the vehicle. Legacy data is free if Teslemetry's copy is under 20 minutes old or the vehicle is not online. Energy site modules use no credits.

## Make an API call

This module reads from the [Teslemetry API](https://api.teslemetry.com/docs) and sends most of its vehicle and energy commands. It refuses:

- starting the vehicle, PINs, valet mode, parental controls and erasing data
- time-of-use settings and direct commands to a Powerwall
- every other change, except to a vehicle's streaming settings
- a path with a query string; use the **Query String** field

It leaves Tesla's access tokens out of what it returns.
