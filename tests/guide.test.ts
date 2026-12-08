import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { argsLine, chatGptToml, claudeDesktopEntry, claudeDesktopFile, MCP_DOCKER_ARGS } from "../src/shared/mcpConfig.js";

describe("MCP setup snippets", () => {
  it("Claude Desktop entry is the one in the README", () => {
    const readme = readFileSync("README.md", "utf8").replace(/\r\n/g, "\n");
    expect(readme).toContain(claudeDesktopEntry());
  });

  it("Claude Desktop entry and file are valid JSON with the same server", () => {
    const entry = JSON.parse(`{${claudeDesktopEntry("D:\\Docker\\docker.exe")}}`);
    expect(entry.dwhite).toEqual({ command: "D:\\Docker\\docker.exe", args: [...MCP_DOCKER_ARGS] });
    expect(JSON.parse(claudeDesktopFile("D:\\Docker\\docker.exe")).mcpServers).toEqual(entry);
  });

  it("ChatGPT config.toml keeps Windows paths unescaped and lists every argument", () => {
    const toml = chatGptToml();
    expect(toml).toContain(`command = 'C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe'`);
    expect(toml).toContain(`args = [${MCP_DOCKER_ARGS.map((a) => `"${a}"`).join(", ")}]`);
    expect(toml.split("\n")[0]).toBe("[mcp_servers.dwhite]");
    // A path with a quote can't be a TOML literal string; fall back to an escaped basic string.
    expect(chatGptToml("C:\\it's\\docker.exe")).toContain(`command = "C:\\\\it's\\\\docker.exe"`);
  });

  it("argument line has no network and mounts the data volume", () => {
    expect(argsLine()).toContain("--network none");
    expect(argsLine()).toContain("-v dwhite_dwhite-data:/data dwhite:local");
  });
});
