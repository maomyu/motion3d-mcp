import { withConfigLock, atomicConfig, withoutCredentials, clearCredentials } from "./oauth-cli.js";
/**
 * Motion3D CLI Onboarding & Pro Credential Commands
 * ----------------------------------------------------------------------------
 *   npx motion3d-mcp setup <agent> [--dry-run] [--remote] [--project] [--config-path <path>] [--json]
 *   npx motion3d-mcp activate <m3d_token> [--offline] [--base-url <url>] [--json]
 *   npx motion3d-mcp status [--json]
 *   npx motion3d-mcp logout [--json]
 *
 * Security Invariants:
 *  - ~/.motion3d/config.json is written with mode 0o600 (dir 0o700).
 *  - Full plaintext tokens are NEVER printed to stdout, stderr, or JSON output.
 *  - Existing IDE MCP configs are safely merged & backed up (*.bak.<timestamp>) before write.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  Motion3DClient,
  PKG_VERSION,
  getConfigFilePath,
  maskToken,
  readStoredAuthConfig,
  resolveConfiguredApiKey,
  sanitizeApiKey,
} from "./client.js";

export const REMOTE_MCP_URL = "https://mcp.motion3d.dev/mcp";

export const SUPPORTED_AGENTS = [
  "claude-code",
  "cursor",
  "codex",
  "windsurf",
  "antigravity",
  "cline",
];

const AGENT_ALIASES = {
  claude: "claude-code",
  "claude-code": "claude-code",
  claudecode: "claude-code",
  cursor: "cursor",
  codex: "codex",
  "openai-codex": "codex",
  windsurf: "windsurf",
  antigravity: "antigravity",
  agy: "antigravity",
  cline: "cline",
};

export function normalizeAgentName(raw) {
  const key = String(raw || "").trim().toLowerCase();
  return AGENT_ALIASES[key] || null;
}

function getDefaultAgentConfigPath(agent, { project = false, homeDir = os.homedir(), cwd = process.cwd() } = {}) {
  switch (agent) {
    case "claude-code":
      return project ? path.join(cwd, ".mcp.json") : path.join(homeDir, ".claude.json");
    case "cursor":
      return project ? path.join(cwd, ".cursor", "mcp.json") : path.join(homeDir, ".cursor", "mcp.json");
    case "codex":
      return project ? path.join(cwd, ".codex", "config.toml") : path.join(homeDir, ".codex", "config.toml");
    case "windsurf":
      return path.join(homeDir, ".codeium", "windsurf", "mcp_config.json");
    case "antigravity":
      return path.join(homeDir, ".gemini", "antigravity", "mcp_config.json");
    case "cline": {
      if (project) return path.join(cwd, ".vscode", "mcp.json");
      if (process.platform === "darwin") {
        return path.join(
          homeDir,
          "Library",
          "Application Support",
          "Code",
          "User",
          "globalStorage",
          "saoudrizwan.claude-dev",
          "settings",
          "cline_mcp_settings.json"
        );
      }
      if (process.platform === "win32") {
        return path.join(
          process.env.APPDATA || path.join(homeDir, "AppData", "Roaming"),
          "Code",
          "User",
          "globalStorage",
          "saoudrizwan.claude-dev",
          "settings",
          "cline_mcp_settings.json"
        );
      }
      return path.join(
        homeDir,
        ".config",
        "Code",
        "User",
        "globalStorage",
        "saoudrizwan.claude-dev",
        "settings",
        "cline_mcp_settings.json"
      );
    }
    default:
      return null;
  }
}

export function buildServerEntry({ remote = false, includeStdioType = false } = {}) {
  if (remote) {
    return {
      type: "http",
      url: REMOTE_MCP_URL,
    };
  }
  return {
    ...(includeStdioType ? { type: "stdio" } : {}),
    command: "npx",
    args: ["-y", "motion3d-mcp"],
  };
}

/**
 * Safely merges or replaces `[mcp_servers.motion3d]` inside a Codex TOML file
 * while preserving all other sections and comments verbatim.
 */
export function mergeCodexToml(existingText, { remote = false } = {}) {
  const sectionLines = remote
    ? ["[mcp_servers.motion3d]", `url = "${REMOTE_MCP_URL}"`]
    : ["[mcp_servers.motion3d]", 'command = "npx"', 'args = ["-y", "motion3d-mcp"]'];
  const newBlock = sectionLines.join("\n");

  const src = String(existingText || "");
  if (!src.trim()) {
    return `${newBlock}\n`;
  }

  const lines = src.split(/\r?\n/);
  const out = [];
  let inTargetSection = false;
  let replaced = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const headerMatch = line.match(/^\s*\[([^\]]+)\]\s*(?:#.*)?$/);
    if (headerMatch) {
      const secName = headerMatch[1].trim();
      if (secName === "mcp_servers.motion3d" || secName.startsWith("mcp_servers.motion3d.")) {
        if (!replaced) {
          out.push(newBlock);
          replaced = true;
        }
        inTargetSection = true;
        continue;
      }
      if (inTargetSection) {
        inTargetSection = false;
        if (out.length > 0 && out[out.length - 1] !== "") out.push("");
      }
    }
    if (!inTargetSection) {
      out.push(line);
    }
  }

  if (!replaced) {
    while (out.length > 0 && out[out.length - 1] === "") out.pop();
    if (out.length > 0) out.push("");
    out.push(newBlock);
  }

  return `${out.join("\n").replace(/\n+$/, "")}\n`;
}

export function mergeJsonMcpConfig(existingText, { remote = false, rootKey = "mcpServers", includeStdioType = false } = {}) {
  let obj = {};
  const trimmed = String(existingText || "").trim();
  if (trimmed) {
    try {
      const parsed = JSON.parse(trimmed);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("Existing config root must be a JSON object");
      }
      obj = parsed;
    } catch (err) {
      throw new Error(`Existing MCP config is not valid JSON (${err.message}). Refusing to overwrite.`);
    }
  }

  const existingServers =
    obj[rootKey] && typeof obj[rootKey] === "object" && !Array.isArray(obj[rootKey])
      ? obj[rootKey]
      : {};

  const merged = {
    ...obj,
    [rootKey]: {
      ...existingServers,
      motion3d: buildServerEntry({ remote, includeStdioType }),
    },
  };
  return `${JSON.stringify(merged, null, 2)}\n`;
}

function getFlagValue(argv, flag) {
  const idx = argv.indexOf(flag);
  if (idx >= 0 && argv[idx + 1] && !argv[idx + 1].startsWith("--")) {
    return argv[idx + 1];
  }
  return null;
}

/**
 * CLI: `npx motion3d-mcp setup <agent> [--dry-run] [--remote] [--project] [--config-path <path>] [--json]`
 */
export async function runSetupCommand(argv = []) {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(
      [
        `Usage: npx motion3d-mcp setup <${SUPPORTED_AGENTS.join("|")}> [options]`,
        "",
        "Options:",
        "  --dry-run             Preview changes without modifying any file",
        "  --remote              Configure Remote Streamable HTTP (https://mcp.motion3d.dev/mcp) instead of Local Stdio",
        "  --project             Write project-local config (.mcp.json / .cursor/mcp.json / .codex/config.toml / .vscode/mcp.json)",
        "  --config-path <path>  Override target config file path",
        "  --json                Output structured JSON",
      ].join("\n")
    );
    return 0;
  }

  const jsonOut = argv.includes("--json");
  const dryRun = argv.includes("--dry-run");
  const remote = argv.includes("--remote");
  const project = argv.includes("--project");
  const customConfigPath = getFlagValue(argv, "--config-path");

  const positional = argv.filter(
    (arg, idx) =>
      !arg.startsWith("-") &&
      (idx === 0 || argv[idx - 1] !== "--config-path")
  );
  const rawAgent = positional[0];
  const agent = normalizeAgentName(rawAgent);

  if (!agent) {
    const errPayload = {
      ok: false,
      error: rawAgent
        ? `Unsupported agent "${rawAgent}". Supported agents: ${SUPPORTED_AGENTS.join(", ")}.`
        : `Missing <agent>. Usage: npx motion3d-mcp setup <${SUPPORTED_AGENTS.join("|")}> [--dry-run] [--remote]`,
      supported_agents: SUPPORTED_AGENTS,
    };
    if (jsonOut) {
      console.log(JSON.stringify(errPayload, null, 2));
    } else {
      console.error(`\n  [Error] ${errPayload.error}\n`);
      console.error("  Examples:");
      console.error("    npx motion3d-mcp setup claude-code --dry-run");
      console.error("    npx motion3d-mcp setup cursor");
      console.error("    npx motion3d-mcp setup codex");
      console.error("    npx motion3d-mcp setup windsurf");
      console.error("    npx motion3d-mcp setup antigravity");
      console.error("    npx motion3d-mcp setup cline\n");
    }
    return 1;
  }

  const targetPath = customConfigPath
    ? path.resolve(customConfigPath)
    : getDefaultAgentConfigPath(agent, { project });
  const format = agent === "codex" ? "toml" : "json";
  const isVsCodeWorkspaceMcp = agent === "cline" && (project || /(?:^|\/)\.vscode\/mcp\.json$/i.test(targetPath));
  const jsonRootKey = isVsCodeWorkspaceMcp ? "servers" : "mcpServers";
  const existed = fs.existsSync(targetPath);
  const existingText = existed ? fs.readFileSync(targetPath, "utf8") : "";

  let nextContent;
  try {
    nextContent =
      format === "toml"
        ? mergeCodexToml(existingText, { remote })
        : mergeJsonMcpConfig(existingText, {
            remote,
            rootKey: jsonRootKey,
            includeStdioType: isVsCodeWorkspaceMcp,
          });
  } catch (err) {
    const failObj = { ok: false, agent, config_path: targetPath, error: err.message };
    if (jsonOut) console.log(JSON.stringify(failObj, null, 2));
    else console.error(`\n  [Error] ${err.message}\n`);
    return 1;
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupPath = existed ? `${targetPath}.bak.${stamp}` : null;

  if (!dryRun) {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    if (existed && backupPath) {
      fs.copyFileSync(targetPath, backupPath);
    }
    fs.writeFileSync(targetPath, nextContent, "utf8");
  }

  const cliAlt =
    agent === "claude-code"
      ? remote
        ? `claude mcp add --transport http motion3d ${REMOTE_MCP_URL}`
        : "claude mcp add motion3d -- npx -y motion3d-mcp"
      : null;

  const entryPreview =
    format === "toml"
      ? mergeCodexToml("", { remote })
      : JSON.stringify(
          { [jsonRootKey]: { motion3d: buildServerEntry({ remote, includeStdioType: isVsCodeWorkspaceMcp }) } },
          null,
          2
        ) + "\n";

  const proNote = remote
    ? "Free MIT works, 26 Shadcn/TSL blocks & 41 free Video Skills work immediately with zero API key. For Pro assets over Remote HTTP, add header `Authorization: Bearer <m3d_your_token>` in your MCP client config (note: `npx motion3d-mcp activate` applies to Local Stdio mode, not Remote HTTP)."
    : "Free MIT works, 26 Shadcn/TSL blocks & 41 free Video Skills work immediately with zero API key. Pro members can activate Local Stdio once via `npx motion3d-mcp activate <m3d_token>` (stored securely in ~/.motion3d/config.json with mode 0600).";

  const result = {
    ok: true,
    agent,
    mode: remote ? "remote-http" : "local-stdio",
    dry_run: dryRun,
    written: !dryRun,
    format,
    config_path: targetPath,
    existed,
    backup_path: !dryRun && backupPath ? backupPath : null,
    planned_backup_path: dryRun && backupPath ? backupPath : null,
    ...(cliAlt ? { native_cli_alternative: cliAlt } : {}),
    entry_preview: entryPreview,
    pro_note: proNote,
  };

  if (jsonOut) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    const modeLabel = remote ? `Remote HTTP (${REMOTE_MCP_URL})` : "Local Stdio (npx -y motion3d-mcp)";
    console.log("");
    console.log(`  Motion3D MCP Setup — ${agent} (${modeLabel})`);
    console.log("  ────────────────────────────────────────────────────────────────────");
    console.log(`  Status:   ${dryRun ? "DRY RUN (no files modified)" : "CONFIGURED"}`);
    console.log(`  Target:   ${targetPath} (${existed ? "merged with existing config; existing servers preserved" : "new file"})`);
    if (backupPath) {
      console.log(`  Backup:   ${dryRun ? `will copy original to ${backupPath}` : `saved original to ${backupPath}`}`);
    }
    if (cliAlt) {
      console.log(`  Native:   ${cliAlt}`);
    }
    console.log("");
    console.log("  Motion3D MCP entry:");
    for (const line of entryPreview.trimEnd().split("\n")) {
      console.log(`    ${line}`);
    }
    console.log("");
    console.log("  Next:");
    console.log("    1. Restart or reload MCP servers in " + agent + ".");
    if (remote) {
      console.log("    2. Optional (Pro members, Remote HTTP): pass header `Authorization: Bearer <m3d_your_token>` in your MCP client config.");
    } else {
      console.log("    2. Optional (Pro members, Local Stdio): npx motion3d-mcp activate <m3d_your_token>");
    }
    console.log("    3. Try asking your AI: \"List files in stratum-echo and integrate it into my Next.js hero.\"");
    console.log("");
  }

  return 0;
}

/**
 * CLI: `npx motion3d-mcp activate <m3d_token> [--offline] [--base-url <url>] [--json]`
 */
export async function runActivateCommand(argv = []) {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(
      [
        "Usage: npx motion3d-mcp activate <m3d_your_token> [--offline] [--base-url <url>] [--json]",
        "",
        "Verifies your personal Motion3D Pro API Token and saves it to ~/.motion3d/config.json (mode 0600).",
        "Applies to Local Stdio MCP; for Remote HTTP MCP, pass header `Authorization: Bearer <m3d_your_token>`.",
      ].join("\n")
    );
    return 0;
  }

  const jsonOut = argv.includes("--json");
  const offline = argv.includes("--offline");
  const baseUrlArg = getFlagValue(argv, "--base-url");

  const positional = argv.filter(
    (arg, idx) =>
      !arg.startsWith("-") &&
      (idx === 0 || argv[idx - 1] !== "--base-url")
  );
  const rawToken = String(positional[0] || "").trim();

  if (!rawToken) {
    const err = {
      ok: false,
      error: "Missing API Token. Usage: npx motion3d-mcp activate <m3d_your_token>",
      help_url: "https://motion3d.dev/studio/?mode=ai",
    };
    if (jsonOut) console.log(JSON.stringify(err, null, 2));
    else {
      console.error("\n  [Error] Missing API Token.");
      console.error("  Usage: npx motion3d-mcp activate m3d_...\n");
      console.error("  Get your personal API Token at https://motion3d.dev -> Sign in -> Account -> API Token.\n");
    }
    return 1;
  }

  // Strict token format validation before making any call or writing config
  if (!/^m3d_[A-Za-z0-9_-]{8,128}$/.test(rawToken)) {
    const err = {
      ok: false,
      error_code: "INVALID_TOKEN_FORMAT",
      token_masked: maskToken(rawToken),
      error: "Invalid Motion3D API Token format. Tokens must start with 'm3d_' followed by alphanumeric characters.",
    };
    if (jsonOut) console.log(JSON.stringify(err, null, 2));
    else console.error(`\n  [Error] ${err.error} (received: ${err.token_masked})\n`);
    return 1;
  }

  const client = new Motion3DClient({
    baseUrl: baseUrlArg || undefined,
    apiKey: rawToken,
    cacheTtlMs: 0,
  });

  let verified = false;
  let plan = "unknown";
  let emailMasked = null;

  if (!offline) {
    try {
      const me = await client.getMe();
      if (!me || !me.user) {
        const err = {
          ok: false,
          error_code: "INVALID_API_KEY",
          token_masked: maskToken(rawToken),
          error: "API Token was rejected by Motion3D (no active user matched). Check Account -> API Token.",
        };
        if (jsonOut) console.log(JSON.stringify(err, null, 2));
        else console.error(`\n  [Error] ${err.error} (${err.token_masked})\n`);
        return 1;
      }
      verified = true;
      plan = String(me.user.plan || "free");
      const rawEmail = String(me.user.email || "");
      if (rawEmail.includes("@")) {
        const [local, domain] = rawEmail.split("@");
        emailMasked = `${local.slice(0, 2)}***@${domain}`;
      }
    } catch (err) {
      const isAuthErr = err?.code === "INVALID_API_KEY" || err?.status === 401 || err?.status === 403;
      const fail = {
        ok: false,
        error_code: err?.code || "VERIFY_FAILED",
        token_masked: maskToken(rawToken),
        error: isAuthErr
          ? "Authentication failed (INVALID_API_KEY). Token is invalid, rotated, or revoked."
          : `Could not reach ${client.baseUrl}/api/auth/me (${err?.message || err}). Pass --offline to save without live verification.`,
      };
      if (jsonOut) console.log(JSON.stringify(fail, null, 2));
      else console.error(`\n  [Error] ${fail.error} (${fail.token_masked})\n`);
      return 1;
    }
  } else if (rawToken.length < 16) {
    const err = {
      ok: false,
      error_code: "INVALID_TOKEN_FORMAT",
      token_masked: maskToken(rawToken),
      error: "Offline activation requires a full-length m3d_ token (>= 16 chars).",
    };
    if (jsonOut) console.log(JSON.stringify(err, null, 2));
    else console.error(`\n  [Error] ${err.error}\n`);
    return 1;
  }

  const cfgPath = getConfigFilePath();
  await withConfigLock(cfgPath,()=>atomicConfig({
    ...withoutCredentials(readStoredAuthConfig()), schemaVersion:2, auth_mode:"legacy", apiKey:rawToken,
    baseUrl:client.baseUrl, verified, plan, activatedAt:new Date().toISOString(),
  },cfgPath));
  const st = fs.statSync(cfgPath);
  const modeOctal = (st.mode & 0o777).toString(8).padStart(4, "0");

  const payload = {
    ok: true,
    activated: true,
    verified,
    plan,
    ...(emailMasked ? { account: emailMasked } : {}),
    token_masked: maskToken(rawToken),
    config_path: cfgPath,
    file_mode: modeOctal,
    base_url: client.baseUrl,
    precedence_note: "MOTION3D_API_KEY env var takes precedence over ~/.motion3d/config.json if both are set.",
  };

  if (jsonOut) {
    console.log(JSON.stringify(payload, null, 2));
  } else {
    console.log("");
    console.log(`  Motion3D MCP Activated (v${PKG_VERSION})`);
    console.log("  ────────────────────────────────────────────────────────────────────");
    console.log(`  Token:    ${payload.token_masked} (never logged in plaintext)`);
    console.log(`  Verified: ${verified ? `Yes (plan: ${plan}${emailMasked ? `, account: ${emailMasked}` : ""})` : "Saved offline (will verify on first request)"}`);
    console.log(`  Stored:   ${cfgPath} (mode ${modeOctal})`);
    console.log("");
    console.log("  Local stdio MCP will automatically load this credential on next tool call.");
    console.log("  Check anytime with: npx motion3d-mcp status  |  Remove with: npx motion3d-mcp logout");
    console.log("");
  }

  return 0;
}

/**
 * CLI: `npx motion3d-mcp status [--json]`
 */
export async function runStatusCommand(argv = []) {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log("Usage: npx motion3d-mcp status [--json]\n\nShows masked Motion3D authentication state and active credential source.");
    return 0;
  }

  const jsonOut = argv.includes("--json");
  const cfgPath = getConfigFilePath();
  const cfgExists = fs.existsSync(cfgPath);
  let fileMode = null;
  if (cfgExists) {
    try {
      fileMode = (fs.statSync(cfgPath).mode & 0o777).toString(8).padStart(4, "0");
    } catch {}
  }

  const stored = readStoredAuthConfig();
  const resolved = resolveConfiguredApiKey();
  const masked = maskToken(resolved.apiKey);
  const usingEnvOverride = resolved.source === "env:MOTION3D_API_KEY";

  const configured=Boolean(resolved.apiKey) || resolved.source==="oauth";
  let online="anonymous",entitlements=null;
  if (configured) {
    online="unchecked";
    if (!argv.includes("--offline")) {
      try {
        const scoped=await new Motion3DClient().forCall();
        const data=scoped.oauth?(await scoped.remoteTool("get_account_entitlements",{})).structuredContent:await scoped.getAccount();
        if(!data || data.policy_version!==3) throw Error("Account check failed");
        online="verified";
        entitlements={plan:data.plan,membership_ends_at:data.membership_ends_at,remaining:data.trial?.remaining,resets_at:data.trial?.resets_at};
      } catch(e){online=e.status===401?"invalid":"unavailable";}
    }
  }
  const payload = {
    ok: true,
    version: PKG_VERSION,
    authenticated: configured,
    local_credentials: configured ? (resolved.source==="oauth"?"oauth":"legacy") : "none",
    online_identity:online, entitlements,
    auth_source: resolved.source,
    token_masked: masked,
    plan: entitlements?.plan || (usingEnvOverride ? "env-configured" : stored?.plan || (configured ? "configured" : "anonymous-free")),
    account: null,
    config_path: cfgPath,
    config_exists: cfgExists,
    file_mode: fileMode,
    base_url: process.env.MOTION3D_BASE_URL || process.env.MOTION3D_API_URL || stored?.baseUrl || "https://motion3d.dev",
    ...(usingEnvOverride && cfgExists
      ? { note: "Active token comes from MOTION3D_API_KEY env var (overrides saved ~/.motion3d/config.json)." }
      : {}),
  };

  if (jsonOut) {
    console.log(JSON.stringify(payload, null, 2));
  } else {
    console.log("");
    console.log(`  Motion3D MCP Status (v${PKG_VERSION})`);
    console.log("  ────────────────────────────────────────────────────────────────────");
    console.log(`  Auth:     ${payload.authenticated ? `Configured (${payload.local_credentials})` : "Anonymous Free Tier (zero key required for all free MIT assets)"}`);
    console.log(`  Source:   ${payload.auth_source} · Online identity: ${online}`);
    if (entitlements) console.log(`  Trial:    ${entitlements.remaining} left · reset ${entitlements.resets_at}`);
    console.log(`  Plan:     ${payload.plan}${payload.account ? ` (${payload.account})` : ""}`);
    console.log(`  Config:   ${cfgPath} (${cfgExists ? `exists, mode ${fileMode}` : "not created"})`);
    console.log(`  Endpoint: ${payload.base_url}`);
    console.log("");
  }

  return 0;
}

/**
 * CLI: `npx motion3d-mcp logout [--json]`
 */
export async function runLogoutCommand(argv = []) {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log("Usage: npx motion3d-mcp logout [--json]\n\nRemoves locally saved credentials at ~/.motion3d/config.json.");
    return 0;
  }

  const jsonOut = argv.includes("--json");
  const cfgPath = getConfigFilePath();
  const existed = fs.existsSync(cfgPath);
  // null | "revoked" | "not_found" | "unknown" — see revocationStatus() in oauth-cli.js.
  const status = existed ? await clearCredentials(cfgPath) : null;
  const unknown = status === "unknown";
  const envStillSet = Boolean(sanitizeApiKey(process.env.MOTION3D_API_KEY));

  const payload = {
    ok: !unknown,
    logged_out: true,
    refresh_revoked: status === null ? null : status === "revoked",
    revocation_status: status === null ? "not_applicable" : status,
    ...(status === "not_found" ? { server_active_family: false } : {}),
    removed_config: existed && !fs.existsSync(cfgPath),
    config_path: cfgPath,
    env_var_still_set: envStillSet,
    ...(envStillSet ? { note: "MOTION3D_API_KEY is still set in your shell environment; unset it to switch fully to anonymous mode." } : {}),
  };

  if (jsonOut) {
    console.log(JSON.stringify(payload, null, 2));
  } else {
    console.log("");
    console.log(existed ? `  [OK] Removed saved Motion3D credentials at ${cfgPath}.` : `  [OK] No saved credentials found at ${cfgPath}.`);
    if (status === "revoked") console.log("  The server confirmed this sign-in session was revoked.");
    if (status === "not_found") console.log("  The server found no active sign-in session for this credential; nothing was left to revoke.");
    if (unknown) console.log("  The server could not confirm session revocation. Check your account sessions.");
    if (envStillSet) {
      console.log("  [!] Note: MOTION3D_API_KEY is still set in your current shell environment.");
    }
    console.log("");
  }

  return unknown ? 1 : 0;
}
