import type {
  ApiError,
  ArchiveItemDto,
  BoardDto,
  DailyReviewDto,
  TodayDto,
  ProfileDto,
  SourceDto,
  StickyDetailDto,
  StickyDto,
  TimelineItemDto,
  UpdateProfileInput,
  ResetPart,
  ResetResultDto,
  SetupInput,
  UpdateStickyInput,
} from "../shared/api";
import type { ApplyResult, BatchDto, ProposalEdits } from "../shared/proposals";

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => null)) as ApiError | null;
    throw new Error(err?.error ?? `${method} ${path} failed (${res.status})`);
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}

export interface ArchiveFilters {
  q?: string;
  project?: string;
  from?: string;
  to?: string;
}

export const api = {
  board: () => request<BoardDto>("GET", "/api/board"),
  detail: (id: number) => request<StickyDetailDto>("GET", `/api/stickies/${id}`),
  projects: () => request<string[]>("GET", "/api/projects"),
  profile: () => request<ProfileDto>("GET", "/api/profile"),
  proposals: () => request<BatchDto[]>("GET", "/api/proposals"),
  today: () => request<TodayDto>("GET", "/api/today"),
  reviews: () => request<DailyReviewDto[]>("GET", "/api/reviews"),
  setFocus: (id: number, date: string | null) => request<StickyDto>("PUT", `/api/stickies/${id}/focus`, { date }),
  reviewTodayPrompt: () => request<{ text: string }>("GET", "/api/prompts/review-today"),
  endOfDayPrompt: () => request<{ text: string }>("GET", "/api/prompts/end-of-day"),
  scanPrompt: (o: { sources?: string[]; project?: string }) => {
    const qs = new URLSearchParams();
    if (o.sources?.length) qs.set("sources", o.sources.join(","));
    if (o.project) qs.set("project", o.project);
    return request<{ text: string }>("GET", `/api/prompts/scan?${qs}`);
  },
  changes: () => request<{ version: string; pendingProposals: number; appVersion: string | null }>("GET", "/api/changes"),
  acceptProposal: (id: number, edits?: ProposalEdits, force?: boolean) =>
    request<ApplyResult>("POST", `/api/proposals/${id}/accept`, { edits, force }),
  rejectProposal: (id: number, reason?: string) =>
    request<ApplyResult>("POST", `/api/proposals/${id}/reject`, { reason }),
  saveProfile: (p: UpdateProfileInput) => request<ProfileDto>("PUT", "/api/profile", p),
  completeSetup: (input: SetupInput) => request<ProfileDto>("POST", "/api/setup", input),
  reset: (parts: ResetPart[], confirm: string) => request<ResetResultDto>("POST", "/api/reset", { parts, confirm }),
  archive: (f: ArchiveFilters) => {
    const qs = new URLSearchParams(Object.entries(f).filter((e): e is [string, string] => Boolean(e[1])));
    return request<ArchiveItemDto[]>("GET", `/api/archive?${qs}`);
  },
  timeline: (from?: string) =>
    request<TimelineItemDto[]>("GET", `/api/timeline${from ? `?${new URLSearchParams({ from })}` : ""}`),
  create: (summary: string, x: number, y: number, details?: string) =>
    request<StickyDto>("POST", "/api/stickies", { summary, details, x, y }),
  move: (id: number, x: number, y: number) =>
    request<StickyDto>("PUT", `/api/stickies/${id}/position`, { x, y }),
  update: (id: number, patch: UpdateStickyInput) => request<StickyDto>("PATCH", `/api/stickies/${id}`, patch),
  complete: (id: number, comment: string) => request<StickyDto>("POST", `/api/stickies/${id}/complete`, { comment }),
  reopen: (id: number) => request<StickyDto>("POST", `/api/stickies/${id}/reopen`),
  remove: (id: number) => request<void>("DELETE", `/api/stickies/${id}`),
  addSource: (id: number, url: string, title?: string) =>
    request<SourceDto>("POST", `/api/stickies/${id}/sources`, { url, title: title || undefined }),
  removeSource: (id: number, sourceId: number) =>
    request<void>("DELETE", `/api/stickies/${id}/sources/${sourceId}`),
};
