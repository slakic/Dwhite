/**
 * How a desktop AI app starts Dwhite's MCP server: `docker run` in its own short-lived
 * container from the dwhite:local image, sharing the data volume, with no network.
 * The README and the Guide page both show these, so they are built in one place.
 */

export const DEFAULT_DOCKER_PATH = "C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe";

export const MCP_DOCKER_ARGS = [
  "run", "--rm", "-i", "--init", "--no-healthcheck", "--network", "none", "--label", "dwhite.role=mcp",
  "-v", "dwhite_dwhite-data:/data", "dwhite:local", "node", "dist/server/mcp/stdio.js",
] as const;

/** The "dwhite" entry for mcpServers in Claude Desktop's claude_desktop_config.json. */
export function claudeDesktopEntry(dockerPath: string = DEFAULT_DOCKER_PATH): string {
  const args = MCP_DOCKER_ARGS.map((a) => JSON.stringify(a));
  return [
    `"dwhite": {`,
    `  "command": ${JSON.stringify(dockerPath)},`,
    `  "args": [${args.slice(0, 9).join(", ")},`,
    `           ${args.slice(9).join(", ")}]`,
    `}`,
  ].join("\n");
}

/** A whole claude_desktop_config.json for someone with no other MCP servers. */
export function claudeDesktopFile(dockerPath: string = DEFAULT_DOCKER_PATH): string {
  return JSON.stringify({ mcpServers: { dwhite: { command: dockerPath, args: [...MCP_DOCKER_ARGS] } } }, null, 2);
}

/** TOML literal string: no escaping, so Windows backslashes stay as typed. */
function tomlLiteral(s: string): string {
  return s.includes("'") ? JSON.stringify(s) : `'${s}'`;
}

/** The [mcp_servers.dwhite] table for ChatGPT desktop / Codex config.toml. */
export function chatGptToml(dockerPath: string = DEFAULT_DOCKER_PATH): string {
  return [
    `[mcp_servers.dwhite]`,
    `command = ${tomlLiteral(dockerPath)}`,
    `args = [${MCP_DOCKER_ARGS.map((a) => `"${a}"`).join(", ")}]`,
    // docker run takes a few seconds; the default start-up timeout is 10 s.
    `startup_timeout_sec = 30`,
  ].join("\n");
}

/** The arguments as one line, for apps that ask for them in a single field. */
export function argsLine(): string {
  return MCP_DOCKER_ARGS.join(" ");
}
