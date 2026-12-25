---
"@teslemetry/api": patch
"@teslemetry/pro": patch
"@teslemetry/node-red-contrib-teslemetry": patch
---

Wall Connector charging history requested without a time zone now uses the site's own time zone, and "today" is the current day at the site, so Teslemetry can answer from its cache. Before, it used the time zone of the computer making the request. The first such request reads the site info once to learn the zone. Dates and time zones you give are sent unchanged.
