---
"@teslemetry/n8n-nodes-teslemetry": minor
---

The Trigger node's Live Status event no longer starts a workflow when only the reading's `timestamp` is new, so a workflow that logs every reading gets gaps while nothing changes. The Energy node's Set Island Mode operation now fails with the reason, such as low energy, when the gateway refuses. Before, a refusal looked like success, so existing workflows may start to show errors.
