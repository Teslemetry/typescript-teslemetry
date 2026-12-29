---
"@teslemetry/node-red-contrib-teslemetry": minor
---

`setChargingAmps` takes any whole number, so chargers above 48 A and currents below 5 A work. Every vehicle and energy command now sends a number given as text, such as `"16"`, as a number, and refuses blank text, `true` and `false` where it needs a number. `setTimeOfUseSettings` leaves out a blank optional number instead of sending 0. `config_json` now raises an error when the gateway does not apply every setting. Before, that looked like success, so existing flows may start to show errors.
