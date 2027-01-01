import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { registerHooks } from "node:module";
import test from "node:test";

import { decryptSession, encryptSession, getBffSessionCookieName } from "./bff-session.ts";

// Node's test runner doesn't read Next's tsconfig aliases or extension rules.
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@/lib/bff-session") {
      specifier = new URL("./bff-session.ts", import.meta.url).href;
    } else if (specifier === "next/server") {
      specifier = "next/server.js";
    }
    return nextResolve(specifier, context);
  },
});
const { GET, POST } = await import("../app/api/bff/[...path]/route.ts");
hooks.deregister();

const COOKIE = getBffSessionCookieName();
const REQUEST_ID = "84d98478e21c45829d5fb367708b711b";

const WORKFLOW = "documents/example/workflow";
const OLD_SESSION = { accessToken: "old-access", refreshToken: "old-refresh" };
const NEW_SESSION = { accessToken: "new-access", refreshToken: "new-refresh" };

function upstreamError(status, code, retryable = false) {
  const errorId = randomUUID();
  return Response.json({ detail: { code, error_id: errorId, request_id: REQUEST_ID, retryable } }, {
    status,
    headers: { "X-Error-ID": errorId, "X-Request-ID": REQUEST_ID },
  });
}

function handle(path, { method = "GET", cookie } = {}) {
  const headers = { "X-Request-ID": REQUEST_ID, Authorization: "Bearer browser-supplied" };
  if (cookie) headers.Cookie = `${COOKIE}=${cookie}`;
  return (method === "POST" ? POST : GET)(new Request(`http://localhost/api/bff/${path}`, { method, headers }), {
    params: Promise.resolve({ path: path.split("/") }),
  });
}

/**
 * A POST to the BFF with an explicit request URL and Origin, so the CSRF
 * boundary can be exercised exactly as the browser presents it.
 */
function postWithOrigin({
  path = "auth/login",
  url = `http://localhost/api/bff/${path}`,
  origin,
  headers: extra = {},
  method = "POST",
} = {}) {
  const headers = {
    "Content-Type": "application/json",
    "X-Request-ID": REQUEST_ID,
    ...extra,
  };
  if (origin) headers.Origin = origin;
  return POST(
    new Request(url, { method, headers, body: JSON.stringify({ email: "nobody@example.invalid", password: "x" }) }),
    { params: Promise.resolve({ path: path.split("/") }) },
  );
}

function withPublicOrigin(t, value) {
  const previous = process.env.PUBLIC_APP_ORIGIN;
  if (value === undefined) delete process.env.PUBLIC_APP_ORIGIN;
  else process.env.PUBLIC_APP_ORIGIN = value;
  t.after(() => {
    if (previous === undefined) delete process.env.PUBLIC_APP_ORIGIN;
    else process.env.PUBLIC_APP_ORIGIN = previous;
  });
}

function mockBackend(t, ...responses) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push({ path: new URL(url).pathname, ...init, headers: new Headers(init.headers) });
    const response = responses.shift();
    if (response instanceof Error) throw response;
    return response ?? Response.json({ unexpected: true }, { status: 500 });
  });
  return calls;
}

function sessionCookie(t) {
  const previous = process.env.BFF_SESSION_SECRET;
  process.env.BFF_SESSION_SECRET = randomBytes(32).toString("hex");
  t.after(() => {
    if (previous === undefined) delete process.env.BFF_SESSION_SECRET;
    else process.env.BFF_SESSION_SECRET = previous;
  });
  return encryptSession(OLD_SESSION);
}

function getSessionCookie(response) {
  return response.cookies.get(COOKIE)?.value;
}

async function assertCorrelatedError(response, status, code, retryable) {
  assert.equal(response.status, status);
  const { detail } = await response.json();
  assert.equal(detail.code, code);
  assert.equal(detail.retryable, retryable);
  assert.ok(detail.error_id);
  assert.equal(response.headers.get("X-Error-ID"), detail.error_id);
  assert.equal(response.headers.get("X-Request-ID"), REQUEST_ID);
  assert.equal(detail.request_id, REQUEST_ID);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
}

for (const mode of ["automatic", "explicit"]) {
  const refresh = (cookie) => mode === "automatic"
    ? handle(WORKFLOW, { cookie })
    : handle("auth/refresh", { method: "POST", cookie });
  const preceding = () => mode === "automatic" ? [upstreamError(401, "AUTHENTICATION_FAILED")] : [];

  test(`${mode} refresh relays a correlated retryable outage without replacing the session`, async (t) => {
    const cookie = sessionCookie(t);
    const calls = mockBackend(t, ...preceding(), upstreamError(503, "SUPABASE_AUTH_UNAVAILABLE", true));
    const response = await refresh(cookie);
    await assertCorrelatedError(response, 503, "SUPABASE_AUTH_UNAVAILABLE", true);
    assert.equal(getSessionCookie(response), undefined);
    assert.equal(calls.length, mode === "automatic" ? 2 : 1);
    const grant = calls.at(-1);
    assert.equal(grant.path, "/api/v2/auth/refresh");
    assert.equal(grant.method, "POST");
    assert.deepEqual(JSON.parse(grant.body), { refresh_token: OLD_SESSION.refreshToken });
    assert.equal(grant.headers.get("X-Request-ID"), REQUEST_ID);
    assert.equal(grant.headers.has("Authorization"), false);
    assert.equal(grant.headers.has("Cookie"), false);
  });

  test(`${mode} refresh maps an unstructured gateway outage to a safe retryable 503`, async (t) => {
    const cookie = sessionCookie(t);
    mockBackend(t, ...preceding(), new Response("synthetic private gateway diagnostic", { status: 502 }));
    const response = await refresh(cookie);
    assert.equal(response.status, 503);
    const { detail } = await response.json();
    assert.equal(detail.code, "BACKEND_UNAVAILABLE");
    assert.equal(detail.retryable, true);
    assert.equal(response.headers.get("X-Error-ID"), detail.error_id);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    assert.equal(getSessionCookie(response), undefined);
    assert.doesNotMatch(JSON.stringify(detail), /synthetic private gateway diagnostic/);
  });

  test(`${mode} refresh still clears a rejected session`, async (t) => {
    const cookie = sessionCookie(t);
    const calls = mockBackend(t, ...preceding(), upstreamError(401, "AUTHENTICATION_FAILED"));
    const response = await refresh(cookie);
    assert.equal(response.status, 401);
    assert.equal(getSessionCookie(response), "");
    assert.equal(calls.length, mode === "automatic" ? 2 : 1);
  });

  test(`${mode} refresh rotates the encrypted session without exposing tokens`, async (t) => {
    const cookie = sessionCookie(t);
    const calls = mockBackend(t, ...preceding(), Response.json({
      access_token: NEW_SESSION.accessToken,
      refresh_token: NEW_SESSION.refreshToken,
      is_verified: true,
    }), Response.json({ status: "complete" }));
    const response = await refresh(cookie);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    assert.deepEqual(decryptSession(getSessionCookie(response)), NEW_SESSION);
    assert.equal(response.cookies.get(COOKIE)?.httpOnly, true);
    const body = await response.json();
    if (mode === "automatic") {
      assert.deepEqual(body, { status: "complete" });
      assert.equal(calls.length, 3);
      assert.equal(calls[0].headers.get("Authorization"), `Bearer ${OLD_SESSION.accessToken}`);
      assert.equal(calls[2].headers.get("Authorization"), `Bearer ${NEW_SESSION.accessToken}`);
    } else {
      assert.equal(calls.length, 1);
      assert.deepEqual(body, { is_verified: true });
    }
  });
}

test("the configured public origin is accepted behind a TLS-terminating proxy", async (t) => {
  withPublicOrigin(t, "https://preview.invoiai.online");
  sessionCookie(t);
  const calls = mockBackend(t, Response.json({ access_token: "a", refresh_token: "b", user_id: "u" }));
  // Next.js sees the internal URL under TLS termination; the browser sends the
  // public origin. The configured origin is the only reason this is accepted.
  const response = await postWithOrigin({
    url: "http://127.0.0.1:3155/api/bff/auth/login",
    origin: "https://preview.invoiai.online",
  });
  assert.equal(response.status, 200);
  assert.equal(calls.length, 1);
});

test("an unconfigured environment still refuses the public origin", async (t) => {
  withPublicOrigin(t, undefined);
  const calls = mockBackend(t, Response.json({}));
  const response = await postWithOrigin({
    url: "http://127.0.0.1:3155/api/bff/auth/login",
    origin: "https://preview.invoiai.online",
  });
  assert.equal(response.status, 403);
  assert.equal((await response.json()).detail.code, "CSRF_REJECTED");
  assert.equal(calls.length, 0);
});

test("a foreign origin is rejected even when the public origin is configured", async (t) => {
  withPublicOrigin(t, "https://preview.invoiai.online");
  const calls = mockBackend(t, Response.json({}));
  const response = await postWithOrigin({
    url: "http://127.0.0.1:3155/api/bff/auth/login",
    origin: "https://preview.invoiai.online.evil.example",
  });
  assert.equal(response.status, 403);
  assert.equal((await response.json()).detail.code, "CSRF_REJECTED");
  assert.equal(calls.length, 0);
});

test("forged Host and forwarding headers cannot bypass the CSRF guard", async (t) => {
  withPublicOrigin(t, "https://preview.invoiai.online");
  const calls = mockBackend(t, Response.json({}));
  const response = await postWithOrigin({
    url: "http://127.0.0.1:3155/api/bff/auth/login",
    origin: "https://attacker.example",
    headers: {
      Host: "preview.invoiai.online",
      "X-Forwarded-Host": "preview.invoiai.online",
      "X-Forwarded-Proto": "https",
      "X-Forwarded-Port": "443",
      Referer: "https://preview.invoiai.online/login",
    },
  });
  assert.equal(response.status, 403);
  assert.equal((await response.json()).detail.code, "CSRF_REJECTED");
  assert.equal(calls.length, 0);
});

test("localhost keeps its same-origin behaviour with no configuration at all", async (t) => {
  withPublicOrigin(t, undefined);
  sessionCookie(t);
  const calls = mockBackend(t, Response.json({ access_token: "a", refresh_token: "b", user_id: "u" }));
  const response = await postWithOrigin({ origin: "http://localhost" });
  assert.equal(response.status, 200);
  assert.equal(calls.length, 1);
});

test("login validation relays correlation headers", async (t) => {
  mockBackend(t, upstreamError(422, "VALIDATION_ERROR"));
  const response = await handle("auth/login", { method: "POST" });
  await assertCorrelatedError(response, 422, "VALIDATION_ERROR", false);
});

test("authenticated workflow overrides upstream cache directives", async (t) => {
  const cookie = sessionCookie(t);
  mockBackend(t, Response.json({ status: "complete" }, { headers: { "Cache-Control": "public, max-age=60" } }));
  const response = await handle(WORKFLOW, { cookie });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
});

test("an exact decision attempt is relayed unchanged, and the route's outcome header reaches the browser", async (t) => {
  const cookie = sessionCookie(t);
  const attemptId = "9d2c4c1e-6a0b-4b6f-8e3c-1f0d2a7b5c44";
  const calls = mockBackend(
    t,
    Response.json(
      { id: "step-1", decision: "approved" },
      { status: 200, headers: { "X-Approval-Attempt-Outcome": "replayed" } },
    ),
  );
  const response = await POST(
    new Request("http://localhost/api/bff/approvals/step-1/decide", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Request-ID": REQUEST_ID, Cookie: `${COOKIE}=${cookie}` },
      body: JSON.stringify({ decision: "approved", comment: "looks right", attempt_id: attemptId }),
    }),
    { params: Promise.resolve({ path: ["approvals", "step-1", "decide"] }) },
  );
  assert.equal(response.status, 200);
  // The exact attempt id the browser generated reaches the backend unchanged:
  // a replay is only a replay while every field of it is identical.
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, "/api/v2/approvals/step-1/decide");
  const forwarded = typeof calls[0].body === "string"
    ? JSON.parse(calls[0].body)
    : JSON.parse(new TextDecoder().decode(calls[0].body));
  assert.deepEqual(forwarded, {
    decision: "approved",
    comment: "looks right",
    attempt_id: attemptId,
  });
  // And the route's own statement about that attempt is not swallowed by the
  // proxy: without it the browser would have no answer but the record.
  assert.equal(response.headers.get("X-Approval-Attempt-Outcome"), "replayed");
});

test("automatic refresh clears the session if the rotated bearer still gets 401", async (t) => {
  const cookie = sessionCookie(t);
  mockBackend(t, upstreamError(401, "AUTHENTICATION_FAILED"), Response.json({
    access_token: NEW_SESSION.accessToken,
    refresh_token: NEW_SESSION.refreshToken,
  }), upstreamError(401, "AUTHENTICATION_FAILED"));
  const response = await handle(WORKFLOW, { cookie });
  assert.equal(response.status, 401);
  assert.equal(getSessionCookie(response), "");
});

test("logout retains the session until upstream confirms revocation", async (t) => {
  const cookie = sessionCookie(t);
  const calls = mockBackend(t, upstreamError(503, "TRUSTED_WORKER_UNAVAILABLE", true), Response.json({}));
  const failed = await handle("auth/logout", { method: "POST", cookie });
  assert.equal(failed.status, 503);
  assert.equal((await failed.json()).detail.code, "SESSION_REVOCATION_FAILED");
  assert.equal(getSessionCookie(failed), undefined);
  const succeeded = await handle("auth/logout", { method: "POST", cookie });
  assert.equal(succeeded.status, 200);
  assert.equal(getSessionCookie(succeeded), "");
  assert.equal(calls.length, 2);
  assert.ok(calls.every(({ headers }) => headers.get("Authorization") === `Bearer ${OLD_SESSION.accessToken}`));
});
