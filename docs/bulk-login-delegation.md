# Bulk account delegation (Password Manager 1.5.1)

The Admin owner explicitly selects existing accounts. Select-all includes only unique eligible origins; multiple accounts on the same origin require a deliberate choice. The trusted extension page displays the exact account list and asks for a single confirmation. A group never implicitly includes a future account, replaces an existing active local origin, crosses owner/profile boundaries, or bypasses origin permissions. Local group creation is atomic and bounded by the existing 200-grant cap per profile.

The Admin UI can centrally activate the confirmed group using the existing individual signed registration endpoint, with at most three concurrent registrations and stop-on-first-failure reporting. Server-side fresh authentication/MFA, per-account revision and origin, nonce and revocation enforcement remain unchanged. No wildcard or automatic real account grants are created. Browser profiles continue to require their own owner consent. No database or Edge Function deployment is necessary.

Synthetic unit/integration regression: 32 tests passed, including group consent, atomic permission checking, replay denial, account disambiguation, no overwrite and selective revocation. No actual accounts or passwords were used for the tests. The older extension retains its individual enrollment UI until reloaded.
