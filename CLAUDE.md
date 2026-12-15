# SpendVault: notes for Claude

## Testing UI changes: use the developer's window, never your own

The developer starts the app with one click: the IDE's Run and Debug config
**"SpendVault: dev server + Chrome"** (`.vscode/launch.json`). Its pre-launch task
(`.vscode/tasks.json` → `scripts/dev/dev-server.mjs`) starts `npm run dev` on 5173, or reuses a
server already there, and then opens Chrome on http://localhost:5173 with remote-debugging port
**9222**. They watch that window, and Vite hot-reloads your edits into it live. Stopping the debug session
stops the dev server too (the config's `postDebugTask`), so 5173 and 9222 go down together.

- Drive that window, and only that window: `npm run sv -- status` checks that it's up, and scripts
  `import { connectApp } from './scripts/dev/sv.mjs'` (absolute path from elsewhere) to get its app
  tab. Finish with `browser.disconnect()`, never `close()`.
- If 127.0.0.1:9222 is not up, stop and ask the developer to start the launch config. Never open a
  Chrome window yourself (headless, a seeded profile or any other kind): a second window beside
  theirs is exactly what they don't want.
- The data in that window is a test copy: write freely, but name test rows clearly (e.g. a
  description ending in "test") so they're easy to spot. `npm run sv -- snapshot|restore` exists if
  a test needs undoing; snapshots stay in `~/.spendvault-dev/snapshots`, outside the repo.
- Click with `el.click()` inside `page.evaluate`, not `elementHandle.click()` or `page.mouse`: the
  window runs in DevTools device mode and puppeteer's coordinates land on the wrong element.
  Focus inputs via JS, then type with `page.keyboard.type`. Wrap `screenshot` and `keyboard.type`
  in a `Promise.race` timeout, because they can hang.
- Never call `history.back()`: screens are in-page state, so it leaves the app for `about:blank`.
  If that happens, `page.goto('http://localhost:5173/')` on the same tab. Use the app's own back
  buttons and the bottom `.nav-link`s (dashboard, accounts, transactions, settings).
- The developer tests in DevTools device mode at a phone size (e.g. 427 × 952). Check every UI
  change at that emulated size and never change it; `page.setViewport(...)` also reloads the page.
  Screenshot the full viewport (`page.screenshot()` without `clip`) after scrolling `.app-root` to
  the spot: a `clip` rectangle comes out mis-scaled under device-mode scaling.
- The page itself doesn't scroll: `div.app-root` is the scroller.
- Never `pkill -f vite`: that kills the developer's server.

## Commands

- Typecheck with `npx tsc -b` (`tsc --noEmit` checks nothing: the root tsconfig has `files: []`).
- Tests: `npm test`. Vitest and `release:apk` need Node 22+.
