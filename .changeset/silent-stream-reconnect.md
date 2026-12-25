---
"@teslemetry/api": patch
"@teslemetry/node-red-contrib-teslemetry": patch
---

The stream now reconnects by itself when nothing arrives for 30 seconds, for example after a router restart. Before, a connection that went silent without closing could look connected for five minutes while no updates came. Calling `disconnect()` and then `connect()` without waiting no longer hangs the process.
