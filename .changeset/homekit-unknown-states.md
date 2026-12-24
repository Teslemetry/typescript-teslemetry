---
"homebridge-teslemetry": patch
---

HomeKit no longer shows a door or Sentry Mode state the vehicle has not reported. Each door sensor shows a fault after Homebridge starts, until the vehicle first reports that door. Sentry Mode keeps its last known state when the vehicle reports it as unknown, instead of turning on. Door updates no longer log an error.
