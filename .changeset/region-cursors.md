---
"@teslemetry/api": minor
"@teslemetry/node-red-contrib-teslemetry": patch
---

The stream now resumes each region from its own position. Every event type carries the optional `region` (`na` or `eu`) the server names, and a reconnect sends the last `cursor` of each region back as `na_cursor` and `eu_cursor`, so vehicles streamed from the other region are no longer resent whole. Every connection also sends `local=false`, and a first connection sends `na_cursor=0` and `eu_cursor=0`. Against a server that sends no `region`, the stream keeps sending the last `cursor` received as before.
