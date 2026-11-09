/**
 * The app version is the hashed entry script that index.html loads (e.g. "/assets/index-BO_XaNMJ.js").
 * Vite changes the hash whenever the web app's code changes, and both the server (reading the built
 * index.html) and an open tab (reading its own <script> tag) can see it without a separate build step.
 */
const ENTRY_SCRIPT = /<script[^>]*type="module"[^>]*src="(\/assets\/[^"]+\.js)"/;

/** Entry script path from an index.html, or null if there is none (e.g. dev server). */
export function entryScriptFromHtml(html: string): string | null {
  return ENTRY_SCRIPT.exec(html)?.[1] ?? null;
}
