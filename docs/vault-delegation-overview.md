# Vault delegation overview and website review

Separate the total vault count, structurally eligible web accounts, selectable accounts and remaining local grant capacity. Show per-account exclusion reasons, including missing or invalid URLs, protected Admin origins and invalid account metadata. Distinguish locally confirmed/centrally active accounts from excluded metadata. Use the existing grant validator rather than a weaker UI-only filter.

The excluded-account review dialog changes only website_url, after the administrator enters and confirms the correct HTTPS login address. No inferred account bindings, userinfo, query tokens or fragments. The update is conditional on the original account ID, revision and old website value and reads back the result. It never grants access, retrieves a password, or modifies the authorization protocol. Actual login ownership must be checked by the owner; URL syntax validation alone cannot prove it.

Production metadata audit: 99 vault rows, 42 missing URLs, two nonempty addresses with a hostname without a dot, 55 structurally eligible rows according to the observed selection. No exact matching account metadata with a stored address and no explicit HTTPS origin in missing rows' titles/categories. No real account data was changed. 53 synthetic regression tests passed, including a 99-row fixture and the separate 162-slot capacity.
