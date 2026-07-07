import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { spawn } from "node:child_process";
import { isAbsolute, resolve } from "node:path";
import { OAuth2Client } from "google-auth-library";
import { ConfigError, type Config } from "./config.js";
import { scopesFor } from "./scopes.js";

/**
 * Constant, serverless loopback redirect. No local HTTP server ever listens on
 * it: after the user approves, the browser lands on an unreachable
 * `http://localhost/?code=...` page (failing to load is expected) and the user
 * copies the code — or the whole URL — back into chat. A fixed URI (vs. a random
 * port) is what makes sign-in stateless: an old link still works and a daemon
 * restart between auth_start and auth_complete no longer breaks the exchange.
 */
const REDIRECT_URI = "http://localhost";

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
 * the user; `submitCode()` finishes with the pasted code. The flow is fully
 * serverless and stateless — no local port is ever opened — so it works for a
 * remote/headless daemon and survives restarts. Tokens are persisted and
 * auto-refreshed; when the refresh token expires the user simply runs the
 * start/complete tools again — no terminal, no restart.
 */
export class OAuthManager {
  readonly client: OAuth2Client;
  private readonly creds: OAuthCreds;
  private readonly tokenPath: string;
  private readonly scopes: string[];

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
    return this.authClient().generateAuthUrl({
      access_type: "offline",
      prompt: "consent",
      scope: this.scopes,
    });
  }

  /** Finish sign-in with the code (or full localhost redirect URL) from chat. */
  async submitCode(input: string): Promise<void> {
    const { tokens } = await this.authClient().getToken(extractCode(input));
    if (!tokens.refresh_token) {
      throw new Error(
        "Google returned no refresh token. Revoke prior access at https://myaccount.google.com/permissions, then run auth_start again.",
      );
    }
    writeFileSync(this.tokenPath, JSON.stringify(tokens, null, 2), { mode: 0o600 });
    this.client.setCredentials(tokens);
  }

  /**
   * A throwaway client carrying the constant redirect URI, used only to build
   * the consent URL and exchange the code. Stateless: start() and submitCode()
   * need not share one, so sign-in survives a restart in between.
   */
  private authClient(): OAuth2Client {
    return new OAuth2Client({
      clientId: this.creds.clientId,
      clientSecret: this.creds.clientSecret,
      redirectUri: REDIRECT_URI,
    });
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

function prompt(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((res) => rl.question(question, (answer) => (rl.close(), res(answer))));
}

/**
 * Terminal one-time consent (for local/initial setup). Serverless: opens the
 * browser, then waits for the code pasted back on stdin — no loopback port. The
 * chat-based auth_start/auth_complete tools are the path for a headless daemon.
 */
export async function runAuthFlow(config: Config, configDir: string): Promise<void> {
  if (!config.oauthCredentialsFile) {
    throw new ConfigError("auth: this config has no oauthCredentialsFile (it is a service-account config).");
  }
  const creds = loadCreds(rel(configDir, config.oauthCredentialsFile));
  const tokenPath = resolveTokenPath(config, configDir);
  const client = new OAuth2Client({
    clientId: creds.clientId,
    clientSecret: creds.clientSecret,
    redirectUri: REDIRECT_URI,
  });
  const authUrl = client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    scope: scopesFor(config.readOnly),
  });
  process.stdout.write(
    `\nAuthorize this app by visiting:\n\n${authUrl}\n\n` +
      "After you approve, the browser will try to open a 'localhost' page that\n" +
      "fails to load — that's expected. Copy the 'code' value from its address\n" +
      "bar (or paste the whole URL) here.\n\n",
  );
  tryOpenBrowser(authUrl);

  const code = extractCode(await prompt("Authorization code (or full localhost URL): "));
  if (!code) throw new Error("No authorization code provided.");
  const { tokens } = await client.getToken(code);
  if (!tokens.refresh_token) {
    throw new Error("No refresh_token returned. Revoke prior access and retry.");
  }
  writeFileSync(tokenPath, JSON.stringify(tokens, null, 2), { mode: 0o600 });
  process.stdout.write(`\nSaved refresh token to ${tokenPath}\n`);
}
