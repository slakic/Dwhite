import type { ApiError, BoardDto, StickyDto } from "../shared/api";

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

export const api = {
  board: () => request<BoardDto>("GET", "/api/board"),
  create: (summary: string, x: number, y: number) =>
    request<StickyDto>("POST", "/api/stickies", { summary, x, y }),
  move: (id: number, x: number, y: number) =>
    request<StickyDto>("PUT", `/api/stickies/${id}/position`, { x, y }),
  rename: (id: number, summary: string) =>
    request<StickyDto>("PATCH", `/api/stickies/${id}`, { summary }),
  remove: (id: number) => request<void>("DELETE", `/api/stickies/${id}`),
};
