import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { openDb, DEFAULT_USER_ID as U, type Db } from "../src/db/client.js";
import { buildAddInfoPrompt, buildScanPrompt } from "../src/domain/prompts.js";
import { getProfile, updateProfile } from "../src/domain/profile.js";
import { getScanState, submitProposals } from "../src/domain/proposals.js";
import { createApp } from "../src/server/app.js";
import { createMcpServer } from "../src/server/mcp/server.js";

let db: Db;
beforeEach(() => {
  db = openDb(":memory:");
  updateProfile(db, U, { timezone: "Europe/Belgrade" });
});
afterEach(() => db.$client.close());

const NOW = new Date("2026-11-06T15:00:00.000Z");
const scan = (opts: Parameters<typeof buildScanPrompt>[2] = {}) => buildScanPrompt(db, U, { now: NOW, ...opts });
const markScanned = (source: "slack" | "gmail", status: "ok" | "failed", to?: string) =>
  submitProposals(db, U, { sourcesScanned: [{ source, status, to, ...(status === "failed" ? { error: "down" } : {}) }] }, [
    { kind: "question", question: "placeholder" },
  ]);

describe("scan prompt", () => {
  it("defaults to Slack and a first-scan look-back in the user's time zone", () => {
    const text = scan();
    expect(text).toContain("- Slack, since 30 Oct 2026, 16:00 Europe/Belgrade (2026-10-30T15:00:00Z) (first scan: last 7 days)");
    expect(text).not.toContain("Gmail");
    expect(text).toMatch(/call Dwhite get_context first/i);
    expect(text).toContain("find_by_source");
    expect(text).toContain("ONE submit_proposals call");
    expect(text).toMatch(/never send, post, react, edit, schedule or create anything/);
  });

  it("starts from the last successful scan; a failed scan does not move it", () => {
    markScanned("slack", "ok", "2026-11-05T08:30:00.000Z");
    markScanned("slack", "failed", "2026-11-06T14:00:00.000Z");
    expect(getScanState(db, U).slack!.lastScannedTo).toBe("2026-11-05T08:30:00.000Z");
    expect(scan()).toContain("- Slack, since my last scan, 5 Nov 2026, 09:30 Europe/Belgrade (2026-11-05T08:30:00Z)");
  });

  it("uses the chosen sources and project scope", () => {
    const text = scan({ sources: ["gmail", "tldv"], project: "Atlas" });
    expect(text).toContain("- Gmail, since");
    expect(text).toContain("- tl;dv, since");
    expect(text).not.toContain("- Slack");
    expect(text).toContain('Only consider items related to the project "Atlas"');
  });

  it("follows the saved default sources, stored in a stable order", () => {
    updateProfile(db, U, { scanSources: ["gcal", "slack", "youtrack"] });
    expect(getProfile(db, U).scanSources).toEqual(["slack", "youtrack", "gcal"]);
    const lines = scan().split("\n").filter((l) => l.startsWith("- "));
    expect(lines.map((l) => l.split(",")[0])).toEqual(["- Slack", "- YouTrack", "- Google Calendar"]);
  });

  it("add_info wraps the pasted text", () => {
    expect(buildAddInfoPrompt("Ana: can you review the PR by Friday?")).toContain('"""\nAna: can you review the PR by Friday?\n"""');
  });
});

describe("REST", () => {
  it("serves the scan prompt and validates sources", async () => {
    const app = createApp(db);
    const ok = await app.request("/api/prompts/scan?sources=slack,gmail&project=Atlas");
    expect(ok.status).toBe(200);
    const { text } = (await ok.json()) as { text: string };
    expect(text).toContain("- Gmail");
    expect((await app.request("/api/prompts/scan?sources=slack,myspace")).status).toBe(400);

    const bad = await app.request("/api/profile", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ scanSources: [] }),
    });
    expect(bad.status).toBe(400);
  });
});

describe("MCP prompts", () => {
  it("lists the prompts and renders scan and add_info", async () => {
    const [c, s] = InMemoryTransport.createLinkedPair();
    await createMcpServer(db).connect(s);
    const client = new Client({ name: "t", version: "1" });
    await client.connect(c);

    const { prompts } = await client.listPrompts();
    expect(prompts.map((p) => p.name).sort()).toEqual(["add_info", "end_of_day", "review_today", "scan"]);

    const scanned = await client.getPrompt({ name: "scan", arguments: { sources: "youtrack", project: "Atlas" } });
    const text = (scanned.messages[0]!.content as { text: string }).text;
    expect(text).toContain("- YouTrack, since");
    expect(text).toContain('"Atlas"');

    // Unknown sources fall back to the defaults rather than failing in the prompt menu.
    const fallback = await client.getPrompt({ name: "scan", arguments: { sources: "myspace" } });
    expect((fallback.messages[0]!.content as { text: string }).text).toContain("- Slack, since");

    const added = await client.getPrompt({ name: "add_info", arguments: { text: "Call the bank" } });
    expect((added.messages[0]!.content as { text: string }).text).toContain("Call the bank");
    await client.close();
  });
});
