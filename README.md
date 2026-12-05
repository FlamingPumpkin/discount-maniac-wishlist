# Discount Maniac Wishlist

A Terminus app for managing to-do, shopping, and wishlist items, paired with a background agent for price monitoring.

## Project layout

- `app/` — app UI, item data, and collection configuration.
- `agent/` — agent instructions, schedule, and price watches.

## App development

Requires Node.js 24+ and the Terminus CLI. The app uses the SDK served by
Terminus for the version pinned in `app/terminus.json`, not the npm placeholder.

```sh
npm install -g @terminus-ai/terminus
cd app
terminus sdk
npm ci
npm run typecheck
terminus push --dry-run
```

Sign in with `terminus login` and link to an existing app with
`terminus link <name>`, or register a new app with
`terminus create <name> . --kind app`. Use `terminus dev --empty` to try
the app with isolated test data. `terminus push` updates the private draft;
it does not publish to the Store.

The wishlist starts empty. Items belong to the signed-in person and use the
Terminus record store. Backups are JSON; import adds missing IDs without
overwriting existing entries. Deal flags are manual; the experimental price
watch agent is separate and is not required by the app.

The GitHub workflow for checking SDK availability on npm is manual only.
