import type { SourceType } from "../db/schema.js";

const HOST_SOURCES: Array<[RegExp, SourceType]> = [
  [/(^|\.)slack\.com$/, "slack"],
  [/(^|\.)tldv\.io$/, "tldv"],
  [/(^|\.)youtrack\.cloud$|(^|\.)myjetbrains\.com$|^youtrack\./, "youtrack"],
  [/^mail\.google\.com$/, "gmail"],
  [/^calendar\.google\.com$/, "gcal"],
];

/** Best-effort source type from a link's host; unknown hosts are "other". */
export function detectSource(url: string): SourceType {
  const host = new URL(url).hostname.toLowerCase();
  return HOST_SOURCES.find(([re]) => re.test(host))?.[1] ?? "other";
}

/** URL without fragment, trailing slash or utm_* parameters, lower-cased host. */
export function urlSourceKey(url: string): string {
  const u = new URL(url);
  u.hash = "";
  for (const p of [...u.searchParams.keys()]) if (/^utm_/i.test(p)) u.searchParams.delete(p);
  u.hostname = u.hostname.toLowerCase();
  const s = u.toString();
  return `url:${s.endsWith("/") && u.pathname !== "/" ? s.slice(0, -1) : s}`;
}

/** Readable default title when the user doesn't give one. */
export function defaultSourceTitle(url: string): string {
  const u = new URL(url);
  const path = u.pathname === "/" ? "" : u.pathname;
  return (u.hostname + path).slice(0, 200);
}

/** Slack "p1730812345123456" permalink segment → "1730812345.123456". */
function slackTsFromP(p: string): string | null {
  const m = /^p(\d{10})(\d{6})$/.exec(p);
  return m ? `${m[1]}.${m[2]}` : null;
}

/**
 * Slack thread key: channel + thread ROOT timestamp, so a reply and its thread map to the same key.
 * Handles https://<ws>.slack.com/archives/C…/p…[?thread_ts=…] and https://app.slack.com/client/T…/C…/thread/C…-<ts>.
 */
export function slackKeyFromUrl(url: string): string | null {
  const u = new URL(url);
  const parts = u.pathname.split("/").filter(Boolean);
  const archives = parts.indexOf("archives");
  if (archives >= 0 && parts[archives + 1]) {
    const channel = parts[archives + 1]!;
    const threadTs = u.searchParams.get("thread_ts");
    const ts = threadTs && /^\d+\.\d+$/.test(threadTs) ? threadTs : parts[archives + 2] ? slackTsFromP(parts[archives + 2]!) : null;
    return ts ? `slack:${channel}:${ts}` : `slack:${channel}`;
  }
  const thread = parts.indexOf("thread");
  if (thread >= 0 && parts[thread + 1]) {
    const m = /^(C[A-Z0-9]+|D[A-Z0-9]+|G[A-Z0-9]+)-(\d+\.\d+)$/.exec(parts[thread + 1]!);
    if (m) return `slack:${m[1]}:${m[2]}`;
  }
  return null;
}

/** Short stable hash (FNV-1a) of normalized text. */
export function textFingerprint(text: string): string {
  const norm = text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  let h = 0x811c9dc5;
  for (let i = 0; i < norm.length; i++) {
    h ^= norm.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

export interface SourceRefLike {
  source: SourceType;
  url?: string | null;
  externalId?: string | null;
  title?: string;
  excerpt?: string | null;
}

/**
 * Normalized key that identifies "the same source" across scans and tools.
 * A source key belongs to at most one sticky; this is the basis of duplicate prevention.
 */
export function sourceKeyFor(ref: SourceRefLike): string {
  const ext = ref.externalId?.trim();
  switch (ref.source) {
    case "slack": {
      const fromUrl = ref.url ? slackKeyFromUrl(ref.url) : null;
      if (fromUrl) return fromUrl;
      if (ext) return `slack:${ext}`;
      break;
    }
    case "youtrack": {
      const id = ext ?? (ref.url ? /\/issue\/([A-Za-z][\w]*-\d+)/.exec(new URL(ref.url).pathname)?.[1] : undefined);
      if (id) return `youtrack:${id.toUpperCase()}`;
      break;
    }
    case "gmail": {
      const id = ext ?? (ref.url ? new URL(ref.url).hash.split("/").pop() || undefined : undefined);
      if (id) return `gmail:${id}`;
      break;
    }
    case "gcal":
      if (ext) return `gcal:${ext}`;
      break;
    case "tldv": {
      // One meeting has many action items: key = meeting + fingerprint of the item text.
      // Provisional until the tl;dv phase tunes it.
      const meeting = ext ?? (ref.url ? /\/meetings\/([\w-]+)/.exec(new URL(ref.url).pathname)?.[1] : undefined);
      const item = ref.excerpt || ref.title;
      if (meeting) return item ? `tldv:${meeting}:${textFingerprint(item)}` : `tldv:${meeting}`;
      break;
    }
    default:
      if (ext && !ref.url) return `${ref.source}:${ext}`;
  }
  if (ref.url) return urlSourceKey(ref.url);
  if (ext) return `${ref.source}:${ext}`;
  throw new Error("A source needs a url or an externalId");
}
