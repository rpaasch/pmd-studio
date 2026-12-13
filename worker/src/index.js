// PMD Studio CI Worker: hands the App Store Connect API key to the TestFlight
// job, and to nothing else.
//
//   GET /ci/asc  → {keyId, issuerId, teamId, key}
//
// No secret lives in the public repository. The GitHub runner proves who it is
// with a short-lived GitHub Actions OIDC token, which this Worker checks
// against GitHub's keys and these claims: this repository, the main branch,
// started by hand (workflow_dispatch), and the expected audience. The same
// pattern as the ID3Maps Worker.

const GH_ISSUER = "https://token.actions.githubusercontent.com";
const JWKS_URL = `${GH_ISSUER}/.well-known/jwks`;

let jwksCache = null;
let jwksCacheAt = 0;

export default {
  async fetch(request, env) {
    const p = new URL(request.url).pathname;
    try {
      if (p === "/ci/asc") return ciAsc(request, env);
      return new Response("not found", { status: 404 });
    } catch (e) {
      return new Response("error: " + (e && e.message ? e.message : String(e)), { status: 500 });
    }
  },
};

async function ciAsc(request, env) {
  if (request.method !== "GET") return new Response("GET only", { status: 405 });
  const claims = await requireOIDC(request, env);
  if (claims instanceof Response) return claims;
  const missing = ["ASC_KEY_ID", "ASC_ISSUER_ID", "ASC_KEY", "APPLE_TEAM_ID"].filter((k) => !env[k]);
  if (missing.length) return new Response("not configured: " + missing.join(", "), { status: 503 });
  return new Response(JSON.stringify({
    keyId: env.ASC_KEY_ID, issuerId: env.ASC_ISSUER_ID, teamId: env.APPLE_TEAM_ID, key: env.ASC_KEY,
  }), { headers: { "content-type": "application/json", "cache-control": "no-store" } });
}

// ---------- OIDC verification ----------

async function requireOIDC(request, env) {
  const m = (request.headers.get("authorization") || "").match(/^Bearer\s+(.+)$/i);
  if (!m) return new Response("missing bearer token", { status: 401 });
  let claims;
  try {
    claims = await verifyGithubOIDC(m[1]);
  } catch (e) {
    return new Response("oidc verify failed: " + (e && e.message ? e.message : String(e)), { status: 403 });
  }
  if (claims.iss !== GH_ISSUER) return new Response("bad iss", { status: 403 });
  if (claims.aud !== env.OIDC_AUDIENCE) return new Response("bad aud", { status: 403 });
  if (claims.repository !== env.GH_REPO) return new Response("bad repo", { status: 403 });
  if (claims.ref !== env.GH_REF) return new Response("bad ref", { status: 403 });
  // Only runs started by hand: the green light.
  if (claims.event_name !== "workflow_dispatch") return new Response("bad event", { status: 403 });
  return claims;
}

async function getJwks() {
  const now = Date.now();
  if (jwksCache && now - jwksCacheAt < 3600_000) return jwksCache;
  const res = await fetch(JWKS_URL, { cf: { cacheTtl: 3600 } });
  if (!res.ok) throw new Error("jwks fetch " + res.status);
  jwksCache = await res.json();
  jwksCacheAt = now;
  return jwksCache;
}

function b64urlToBytes(s) {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function verifyGithubOIDC(token) {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("not a jwt");
  const header = JSON.parse(new TextDecoder().decode(b64urlToBytes(parts[0])));
  const payload = JSON.parse(new TextDecoder().decode(b64urlToBytes(parts[1])));
  if (header.alg !== "RS256") throw new Error("alg " + header.alg);
  const jwk = ((await getJwks()).keys || []).find((k) => k.kid === header.kid);
  if (!jwk) throw new Error("kid not found");
  const key = await crypto.subtle.importKey(
    "jwk", { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const data = new TextEncoder().encode(parts[0] + "." + parts[1]);
  if (!(await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64urlToBytes(parts[2]), data))) throw new Error("bad signature");
  const now = Math.floor(Date.now() / 1000);
  if (!payload.exp || now > payload.exp + 60) throw new Error("expired");
  if (payload.nbf && now < payload.nbf - 60) throw new Error("not yet valid");
  return payload;
}
