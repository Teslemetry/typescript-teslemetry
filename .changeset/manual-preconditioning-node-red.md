---
"@teslemetry/node-red-contrib-teslemetry": minor
---

The Vehicle Command node offers Start Manual Preconditioning and Stop Manual Preconditioning (`start_manual_preconditioning`, `stop_manual_preconditioning`) to warm the battery for fast charging (firmware 2026.44 or later). A refusal, such as `START_MANUAL_PRECON_low_battery`, fails the node with `Command refused: <reason>`.
