// Drive the SpendVault dev Chrome: the window the IDE launch config "SpendVault: dev server + Chrome"
// opens, with remote-debugging port 9222, so Claude tests in the same window you are watching.
//   npm run sv -- status            is the dev Chrome up, and which tab is the app
//   npm run sv -- snapshot [name]   save the app's localStorage (default name: pre-test)
//   npm run sv -- restore [name]    write it back and reload: undoes whatever a test changed
//   npm run sv -- list              list saved snapshots
// Test scripts `import { connectApp } from '<repo>/scripts/dev/sv.mjs'` to get the live app page,
// then call `browser.disconnect()` (never `close()`: that would close your window).
//
// Snapshots hold real financial data, so they live outside the repo, per machine:
// ~/.spendvault-dev/snapshots (override with SV_SNAPSHOTS).
import puppeteer from 'puppeteer-core';
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { homedir } from 'node:os';

const SNAPS = process.env.SV_SNAPSHOTS || join(homedir(), '.spendvault-dev', 'snapshots');
const APP = 'http://localhost:5173';

export async function connectApp() {
  let browser;
  try {
    browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9222', defaultViewport: null });
  } catch {
    throw new Error('The dev Chrome is not up on port 9222. Start "SpendVault: dev server + Chrome" from the IDE\'s Run and Debug panel.');
  }
  const page = (await browser.pages()).find(p => p.url().startsWith(APP));
  if (!page) { browser.disconnect(); throw new Error(`No tab on ${APP} in the dev Chrome. Open the app there first.`); }
  return { browser, page };
}

async function main() {
  const [cmd = 'status', name = 'pre-test'] = process.argv.slice(2);
  mkdirSync(SNAPS, { recursive: true });
  if (cmd === 'list') { console.log(readdirSync(SNAPS).join('\n') || '(none)'); return; }
  const { browser, page } = await connectApp();
  try {
    if (cmd === 'status') {
      const n = await page.evaluate(() => { try { const d = JSON.parse(localStorage.getItem('minimalist_finance_data_v1')); return { accounts: d.accounts.length, transactions: d.transactions.length }; } catch { return null; } });
      console.log('dev Chrome up; app tab:', page.url(), n ?? '(no app data yet: import a backup in Settings)');
    } else if (cmd === 'snapshot') {
      const all = await page.evaluate(() => Object.fromEntries(Object.keys(localStorage).map(k => [k, localStorage.getItem(k)])));
      writeFileSync(join(SNAPS, `${name}.json`), JSON.stringify(all));
      console.log(`saved ${Object.keys(all).length} keys -> ${join(SNAPS, `${name}.json`)}`);
    } else if (cmd === 'restore') {
      const all = JSON.parse(readFileSync(join(SNAPS, `${name}.json`), 'utf8'));
      // Clear-and-write then reload straight away: the app mirrors its in-memory state into
      // localStorage on every change, so it must restart from the restored copy before it writes again.
      await page.evaluate(all => { localStorage.clear(); for (const [k, v] of Object.entries(all)) localStorage.setItem(k, v); location.reload(); }, all);
      console.log(`restored ${Object.keys(all).length} keys from ${name}.json and reloaded`);
    } else {
      console.log('usage: npm run sv -- status|snapshot|restore|list [name]');
    }
  } finally {
    browser.disconnect();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch(e => { console.error(e.message); process.exit(1); });
