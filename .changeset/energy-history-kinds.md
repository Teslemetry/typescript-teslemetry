---
"@teslemetry/api": minor
"@teslemetry/pro": minor
---

`getCalendarHistory` also takes `self_consumption`, `power`, `soe` and `savings`, each with its own response type. Tesla documents only `backup` and `energy`, so the other four may change or be missing for a site. The history response types are now exported.
