import "server-only";
import { NextResponse } from "next/server";
import type { z } from "zod";

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export const NOT_FOUND = "Not found. If this is private, sign in with an account that has access.";
export const notFound = () => new HttpError(404, NOT_FOUND);

/** Browsers send Origin on cross-site writes, so a mismatch means another site is asking. */
function assertSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const crossSite = request.headers.get("sec-fetch-site") === "cross-site";
  if (crossSite || (origin && URL.parse(origin)?.host !== host)) {
    throw new HttpError(403, "This request came from another site.");
  }
}

export function route<P = Record<string, string>>(handler: (request: Request, params: P) => Promise<unknown>) {
  return async (request: Request, context: { params: Promise<P> }): Promise<Response> => {
    try {
      if (request.method !== "GET" && request.method !== "HEAD") assertSameOrigin(request);
      const result = await handler(request, await context.params);
      if (result instanceof Response) return result;
      return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      if (error instanceof HttpError) {
        return NextResponse.json({ error: error.message, ...error.extra }, { status: error.status });
      }
      // Errors written for people travel as they are; everything else stays in the log.
      const name = (error as Error).name;
      if (name === "UserError" || name === "InvalidRepoUrl") {
        return NextResponse.json({ error: (error as Error).message }, { status: 400 });
      }
      // Only a misconfigured address can cause this, so the operator is told which one.
      if (name === "EgressBlocked") return NextResponse.json({ error: (error as Error).message }, { status: 502 });
      console.error(error);
      return NextResponse.json({ error: "Something went wrong on our side. Try again." }, { status: 500 });
    }
  };
}

export async function readBody<T extends z.ZodType>(request: Request, schema: T): Promise<z.infer<T>> {
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    throw new HttpError(415, "Send JSON.");
  }
  const text = await request.text();
  if (text.length > 20_000) throw new HttpError(413, "That request is too large.");
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new HttpError(400, "Send valid JSON.");
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new HttpError(400, "Some of the details sent were missing or not allowed.");
  return parsed.data;
}
