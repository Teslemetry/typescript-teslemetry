---
"@teslemetry/pro": minor
---

The stream now resumes each region from its own position. Every event type carries the optional `region` (`na` or `eu`) the server names, and a reconnect sends the last `cursor` of each region back as `na_cursor` and `eu_cursor`, so products streamed from the other region are no longer resent whole. Every connection also sends `local=false`, and a first connection sends `na_cursor=0` and `eu_cursor=0`. Against a server that sends no `region`, the stream keeps sending the last `cursor` received as before.

`sse.cursor` and the `stream.cursor` option now take a per-region shape, `TeslemetryStreamCursor`: an object with one cursor per region, such as `{ na: 1520, eu: 87 }`. `sse.cursor` is read-only. A number stored by an earlier version is still accepted and sent as `cursor`, which resumes only the region serving the stream. Code that reads `sse.cursor` as a number must accept the object form.
