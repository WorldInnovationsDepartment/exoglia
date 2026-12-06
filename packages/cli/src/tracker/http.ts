// HTTP for tracker clients: the runtime's own fetch, a timeout, and errors that name the source and
// the status but never a credential or a response body that could echo one.

import { EnvironmentError } from "../errors.ts";

export class TrackerError extends EnvironmentError {
  constructor(
    readonly source: string,
    message: string,
    readonly status: number | null,
    code = "tracker-failed",
  ) {
    super(`${source}: ${message}`, { code });
  }
}

export function timeoutMs(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.EXO_TRACKER_TIMEOUT_MS);
  return Number.isFinite(n) && n > 0 ? n : 30_000;
}

export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

/** Longest wait a 429 may ask for before the request fails instead (an hourly job does not sleep for minutes). */
export const MAX_RETRY_WAIT_S = 60;

/**
 * Sends a request; throws TrackerError on a network failure, a timeout or a status outside 2xx.
 * `retries`: how many times a 429 is sent again after the wait its `Retry-After` asks for (0, the
 * default, keeps Linear and Jira as they were; the Notion client asks for 3).
 */
export async function request(
  source: string,
  url: string,
  init: RequestInit,
  opts: { fetcher?: Fetcher; env?: NodeJS.ProcessEnv; allow404?: boolean; retries?: number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<Response> {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  for (let attempt = 0; ; attempt++) {
    const res = await send(source, url, init, opts);
    if (res.status !== 429 || attempt >= (opts.retries ?? 0)) return check(source, res, opts.allow404 ?? false);
    const wait = retryAfter(res.headers.get("retry-after"));
    if (wait === null || wait > MAX_RETRY_WAIT_S) return check(source, res, false);
    await res.body?.cancel();
    await sleep(wait * 1000);
  }
}

/** Seconds from a `Retry-After` header (a number; a date is not used by these trackers), 1 when absent. */
function retryAfter(h: string | null): number | null {
  if (h === null || h.trim() === "") return 1;
  const n = Number(h.trim());
  return Number.isFinite(n) && n >= 0 ? n : null;
}

async function send(source: string, url: string, init: RequestInit, opts: { fetcher?: Fetcher; env?: NodeJS.ProcessEnv }): Promise<Response> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs(opts.env));
  try {
    return await (opts.fetcher ?? fetch)(url, { ...init, signal: ctl.signal });
  } catch (e) {
    const why = ctl.signal.aborted ? `no answer within ${Math.round(timeoutMs(opts.env) / 1000)} s` : (e instanceof Error ? e.message : String(e)).replace(/\s+/g, " ");
    throw new TrackerError(source, `could not reach the tracker (${why})`, null, "tracker-unreachable");
  } finally {
    clearTimeout(t);
  }
}

async function check(source: string, res: Response, allow404: boolean): Promise<Response> {
  if (res.ok || (allow404 && res.status === 404)) return res;
  if (res.status === 401 || res.status === 403)
    throw new TrackerError(source, `the tracker rejected the credential (HTTP ${res.status}); check the setting for this source in the credentials file`, res.status, "tracker-rejected");
  if (res.status === 429) throw new TrackerError(source, `rate limited (HTTP 429, retry after ${res.headers.get("retry-after") ?? "?"} s)`, 429, "tracker-rate-limited");
  let detail = "";
  try {
    // Jira: errorMessages and errors; Linear: errors[].message; Notion: {object: "error", code, message}.
    const b = (await res.json()) as { errorMessages?: string[]; errors?: Record<string, string> | { message?: string }[]; object?: string; code?: string; message?: string };
    const msgs = [
      ...(b.errorMessages ?? []),
      ...(Array.isArray(b.errors) ? b.errors.map((e) => e.message ?? "") : Object.entries(b.errors ?? {}).map(([k, v]) => `${k}: ${v}`)),
      ...(b.object === "error" && typeof b.message === "string" ? [`${b.code ? `${b.code}: ` : ""}${b.message}`] : []),
    ];
    detail = msgs.filter(Boolean).join("; ").slice(0, 300);
  } catch {
    /* no JSON body */
  }
  throw new TrackerError(source, `HTTP ${res.status}${detail ? `: ${detail}` : ""}`, res.status);
}
