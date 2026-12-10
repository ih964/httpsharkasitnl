# Harkas Admin navigation — 10 December 2026

## Change

The previous sidebar showed all 19 destinations in one list. The new sidebar retains the same URLs and access rules and places them in five collapsible work groups:

| Group | Existing destinations |
| --- | --- |
| Administratie | Facturen, Factuur Maker, BTW overzicht, Uren |
| Klanten & support | Klanten, Offertes, Supporttickets |
| Documenten | Documenten, Word-editor, PDF-editor |
| Websites & IT | Mail & Hosting, Domeinen, Wachtwoorden, Demo’s |
| Onderweg | Tankprijzen, Parkeren |

Dashboard remains at the top; Gebruikers and Instellingen remain in the footer. Search, favorites and recent pages are derived from the permitted destination list. Route and server authorization remain independent of menu preferences.

Users can pin up to six favorites, search using familiar names such as `kluis` and `mailbox`, reorder groups by drag-and-drop or buttons, collapse the desktop sidebar, and restore the default layout. Favorites, recent destination IDs, open groups, order and compact mode are saved per authenticated user in this browser. No business content or credentials are stored in navigation preferences. External storage updates do not write back to other tabs.

The mobile drawer keeps full labels independently of desktop compact mode, closes after a navigation choice and restores focus to the visible menu trigger. Search can be opened with Ctrl/Cmd+K outside editable fields. Enter opens a unique result; Escape clears a nonempty search before closing the drawer.

## Validation

- `node tests/admin-navigation.test.mjs`: 8 passing tests covering all 19 original destinations, permissions, search aliases, active-route boundaries, preference repair, order changes and per-user keys.
- `node tests/admin-navigation-browser.mjs`: 15 passing check groups using real components with synthetic users and stub destination content. Checks cover navigation, keyboard controls, favorites, order, compact mode, mobile drawer behavior, restricted accounts, corrupt or blocked storage and multiple tabs. The test refuses external application API traffic and does not use real accounts or customer data.
- Scoped ESLint: no errors in changed navigation components, helpers, hook or tests. The shared sidebar primitive retains its existing Fast Refresh export warning.
- Production Vite build: successful. Existing CSS import-order, Browserslist age and large-bundle warnings remain.
- The general TypeScript check reports **9 identical diagnostics on the base commit and this change**, in unchanged Supabase client, BTW and parking code. This change introduces no additional TypeScript diagnostic. The base comparison used commit `bdbdef4ab7e2f8bea2871f20f2d418b5b92ca18f`.

The browser runner starts its own loopback Vite server and requires Playwright with an installed Chromium executable. It supports `HARKAS_CHROMIUM_PATH` or a separately installed `@sparticuz/chromium` runtime through `HARKAS_CHROMIUM_PACKAGE_ROOT`. These are test environment choices, not application dependencies. Screenshots are written to ignored `test-results/admin-navigation/`.

## Scope

This delivery reorganizes existing admin destinations. It does not add speculative sections without real routes. The existing dark theme is retained. Live unread-count badges and a new light-theme toggle are separate enhancements and are not represented as delivered features.
