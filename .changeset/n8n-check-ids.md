---
"@teslemetry/n8n-nodes-teslemetry": patch
---

The Vehicle, Energy and Trigger nodes now check VINs and site numbers. A VIN must be exactly 17 letters and digits and an energy site must be a whole number; anything else stops with an error that says so.
