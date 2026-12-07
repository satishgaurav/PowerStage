import type {
  Analysis,
  Design,
  Library,
  McResult,
  Meta,
  PresetSummary,
  SweepResult,
} from "./types";

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** ``/api/x`` under the path the app is served from (``/`` locally, a sub-path when deployed behind one) */
const at = (path: string) => import.meta.env.BASE_URL + path.slice(1);

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(at(path), init);
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = (await res.json()) as { detail?: unknown };
      if (body.detail)
        detail = typeof body.detail === "string" ? body.detail : JSON.stringify(body.detail);
    } catch {
      // not JSON - keep the status text
    }
    throw new ApiError(res.status, detail);
  }
  return (await res.json()) as T;
}

const json = (body: unknown, signal?: AbortSignal): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
  signal,
});

export const api = {
  presets: () => request<PresetSummary[]>("/api/presets"),
  meta: () => request<Meta>("/api/meta"),
  library: () => request<Library>("/api/library"),
  analyze: (d: Design, signal?: AbortSignal) => request<Analysis>("/api/analyze", json(d, signal)),
  sweep: (
    body: { design: Design; key: string; start: number; stop: number; n: number; log: boolean },
    signal?: AbortSignal,
  ) => request<SweepResult>("/api/sweep", json(body, signal)),
  monteCarlo: (body: { design: Design; n: number; seed: number }, signal?: AbortSignal) =>
    request<McResult>("/api/montecarlo", json(body, signal)),
};
