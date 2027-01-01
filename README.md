# Teslemetry TypeScript Monorepo

This repository contains the official TypeScript/JavaScript tools and libraries for interacting with [Teslemetry](https://teslemetry.com).

## Packages

### [@teslemetry/api](./packages/api/README.md)

The core TypeScript/JavaScript client library for the Teslemetry API. Provides full control over vehicles, energy sites, and real-time streaming (SSE).

### [@teslemetry/pro](./packages/pro/README.md)

The same client for the Teslemetry for Business API (`api.teslemetry.pro`), generated from its own OpenAPI schema. Not published to npm yet.

### [@teslemetry/make](./packages/make/README.md)

The source of the Teslemetry app for [Make](https://www.make.com). Not public on Make yet.

### [@teslemetry/zapier](./packages/zapier/README.md)

The Zapier integration: starts Zaps from vehicle and Powerwall events and sends commands. Private and invite-only.

## Coming Soon

- **Node-RED Integration**: Custom nodes for Node-RED flows (Work in Progress).
- **n8n Integration**: Custom nodes for n8n workflows (Work in Progress).

## License

Apache-2.0
