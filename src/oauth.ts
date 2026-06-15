import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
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

/** Accept a bare authorization code OR the full localhost redirect URL. */
export function extractCode(input: string): string {
  const s = input.trim();
  const m = s.match(/[?&#]code=([^&\s]+)/);
  if (m) return decodeURIComponent(m[1]);
  return s;
}

/**
 * Holds the long-lived OAuth client used for Calendar API calls and drives the
 * interactive, CHAT-BASED sign-in: `start()` returns a consent URL to send to
 * the user; `submitCode()` finishes with the pasted code. A best-effort
 * loopback server also auto-completes if the user happens to be on this machine.
 * Tokens are persisted and auto-refreshed; when the refresh token expires the
 * user simply runs the start/complete tools again — no terminal, no restart.
 */
export class OAuthManager {
  readonly client: OAuth2Client;
  private readonly creds: OAuthCreds;
  private readonly tokenPath: string;
  private readonly scopes: string[];
  private authClient?: OAuth2Client; // transient, for a pending sign-in
  private pending?: { server: Server; timer: ReturnType<typeof setTimeout> };

  constructor(credsPath: string, tokenPath: string, readOnly: boolean) {
    this.creds = loadCreds(credsPath);
    this.tokenPath = tokenPath;
    this.scopes = scopesFor(readOnly);
    this.client = new OAuth2Client({ clientId: this.creds.clientId, clientSecret: this.creds.clientSecret });
    // Persist refreshed tokens (Google returns refresh_token only on first consent).
    this.client.on("tokens", (t) => {
      const merged = { ...this.client.credentials, ...t };
      try {
        writeFileSync(this.tokenPath, JSON.stringify(merged, null, 2), { mode: 0o600 });
      } catch {
        /* best-effort */
      }
    });
    if (existsSync(tokenPath)) {
      try {
        this.client.setCredentials(JSON.parse(readFileSync(tokenPath, "utf8")));
      } catch {
        /* treat as not signed in */
      }
    }
  }

  isAuthed(): boolean {
    return !!this.client.credentials?.refresh_token;
  }

  /** Begin sign-in; returns a consent URL to show the user in chat. */
  async start(): Promise<string> {
    this.stopServer();
    const server = createServer();
    const port = await new Promise<number>((res, rej) => {
      server.once("error", rej);
      server.listen(0, "127.0.0.1", () => res((server.address() as AddressInfo).port));
    });
    const redirectUri = `http://localhost:${port}/oauth2callback`;
    const ac = new OAuth2Client({
      clientId: this.creds.clientId,
      clientSecret: this.creds.clientSecret,
      redirectUri,
    });
    this.authClient = ac;

    server.on("request", async (req, res) => {
      try {
        const u = new URL(req.url ?? "", redirectUri);
        if (!u.pathname.startsWith("/oauth2callback")) {
          res.writeHead(404);
          res.end();
          return;
        }
        const code = u.searchParams.get("code");
        if (!code) throw new Error(u.searchParams.get("error") ?? "missing code");
        await this.finish(code, ac);
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end("<h3>Signed in. You can close this tab.</h3>");
      } catch (e) {
        res.writeHead(400, { "Content-Type": "text/plain" });
        res.end(e instanceof Error ? e.message : String(e));
      }
    });
    // Free the port after a while if nothing connects (remote users paste the code instead).
    this.pending = { server, timer: setTimeout(() => this.stopServer(), 15 * 60 * 1000) };

    return ac.generateAuthUrl({ access_type: "offline", prompt: "consent", scope: this.scopes });
  }

  /** Finish sign-in with the code (or full localhost redirect URL) from chat. */
  async submitCode(input: string): Promise<void> {
    const ac = this.authClient;
    if (!ac) throw new Error("No sign-in in progress. Call auth_start first.");
    await this.finish(extractCode(input), ac);
  }

  private async finish(code: string, ac: OAuth2Client): Promise<void> {
    const { tokens } = await ac.getToken(code);
    if (!tokens.refresh_token) {
      throw new Error(
        "Google returned no refresh token. Revoke prior access at https://myaccount.google.com/permissions, then run auth_start again.",
      );
    }
    writeFileSync(this.tokenPath, JSON.stringify(tokens, null, 2), { mode: 0o600 });
    this.client.setCredentials(tokens);
    this.stopServer();
  }

  private stopServer(): void {
    if (this.pending) {
      clearTimeout(this.pending.timer);
      try {
        this.pending.server.close();
      } catch {
        /* ignore */
      }
      this.pending = undefined;
    }
  }
}

function tryOpenBrowser(url: string): void {
  const cmd =
    process.platform === "darwin" ? "open" : process.platform === "win32" ? "start" : "xdg-open";
  try {
    spawn(cmd, [url], { stdio: "ignore", detached: true, shell: process.platform === "win32" }).unref();
  } catch {
    /* fall back to the printed URL */
  }
}

/**
 * Terminal one-time consent (for local/initial setup). Opens a browser and
 * captures the redirect on a loopback port. The chat-based auth_start/
 * auth_complete tools are the path for a running headless daemon.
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
      const port = (server.address() as AddressInfo).port;
      const redirectUri = `http://localhost:${port}/oauth2callback`;
      const client = new OAuth2Client({
        clientId: creds.clientId,
        clientSecret: creds.clientSecret,
        redirectUri,
      });
      const authUrl = client.generateAuthUrl({ access_type: "offline", prompt: "consent", scope });
      process.stdout.write(`\nAuthorize this app by visiting:\n\n${authUrl}\n\nWaiting for the redirect...\n`);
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
            throw new Error("No refresh_token returned. Revoke prior access and retry.");
          }
          writeFileSync(tokenPath, JSON.stringify(tokens, null, 2), { mode: 0o600 });
          res.writeHead(200, { "Content-Type": "text/html" });
          res.end("<h3>Authorized. You can close this tab.</h3>");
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
