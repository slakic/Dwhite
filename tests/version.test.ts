import { describe, expect, it } from "vitest";
import { openDb } from "../src/db/client.js";
import { createApp } from "../src/server/app.js";
import { entryScriptFromHtml } from "../src/shared/version.js";

describe("app version", () => {
  it("reads the hashed entry script from index.html", () => {
    const html = `<head><script type="module" crossorigin src="/assets/index-BO_XaNMJ.js"></script>
      <link rel="stylesheet" crossorigin href="/assets/index-abc.css"></head>`;
    expect(entryScriptFromHtml(html)).toBe("/assets/index-BO_XaNMJ.js");
    // Vite dev server: no hashed bundle.
    expect(entryScriptFromHtml(`<script type="module" src="/src/web/main.tsx"></script>`)).toBeNull();
  });

  it("is reported with the change check", async () => {
    const db = openDb(":memory:");
    const withVersion = await (await createApp(db, { appVersion: "/assets/index-1.js" }).request("/api/changes")).json();
    expect(withVersion).toMatchObject({ appVersion: "/assets/index-1.js", pendingProposals: 0 });
    expect(await (await createApp(db).request("/api/changes")).json()).toMatchObject({ appVersion: null });
    db.$client.close();
  });
});
