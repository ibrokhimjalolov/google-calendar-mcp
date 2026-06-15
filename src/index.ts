#!/usr/bin/env node
import { dirname } from "node:path";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadConfig, ConfigError } from "./config.js";
import { buildServer } from "./server.js";
import { runAuthFlow } from "./oauth.js";

function resolveConfigPath(argv: string[]): string {
  const flagIndex = argv.findIndex((a) => a === "--config" || a === "-c");
  if (flagIndex !== -1 && argv[flagIndex + 1]) return argv[flagIndex + 1];
  const positional = argv.find((a) => !a.startsWith("-"));
  if (positional) return positional;
  throw new ConfigError("Usage: google-calendar-mcp <config.json>  (or: auth <config.json>)");
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);

  // One-time interactive OAuth consent: `google-calendar-mcp auth <config.json>`
  if (argv[0] === "auth") {
    try {
      const configPath = resolveConfigPath(argv.slice(1));
      const config = loadConfig(configPath);
      await runAuthFlow(config, dirname(configPath));
    } catch (err) {
      process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
      process.exit(1);
    }
    process.exit(0);
  }

  let server: ReturnType<typeof buildServer>["server"];
  try {
    const configPath = resolveConfigPath(argv);
    const config = loadConfig(configPath);
    ({ server } = buildServer(config, dirname(configPath)));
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
