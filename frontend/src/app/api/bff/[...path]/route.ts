import { NextResponse } from "next/server";

import {
  decryptSession,
  encryptSession,
  getBffSessionCookieName,
  type BffSession,
} from "@/lib/bff-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BACKEND_API_URL = (
  process.env.BACKEND_API_URL ||
  "http://localhost:8000"
).replace(/\/$/, "");

const SESSION_COOKIE = getBffSessionCookieName();

const AUTH_LOGIN_PATH = "auth/login";
const AUTH_SIGNUP_PATH = "auth/signup";
const AUTH_REFRESH_PATH = "auth/refresh";
const AUTH_LOGOUT_PATH = "auth/logout";
const RESET_PASSWORD_PATH = "auth/reset-password";

const PUBLIC_AUTH_PATHS = new Set([
  "auth/forgot-password",
  "auth/resend-verification",
  "auth/verify-otp",
  "auth/resend-otp",
]);

const HOP_BY_HOP_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "host",
  "content-length",
  "cookie",
  "set-cookie",
]);

function isProduction(): boolean {
  return process.env.NODE_ENV === "production";
}

function bffError(
  status: number,
  code: string,
  message: string,
  retryable = false,
): NextResponse {
  const errorId = crypto.randomUUID();
  return NextResponse.json(
    {
      detail: {
        code,
        message,
        error_id: errorId,
        retryable,
      },
    },
    {
      status,
      headers: { "X-Error-ID": errorId },
    },
  );
}

function backendPlatformError(error: unknown): NextResponse {
  const errorId = crypto.randomUUID();
  const code =
    error && typeof error === "object" && "cause" in error
      ? String((error as { cause?: { code?: string } }).cause?.code || "")
      : "";

  const message =
    code === "ETIMEDOUT" || code === "UND_ERR_CONNECT_TIMEOUT"
      ? "InvoiAI took too long to reach the backend. Please try again."
      : "InvoiAI cannot reach the backend right now. Please try again shortly.";

  return NextResponse.json(
    {
      detail: {
        code: "BACKEND_UNAVAILABLE",
        message,
        error_id: errorId,
        retryable: true,
        service: "backend",
      },
    },
    {
      status: 503,
      headers: { "X-Error-ID": errorId },
    },
  );
}

/**
 * Remove cookies from the old direct-browser -> FastAPI architecture.
 *
 * This is especially important during migration because the browser may
 * still have old access_token / refresh_token cookies.
 */
function clearLegacyCookies(
  response: NextResponse,
): void {
  response.cookies.delete("access_token");
  response.cookies.delete("refresh_token");
}

function setSessionCookie(
  response: NextResponse,
  session: BffSession,
): void {
  response.cookies.set({
    name: SESSION_COOKIE,
    value: encryptSession(session),

    httpOnly: true,

    secure: isProduction(),

    sameSite: "lax",

    path: "/",

    maxAge: 60 * 60 * 24 * 30,
  });
}

function clearSessionCookie(
  response: NextResponse,
): void {
  response.cookies.delete(SESSION_COOKIE);
}

function jsonWithoutTokens(
  data: Record<string, unknown>,
): Record<string, unknown> {
  const sanitized = {
    ...data,
  };

  delete sanitized.access_token;
  delete sanitized.refresh_token;

  return sanitized;
}

function getSession(
  request: Request,
): BffSession | null {
  const cookieHeader =
    request.headers.get("cookie") || "";

  const escapedName =
    SESSION_COOKIE.replace(
      /[.*+?^${}()|[\]\\]/g,
      "\\$&",
    );

  const match = cookieHeader.match(
    new RegExp(
      `(?:^|;\\s*)${escapedName}=([^;]*)`,
    ),
  );

  if (!match?.[1]) {
    return null;
  }

  return decryptSession(
    decodeURIComponent(match[1]),
  );
}

/**
 * The public origin this deployment is served from.
 *
 * Behind a TLS-terminating proxy the URL Next.js sees is the internal one
 * (`http://127.0.0.1:3155/...`), so a browser `Origin` of
 * `https://preview.invoiai.online` can never equal it and every sign-in would
 * be refused as cross-site. Only an explicitly configured, exact origin is
 * trusted. The value comes from `PUBLIC_APP_ORIGIN` and from nowhere else:
 * `Host`, `X-Forwarded-Host`, `X-Forwarded-Proto` and `Referer` are never read
 * here, so a forged header cannot widen the boundary. Unset, the guard behaves
 * exactly as before and localhost / isolated tests keep their own same-origin
 * behaviour.
 */
function configuredPublicOrigins(): string[] {
  return (process.env.PUBLIC_APP_ORIGIN ?? "")
    .split(",")
    .map((value) => value.trim().replace(/\/+$/, ""))
    .filter(Boolean);
}

/**
 * Same-origin BFF requests only.
 *
 * This gives us a useful CSRF boundary because the browser no longer
 * talks directly to FastAPI.
 */
function isSameOrigin(
  request: Request,
): boolean {
  const origin =
    request.headers.get("origin");

  if (!origin) {
    return true;
  }

  const normalized =
    origin.trim().replace(/\/+$/, "");

  if (
    normalized ===
    new URL(request.url).origin
  ) {
    return true;
  }

  return configuredPublicOrigins()
    .includes(normalized);
}

function assertCsrfSafe(
  request: Request,
): NextResponse | null {
  if (
    ["GET", "HEAD", "OPTIONS"].includes(
      request.method,
    )
  ) {
    return null;
  }

  if (isSameOrigin(request)) {
    return null;
  }

  return bffError(403, "CSRF_REJECTED", "Cross-site requests are not allowed.");
}

function buildBackendUrl(
  path: string,
  request: Request,
): string {
  const incoming =
    new URL(request.url);

  return (
    `${BACKEND_API_URL}/api/v2/${path}` +
    `${incoming.search}`
  );
}

function buildBackendHeaders(
  request: Request,
  accessToken?: string,
  allowExplicitAuthorization = false,
): Headers {
  const headers = new Headers();

  request.headers.forEach(
    (value, key) => {
      const lower =
        key.toLowerCase();

      if (
        HOP_BY_HOP_HEADERS.has(
          lower,
        )
      ) {
        return;
      }

      if (lower === "authorization") {
        return;
      }

      headers.set(key, value);
    },
  );

  /**
   * Password reset is the only endpoint where the browser may
   * intentionally provide a one-time Authorization token.
   */
  if (allowExplicitAuthorization) {
    const authorization =
      request.headers.get(
        "authorization",
      );

    if (authorization) {
      headers.set(
        "Authorization",
        authorization,
      );

      return headers;
    }
  }

  if (accessToken) {
    headers.set(
      "Authorization",
      `Bearer ${accessToken}`,
    );
  }

  return headers;
}

async function readBody(
  request: Request,
): Promise<ArrayBuffer | undefined> {
  if (
    request.method === "GET" ||
    request.method === "HEAD"
  ) {
    return undefined;
  }

  return request.arrayBuffer();
}

async function backendRequest(
  request: Request,
  path: string,
  accessToken?: string,
  body?: BodyInit,
  allowExplicitAuthorization = false,
): Promise<Response> {
  return fetch(
    buildBackendUrl(path, request),
    {
      method: request.method,

      headers: buildBackendHeaders(
        request,
        accessToken,
        allowExplicitAuthorization,
      ),

      body,

      redirect: "manual",

      cache: "no-store",
    },
  );
}

function copyResponseHeaders(
  upstream: Response,
): Headers {
  const headers = new Headers();

  upstream.headers.forEach(
    (value, key) => {
      const lower =
        key.toLowerCase();

      if (
        HOP_BY_HOP_HEADERS.has(
          lower,
        )
      ) {
        return;
      }

      /*
       * Node fetch can transparently decode compressed responses.
       * Forwarding content-encoding after that can corrupt the browser
       * response.
       */
      if (
        lower === "content-encoding"
      ) {
        return;
      }

      headers.set(key, value);
    },
  );

  return headers;
}

function forwardUpstream(
  upstream: Response,
): NextResponse {
  const location =
    upstream.headers.get(
      "location",
    );

  /**
   * Preserve backend OAuth redirects.
   */
  if (
    location &&
    upstream.status >= 300 &&
    upstream.status < 400
  ) {
    const response =
      NextResponse.redirect(
        location,
        upstream.status as
          | 301
          | 302
          | 303
          | 307
          | 308,
      );

    clearLegacyCookies(response);

    return response;
  }

  const response =
    new NextResponse(
      upstream.body,
      {
        status:
          upstream.status,

        statusText:
          upstream.statusText,

        headers:
          copyResponseHeaders(
            upstream,
          ),
      },
    );

  clearLegacyCookies(response);

  return response;
}

async function forwardMfaVerification(
  upstream: Response,
): Promise<NextResponse> {
  const data = await upstream.json() as Record<string, unknown>;
  const accessToken = typeof data.access_token === "string" ? data.access_token : null;
  const refreshToken = typeof data.refresh_token === "string" ? data.refresh_token : null;
  const response = NextResponse.json(
    jsonWithoutTokens(data),
    { status: upstream.status, headers: copyResponseHeaders(upstream) },
  );
  if (upstream.ok && accessToken && refreshToken) {
    setSessionCookie(response, { accessToken, refreshToken });
  }
  clearLegacyCookies(response);
  return response;
}

/* ============================================================
   LOGIN / SIGNUP
   ============================================================ */

async function handleLoginOrSignup(
  request: Request,
  path: string,
): Promise<NextResponse> {
  const startedAt = performance.now();
  const upstream =
    await backendRequest(
      request,
      path,
      undefined,
      await readBody(request),
    );

  const contentType =
    upstream.headers.get(
      "content-type",
    ) || "";

  if (
    !contentType.includes(
      "application/json",
    )
  ) {
    if (path === AUTH_LOGIN_PATH) {
      console.info("bff_login_timing", {
        durationMs: Math.round(performance.now() - startedAt),
        status: upstream.status,
      });
    }
    return forwardUpstream(
      upstream,
    );
  }

  const data =
    (await upstream.json()) as Record<
      string,
      unknown
    >;

  if (!upstream.ok) {
    if (path === AUTH_LOGIN_PATH) {
      console.info("bff_login_timing", {
        durationMs: Math.round(performance.now() - startedAt),
        status: upstream.status,
      });
    }
    const response =
      NextResponse.json(
        data,
        {
          status:
            upstream.status,
          headers: copyResponseHeaders(upstream),
        },
      );

    clearLegacyCookies(response);

    return response;
  }

  const accessToken =
    typeof data.access_token ===
    "string"
      ? data.access_token
      : null;

  const refreshToken =
    typeof data.refresh_token ===
    "string"
      ? data.refresh_token
      : null;

  const response =
    NextResponse.json(
      jsonWithoutTokens(data),
      {
        status:
          upstream.status,
        headers: copyResponseHeaders(upstream),
      },
    );

  if (
    accessToken &&
    refreshToken
  ) {
    setSessionCookie(
      response,
      {
        accessToken,
        refreshToken,
      },
    );
  }

  clearLegacyCookies(response);

  if (path === AUTH_LOGIN_PATH) {
    console.info("bff_login_timing", {
      durationMs: Math.round(performance.now() - startedAt),
      status: upstream.status,
    });
  }

  return response;
}

/* ============================================================
   REFRESH
   ============================================================ */

function requestSessionRefresh(request: Request, session: BffSession): Promise<Response> {
  const headers = new Headers({ "Content-Type": "application/json", Accept: "application/json" });
  const requestId = request.headers.get("X-Request-ID");
  if (requestId) headers.set("X-Request-ID", requestId);

  return fetch(`${BACKEND_API_URL}/api/v2/${AUTH_REFRESH_PATH}`, {
    method: "POST",
    headers,
    body: JSON.stringify({ refresh_token: session.refreshToken }),
    redirect: "manual",
    cache: "no-store",
  });
}

async function forwardRefreshOutage(upstream: Response): Promise<NextResponse> {
  // Keep the backend's public error envelope; never relay a gateway error page.
  const data = await upstream.json().catch(() => null);
  const response = upstream.status === 503 && data?.detail?.retryable === true
    ? NextResponse.json(data, { status: 503, headers: copyResponseHeaders(upstream) })
    : backendPlatformError(undefined);
  const requestId = upstream.headers.get("X-Request-ID");
  if (requestId) response.headers.set("X-Request-ID", requestId);
  clearLegacyCookies(response);
  return response;
}

async function handleRefresh(
  request: Request,
  session: BffSession | null,
): Promise<NextResponse> {
  if (!session?.refreshToken) {
    const response = bffError(
      401,
      "SESSION_EXPIRED",
      "Session expired. Please log in again.",
    );

    clearSessionCookie(response);
    clearLegacyCookies(response);

    return response;
  }

  const upstream = await requestSessionRefresh(request, session);
  if (upstream.status >= 500) return forwardRefreshOutage(upstream);

  const data =
    (await upstream.json()) as Record<
      string,
      unknown
    >;

  if (!upstream.ok) {
    const response =
      NextResponse.json(
        data,
        {
          status:
            upstream.status,
          headers: copyResponseHeaders(upstream),
        },
      );

    clearSessionCookie(response);
    clearLegacyCookies(response);

    return response;
  }

  const accessToken =
    typeof data.access_token ===
    "string"
      ? data.access_token
      : null;

  const refreshToken =
    typeof data.refresh_token ===
    "string"
      ? data.refresh_token
      : null;

  if (
    !accessToken ||
    !refreshToken
  ) {
    const response = bffError(
      401,
      "SESSION_REFRESH_FAILED",
      "Session refresh failed. Please log in again.",
    );

    clearSessionCookie(response);
    clearLegacyCookies(response);

    return response;
  }

  const response =
    NextResponse.json(
      jsonWithoutTokens(data),
      {
        status:
          upstream.status,
        headers: copyResponseHeaders(upstream),
      },
    );

  setSessionCookie(
    response,
    {
      accessToken,
      refreshToken,
    },
  );

  clearLegacyCookies(response);

  return response;
}

/* ============================================================
   LOGOUT
   ============================================================ */

async function handleLogout(
  request: Request,
  session: BffSession | null,
): Promise<NextResponse> {
  if (session?.accessToken) {
    let upstream: Response;
    try {
      upstream = await backendRequest(
        request,
        AUTH_LOGOUT_PATH,
        session.accessToken,
      );
    } catch (error) {
      return backendPlatformError(error);
    }
    if (!upstream.ok) {
      const response = bffError(
        503,
        "SESSION_REVOCATION_FAILED",
        "Unable to safely sign out. Please try again.",
      );
      clearLegacyCookies(response);
      return response;
    }
  }

  const response =
    NextResponse.json({
      message:
        "Logged out successfully",
    });

  clearSessionCookie(response);
  clearLegacyCookies(response);

  return response;
}

/* ============================================================
   AUTHENTICATED PROXY
   ============================================================ */

async function proxyAuthenticatedRequest(
  request: Request,
  path: string,
  session: BffSession,
): Promise<NextResponse> {
  const body =
    await readBody(request);

  const allowExplicitAuthorization =
    path ===
    RESET_PASSWORD_PATH;

  let upstream =
    await backendRequest(
      request,
      path,
      session.accessToken,
      body,
      allowExplicitAuthorization,
    );

  /**
   * The browser does not refresh anything.
   *
   * BFF receives the 401, uses the encrypted refresh token,
   * obtains a new Supabase session, then retries the original
   * FastAPI request.
   */
  if (
    upstream.status === 401 &&
    path !== AUTH_REFRESH_PATH
  ) {
    const refreshResponse = await requestSessionRefresh(request, session);
    if (refreshResponse.status >= 500) return forwardRefreshOutage(refreshResponse);

    if (refreshResponse.ok) {
      const refreshed =
        (await refreshResponse.json()) as Record<
          string,
          unknown
        >;

      const accessToken =
        typeof refreshed.access_token ===
        "string"
          ? refreshed.access_token
          : null;

      const refreshToken =
        typeof refreshed.refresh_token ===
        "string"
          ? refreshed.refresh_token
          : null;

      if (
        accessToken &&
        refreshToken
      ) {
        upstream =
          await backendRequest(
            request,
            path,
            accessToken,
            body,
            allowExplicitAuthorization,
          );

        const response =
          forwardUpstream(
            upstream,
          );

        if (
          upstream.status === 401
        ) {
          clearSessionCookie(
            response,
          );

          return response;
        }

        setSessionCookie(
          response,
          {
            accessToken,
            refreshToken,
          },
        );

        return response;
      }
    }

    const response =
      forwardUpstream(
        upstream,
      );

    clearSessionCookie(
      response,
    );

    return response;
  }

  const response = path === "auth/mfa/verify"
    ? await forwardMfaVerification(upstream)
    : forwardUpstream(upstream);
  if (path === RESET_PASSWORD_PATH) {
    clearSessionCookie(response);
    clearLegacyCookies(response);
  }
  return response;
}

/* ============================================================
   MAIN BFF HANDLER
   ============================================================ */

async function handlerInternal(
  request: Request,
  context: {
    params: Promise<{
      path: string[];
    }>;
  },
): Promise<NextResponse> {
  const csrfFailure =
    assertCsrfSafe(
      request,
    );

  if (csrfFailure) {
    return csrfFailure;
  }

  const {
    path: segments,
  } = await context.params;

  const path =
    segments.join("/");

  if (!path) {
    return bffError(404, "BFF_PATH_REQUIRED", "BFF route requires a backend path.");
  }

  /*
   * Login/signup establish the BFF session.
   */
  if (
    path === AUTH_LOGIN_PATH ||
    path === AUTH_SIGNUP_PATH
  ) {
    return handleLoginOrSignup(
      request,
      path,
    );
  }

  const session =
    getSession(request);

  /*
   * Explicit refresh is supported, but the browser normally never
   * needs to call this because authenticated requests automatically
   * refresh inside the BFF.
   */
  if (
    path === AUTH_REFRESH_PATH
  ) {
    return handleRefresh(
      request,
      session,
    );
  }

  if (
    path === AUTH_LOGOUT_PATH
  ) {
    return handleLogout(
      request,
      session,
    );
  }

  /*
   * Public auth endpoints.
   */
  if (
    PUBLIC_AUTH_PATHS.has(
      path,
    )
  ) {
    return forwardUpstream(
      await backendRequest(
        request,
        path,
        undefined,
        await readBody(request),
      ),
    );
  }

  /*
   * Password recovery can operate without a BFF session because the
   * reset page supplies the one-time Supabase recovery token.
   */
  if (
    !session &&
    path === RESET_PASSWORD_PATH
  ) {
    return forwardUpstream(
      await backendRequest(
        request,
        path,
        undefined,
        await readBody(request),
        true,
      ),
    );
  }

  /*
   * Every other backend API request requires a BFF session.
   */
  if (!session) {
    return bffError(401, "AUTHENTICATION_REQUIRED", "Authentication required.");
  }

  return proxyAuthenticatedRequest(
    request,
    path,
    session,
  );
}

async function handler(
  request: Request,
  context: {
    params: Promise<{
      path: string[];
    }>;
  },
): Promise<NextResponse> {
  let response: NextResponse;
  try {
    response = await handlerInternal(request, context);
  } catch (error) {
    console.error("BFF backend/platform error", error);
    response = backendPlatformError(error);
  }
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export const GET = handler;
export const POST = handler;
export const PUT = handler;
export const PATCH = handler;
export const DELETE = handler;
export const OPTIONS = handler;
