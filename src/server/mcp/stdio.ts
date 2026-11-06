/**
 * MCP server over stdio. Claude Desktop starts it inside the running container:
 *   docker exec -i dwhite node dist/server/mcp/stdio.js
 * stdout carries the protocol, so nothing else may be printed there; diagnostics go to stderr.
 */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { resolve } from "node:path";
import { openDb } from "../../db/client.js";
import { createMcpServer } from "./server.js";

const dbPath = process.env.DWHITE_DB ?? resolve("data/dwhite.db");

try {
  const db = openDb(dbPath);
  const server = createMcpServer(db);
  await server.connect(new StdioServerTransport());
  console.error(`Dwhite MCP server ready (db: ${dbPath})`);
  const close = () => {
    void server.close().finally(() => {
      db.$client.close();
      process.exit(0);
    });
  };
  process.stdin.on("close", close);
  process.on("SIGTERM", close);
  process.on("SIGINT", close);
} catch (err) {
  console.error("Dwhite MCP server failed to start:", err);
  process.exit(1);
}
