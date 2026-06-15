#!/usr/bin/env node
import { dirname, isAbsolute, resolve } from "node:path";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadConfig, ConfigError } from "./config.js";
import { buildServer } from "./server.js";

function resolveConfigPath(argv: string[]): string {
  const flagIndex = argv.findIndex((a) => a === "--config" || a === "-c");
  if (flagIndex !== -1 && argv[flagIndex + 1]) return argv[flagIndex + 1];
  const positional = argv.find((a) => !a.startsWith("-"));
  if (positional) return positional;
  throw new ConfigError("Usage: google-calendar-mcp <config.json>  (or --config <path>)");
}

async function main(): Promise<void> {
  let server: ReturnType<typeof buildServer>["server"];
  try {
    const configPath = resolveConfigPath(process.argv.slice(2));
    const config = loadConfig(configPath);
    const keyPath = isAbsolute(config.serviceAccountKeyFile)
      ? config.serviceAccountKeyFile
      : resolve(dirname(configPath), config.serviceAccountKeyFile);
    ({ server } = buildServer(config, keyPath));
  } catch (err) {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  }

  let closing = false;
  const shutdown = () => {
    if (closing) return;
    closing = true;
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  process.stdin.on("close", shutdown);

  const transport = new StdioServerTransport();
  await server.connect(transport);
  // Server now runs over stdio until the transport closes.
}

main().catch((err) => {
  process.stderr.write(`Fatal: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
