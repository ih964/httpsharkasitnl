# New-account enrollment (Password Manager 1.5.2)

The Harkas Admin new password dialog offers a user-controlled request preference. The owner may choose to request Work Agent access by default for newly saved accounts in this browser. The preference is not a grant. Saving without the option does not request or grant any access.

The automatic flow uses the newly created and read-back-confirmed account ID, exact HTTPS origin, owner and revision. It requests a single-account group proposal, which refuses to replace an existing same-origin grant. It synchronizes the fresh origin list, uses the existing paired extension, and waits only for the matching, explicit trusted extension confirmation. The active Admin tab then performs the existing signed central registration and reads it back before marking the local grant registered. Cancellation, changed owner, missing approval, stale or revoked grant, proof mismatch, and fresh-auth/MFA denial stop the flow. No account is automatically approved, no future wildcard access is introduced, and no server or database permission is widened. The older extension's existing group route remains compatible; 1.5.2 adds a presentation hint about automatic central registration.

This release applies to accounts created in the Harkas Admin password dialog. The independent Password Manager account-save bridge and the normal bulk enrollment remain unchanged. Fresh owner authentication may still be necessary. The current page must remain open until registration is confirmed.

41 synthetic regression tests passed on DESKTOP-QT8OP5P. No real accounts were accessed or granted by the tests.
