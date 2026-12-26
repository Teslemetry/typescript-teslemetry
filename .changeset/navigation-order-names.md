---
"@teslemetry/api": patch
"@teslemetry/node-red-contrib-teslemetry": minor
---

The command catalog follows the current API. In Node-RED, the `order` of `navigation_gps_request` and `navigation_sc_request` can be a number (0 to 3) or a name (`replace`, `prepend` or `append`), and the editor lists both. The `days_of_week` of `add_charge_schedule` can be a list of days or a number from 1 to 127, and a number typed as text is sent as a number.
