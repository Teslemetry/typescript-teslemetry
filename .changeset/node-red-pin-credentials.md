---
"@teslemetry/node-red-contrib-teslemetry": minor
---

A PIN or password typed into a Command node is now saved as a Node-RED credential and shown as dots, so exported flows no longer contain it. Nodes saved earlier keep working; open one, press Done and deploy to move its PIN out of the flow. A flow you import, or a node you copy, needs its PIN typed again. Flows you exported before still contain the old PIN.
