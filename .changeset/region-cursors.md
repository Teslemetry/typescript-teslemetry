---
"@teslemetry/api": minor
"@teslemetry/node-red-contrib-teslemetry": patch
---

The stream now resumes each region from its own position. The new `vehicle_metadata` event (`{ vehicle_metadata: { region }, vin, createdAt }`) names the region (`na` or `eu`) whose cache a vehicle's `cursor` values count, for the rest of the connection or until the next one for that vehicle. The stream keeps the last cursor of each region and sends them back on reconnect as `na_cursor` and `eu_cursor`, so vehicles streamed from the other region are no longer resent whole. `vehicle_metadata` is emitted as its own event on the stream and on the vehicle's stream. Until a server sends it, the `region` an event carries is used instead; a cursor with neither is not kept. Every connection also sends `local=false`, and a first connection sends `na_cursor=0` and `eu_cursor=0`.
