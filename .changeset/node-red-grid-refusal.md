---
"@teslemetry/node-red-contrib-teslemetry": minor
---

When a Powerwall refuses to go off-grid or reconnect to the grid through the cloud, the Energy Command node now raises an error with the reason, such as low energy, which a Catch node receives. Before, the refusal was sent on as if the command had worked, so existing flows may start to show errors.
