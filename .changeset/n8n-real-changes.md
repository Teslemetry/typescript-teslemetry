---
"@teslemetry/n8n-nodes-teslemetry": patch
---

The Trigger node starts a workflow only when a vehicle value really changes. Before, a value received again unchanged started it too, such as about every 90 seconds while a vehicle slept, so a workflow that relied on those repeats no longer gets them. The Energy node's Set Gateway Power Limits operation now fails when the gateway did not apply the limits, which looked like success before.
