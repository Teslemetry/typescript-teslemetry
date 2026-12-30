---
"@teslemetry/api": patch
"@teslemetry/pro": patch
---

`getTariffPeriods` now returns the right `nextChange` and `upcoming` times during the hour that repeats when daylight saving ends. They could be an hour early, so already past, or an hour late.
