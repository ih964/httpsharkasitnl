# Delegated login authorization — review candidate

Goal: Harkas Work Agent may request login to an explicitly authorized account without a repeated account-choice dialog, after the owner has granted a durable, revocable delegation. No wildcard access to the vault, password export, or bypass of browser consent, MFA or external security checks.

## This commit
- Pure fail-closed authorization policy and synthetic tests. It has no connection to real passwords and cannot grant or use access by itself.
- No changes to the current Admin bridge, decrypt-password endpoint, database, installed extension, or live authorization behavior.

## Required integration before activation
1. Add an owner-only, step-up-authenticated grant-management UI and a server-side grant store with authorization and audit. Bind each grant to the selected account ID, exact HTTPS origin (including port), account revision, owner, paired extension, device and browser profile. Grants expire within 90 days and may be revoked immediately. A bulk selection UI can make explicit initial approval efficient; no implicit grant for future accounts.
2. The normal paired Work Agent submits a login request for a user-authorized task on an explicitly shared tab. The trusted Password Manager broker validates the form, document, session and destination and creates a short-lived request. Neither the agent nor a web page can create a grant or assert trusted authentication/approval state.
3. The server loads live grants and authenticated context from trusted records; never trust a permission boolean supplied by a caller. Atomically claim and consume a fresh nonce and recheck revocation, account revision and session on release. Existing manually approved fills remain the fallback. No automatic submit of MFA/security challenges.
4. Only the trusted Password Manager may receive and fill credentials in the validated document. Never provide plaintext, access tokens, or vault dumps to the Work Agent, tool results, URLs or logs. Record non-secret use/revoke audit events. Invalidate grants on identity, device, account or relevant permission changes.
5. Protect the grant UI, approval bridge, broker and credential routes from automation. Verify with a synthetic vault, replay/concurrent-revocation tests, authorization/RLS review and real isolated Chrome/Edge/Opera profiles. Test both laptops separately; no production grant or deployment until this passes and the owner explicitly approves the accounts.

Run the pure policy test: `node --test tests/delegated-login-policy.test.mjs`.

The policy takes already-verified context. It is not a complete security boundary or implementation of the above integration. Nonce consumption, proof of user consent, server verification, secure delivery and browser enforcement remain required.
