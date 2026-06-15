import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { isAbsolute, resolve } from "node:path";
import { OAuth2Client } from "google-auth-library";
import { ConfigError, type Config } from "./config.js";
import { scopesFor } from "./scopes.js";

interface OAuthCreds {
  clientId: string;
  clientSecret: string;
}

function rel(baseDir: string, p: string): string {
  return isAbsolute(p) ? p : resolve(baseDir, p);
}

export function resolveTokenPath(config: Config, configDir: string): string {
  return rel(configDir, config.oauthTokenFile ?? "google-calendar-token.json");
}

function loadCreds(credsPath: string): OAuthCreds {
  let raw: string;
  try {
    raw = readFileSync(credsPath, "utf8");
  } catch {
    throw new ConfigError(`Cannot read OAuth credentials file at "${credsPath}".`);
  }
  let json: { installed?: unknown; web?: unknown } & Record<string, unknown>;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new ConfigError(`OAuth credentials at "${credsPath}" is not valid JSON.`);
  }
  const c = (json.installed ?? json.web ?? json) as Record<string, string>;
  if (!c.client_id || !c.client_secret) {
    throw new ConfigError(
      `OAuth credentials at "${credsPath}" missing client_id/client_secret (use a "Desktop app" OAuth client).`,
    );
  }
  return { clientId: c.client_id, clientSecret: c.client_secret };
}

/**
 * Runtime OAuth client for headless use: loads the stored refresh token and
 * auto-refreshes access tokens, persisting any refreshed token back to disk.
 */
export function createOAuthClient(credsPath: string, tokenPath: string): OAuth2Client {
  const { clientId, clientSecret } = loadCreds(credsPath);
  const client = new OAuth2Client({ clientId, clientSecret });

  if (!existsSync(tokenPath)) {
    throw new ConfigError(
      `No OAuth token at "${tokenPath}". Run the one-time auth flow first:\n` +
        `  node dist/index.js auth <config.json>`,
    );
  }
  let stored: Record<string, unknown>;
  try {
    stored = JSON.parse(readFileSync(tokenPath, "utf8"));
  } catch {
    throw new ConfigError(`OAuth token at "${tokenPath}" is not valid JSON.`);
  }
  if (!stored.refresh_token) {
    throw new ConfigError(
      `OAuth token at "${tokenPath}" has no refresh_token. Re-run the auth flow.`,
    );
  }
  client.setCredentials(stored);

  // Google returns a refresh_token only on first consent; merge so we keep it.
  client.on("tokens", (t) => {
    stored = { ...stored, ...t };
    try {
      writeFileSync(tokenPath, JSON.stringify(stored, null, 2), { mode: 0o600 });
    } catch {
      /* best-effort persistence */
    }
  });

  return client;
}

function tryOpenBrowser(url: string): void {
  const cmd =
    process.platform === "darwin" ? "open" : process.platform === "win32" ? "start" : "xdg-open";
  try {
    spawn(cmd, [url], {
      stdio: "ignore",
      detached: true,
      shell: process.platform === "win32",
    }).unref();
  } catch {
    /* fall back to the printed URL */
  }
}

/**
 * One-time interactive consent flow. Spins up a loopback server to capture the
 * OAuth redirect, exchanges the code, and writes the refresh token to disk.
 */
export async function runAuthFlow(config: Config, configDir: string): Promise<void> {
  if (!config.oauthCredentialsFile) {
    throw new ConfigError("auth: this config has no oauthCredentialsFile (it is a service-account config).");
  }
  const creds = loadCreds(rel(configDir, config.oauthCredentialsFile));
  const tokenPath = resolveTokenPath(config, configDir);
  const scope = scopesFor(config.readOnly);

  await new Promise<void>((resolveP, rejectP) => {
    const server = createServer();
    server.on("error", rejectP);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      const redirectUri = `http://localhost:${port}/oauth2callback`;
      const client = new OAuth2Client({
        clientId: creds.clientId,
        clientSecret: creds.clientSecret,
        redirectUri,
      });
      const authUrl = client.generateAuthUrl({
        access_type: "offline",
        prompt: "consent",
        scope,
      });
      process.stdout.write(
        `\nAuthorize this app by visiting:\n\n${authUrl}\n\nWaiting for the redirect on ${redirectUri} ...\n`,
      );
      tryOpenBrowser(authUrl);

      server.on("request", async (req, res) => {
        try {
          const u = new URL(req.url ?? "", redirectUri);
          if (!u.pathname.startsWith("/oauth2callback")) {
            res.writeHead(404);
            res.end();
            return;
          }
          const err = u.searchParams.get("error");
          if (err) throw new Error(`OAuth error: ${err}`);
          const code = u.searchParams.get("code");
          if (!code) throw new Error("No authorization code in redirect.");

          const { tokens } = await client.getToken(code);
          if (!tokens.refresh_token) {
            throw new Error(
              "No refresh_token returned. Revoke prior access at https://myaccount.google.com/permissions and retry.",
            );
          }
          writeFileSync(tokenPath, JSON.stringify(tokens, null, 2), { mode: 0o600 });
          res.writeHead(200, { "Content-Type": "text/html" });
          res.end("<h3>Authorized. You can close this tab and return to the terminal.</h3>");
          process.stdout.write(`\nSaved refresh token to ${tokenPath}\n`);
          server.close();
          resolveP();
        } catch (e) {
          res.writeHead(500, { "Content-Type": "text/plain" });
          res.end(e instanceof Error ? e.message : String(e));
          server.close();
          rejectP(e instanceof Error ? e : new Error(String(e)));
        }
      });
    });
  });
}
