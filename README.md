# EnvGuard

> Validate .env, Docker Compose, and Kubernetes contracts in CI without ever logging secret values.

**Live Browser Tool, Rule Docs & Hosted Team Workspaces:** [https://envguard.borean.dev](https://envguard.borean.dev)

## Quick Start (CLI)

```bash
bun run src/cli.ts --help
```

## GitHub Action

```yaml
- uses: borean-dev/envguard@v1
```

## Model Context Protocol (MCP) Server

Run natively over stdio under Node (`node` via the `.mcpb` Desktop Extension in Releases) or `bun run src/mcp.ts`:

- `validate_env_contract`
- `scan_env_example_secrets`

## Zero Dependencies

Pure TypeScript engine and MCP stdio server — zero runtime npm dependencies.

## License

MIT — © 2026 [Borea](https://borean.dev)
