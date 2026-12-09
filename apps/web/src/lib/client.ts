"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export async function api<T>(url: string, init: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: init.method ?? (init.body ? "POST" : "GET"),
      headers: init.body ? { "Content-Type": "application/json" } : undefined,
      body: init.body ? JSON.stringify(init.body) : undefined,
      signal: init.signal,
    });
  } catch (error) {
    if ((error as Error).name === "AbortError") throw error;
    throw new ApiError("The server could not be reached. Check your connection and try again.", 0);
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const { error, ...extra } = data as { error?: string };
    throw new ApiError(error ?? "Something went wrong. Try again.", response.status, extra);
  }
  return data as T;
}

/** Loads a URL; `again` returns how long to wait before loading it once more. */
export function useApi<T>(url: string | null, again?: (data: T) => number | null) {
  const [state, setState] = useState<{ url: string | null; data?: T; error?: ApiError }>({ url });
  const [version, setVersion] = useState(0);
  const repeat = useRef(again);
  repeat.current = again;

  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const data = await api<T>(url, { signal: controller.signal });
        setState({ url, data });
        const wait = repeat.current?.(data);
        if (wait) timer = setTimeout(load, wait);
      } catch (error) {
        if (controller.signal.aborted) return;
        setState((previous) => ({ url, data: previous.url === url ? previous.data : undefined, error: error as ApiError }));
        // A dropped connection while waiting should not end the wait.
        if ((error as ApiError).status === 0 && repeat.current) timer = setTimeout(load, 3000);
      }
    };
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [url, version]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  const fresh = state.url === url;
  return {
    data: fresh ? state.data : undefined,
    error: fresh ? state.error : undefined,
    loading: !!url && (!fresh || (!state.data && !state.error)),
    reload,
  };
}

export const shortSha = (sha: string | null | undefined) => (sha && /^[0-9a-f]{40}$/.test(sha) ? sha.slice(0, 7) : sha);
