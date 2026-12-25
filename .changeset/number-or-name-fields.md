---
"@teslemetry/api": minor
"@teslemetry/node-red-contrib-teslemetry": patch
---

The command catalog can now describe a field that takes a number or a string: `CommandField.anyOf` lists each type with its own limits and values. In Node-RED, such a field sends `1` as a number and a name as text, offers its listed values in the editor, and refuses any other value before sending.
