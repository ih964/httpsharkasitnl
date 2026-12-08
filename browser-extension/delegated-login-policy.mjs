// Pure authorization policy for a future, explicitly consented login delegation.
// This module cannot read vault data, issue credentials, approve grants, or submit forms.
// Its callers MUST load grants and authenticated context from trusted stores, not request JSON.
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EXT = /^[a-p]{32}$/;
const NONCE = /^[A-Za-z0-9_-]{32,128}$/;
const MAX_REQUEST_MS = 120_000;
const MAX_GRANT_MS = 90 * 24 * 60 * 60 * 1000;

const isId = v => typeof v === "string" && ID.test(v);
const isText = v => typeof v === "string" && v.length > 0 && v.length <= 256;
const isTime = v => Number.isSafeInteger(v) && v > 0;
const reject = code => ({ allowed: false, code });
const exactOrigin = v => {
  if (typeof v !== "string") return null;
  try {
    const u = new URL(v);
    if (u.protocol !== "https:" || u.username || u.password ||
        u.origin !== v || !u.hostname.includes(".") || u.hostname.includes("*")) return null;
    return u.origin;
  } catch { return null; }
};

// Central policy; no wildcard accounts or devices. No caller-supplied "approved"
// flag is accepted as evidence. ownerGrant is a server-side, step-up-approved
// persisted record, authenticated is server-verified identity/session context,
// account is freshly loaded vault metadata and request is a claimed pending
// request issued by the trusted extension. The integration must consume the
// nonce atomically and recheck revocation before credential release.
export function evaluateDelegatedLogin({ ownerGrant, authenticated, account, request, now = Date.now() } = {}) {
  const g = ownerGrant, a = authenticated, v = account, r = request;
  if (!isTime(now) || !g || !a || !v || !r) return reject("missing-context");
  if (![g.id,g.ownerId,g.accountId,g.deviceId,g.profileId,a.ownerId,a.deviceId,a.profileId,v.id,r.grantId,r.accountId,r.deviceId,r.profileId].every(isId)) return reject("invalid-identity");
  if (![g.agentId,a.agentId,r.agentId].every(x => typeof x === "string" && EXT.test(x))) return reject("invalid-agent");
  if (![g.accountRevision,v.revision,r.accountRevision,a.sessionId,r.sessionId,r.documentId].every(isText)) return reject("invalid-binding");
  if (!isTime(g.approvedAt) || !isTime(g.expiresAt) ||
      g.expiresAt <= g.approvedAt || g.expiresAt-g.approvedAt > MAX_GRANT_MS ||
      now < g.approvedAt || now >= g.expiresAt || g.revokedAt != null) return reject("inactive-grant");
  // These state values must originate from server-side authentication and the
  // trusted broker. They cannot be taken from an agent or website.
  if (a.active !== true || a.vaultAccess !== true || g.scope !== "fill-only" ||
      g.approvalMethod !== "owner-step-up" || r.state !== "claimed" ||
      r.operation !== "fill" || r.userTaskAuthorized !== true ||
      r.topFrame !== true || r.privateWindow !== false || r.formValidated !== true)
    return reject("not-authorized");
  if (!isTime(r.issuedAt) || !isTime(r.expiresAt) || r.expiresAt <= r.issuedAt ||
      r.expiresAt-r.issuedAt > MAX_REQUEST_MS || now < r.issuedAt ||
      now >= r.expiresAt || r.issuedAt < g.approvedAt ||
      typeof r.nonce !== "string" || !NONCE.test(r.nonce)) return reject("stale-request");
  if (g.id !== r.grantId || g.ownerId !== a.ownerId ||
      g.accountId !== v.id || g.accountId !== r.accountId ||
      g.deviceId !== a.deviceId || g.deviceId !== r.deviceId ||
      g.profileId !== a.profileId || g.profileId !== r.profileId ||
      g.agentId !== a.agentId || g.agentId !== r.agentId ||
      g.accountRevision !== v.revision || g.accountRevision !== r.accountRevision ||
      a.sessionId !== r.sessionId) return reject("binding-mismatch");
  const origin = exactOrigin(g.origin);
  if (!origin || origin !== exactOrigin(v.origin) || origin !== exactOrigin(r.origin))
    return reject("origin-mismatch");
  // Authorization is scoped to the existing, validated document, not a tab
  // chosen by an agent. The worker must revalidate immediately before fill.
  return { allowed: true, code: "scoped-fill-only", grantId: g.id, nonce: r.nonce,
    accountId: g.accountId, origin, documentId: r.documentId };
}
