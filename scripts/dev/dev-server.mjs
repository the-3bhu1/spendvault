// Starts the Vite dev server on 5173 for the IDE launch config ("SpendVault: dev server + Chrome"),
// or reuses one that is already listening there, so a second click never ends up on 5174 with the
// Chrome window still pointed at 5173. Plain Node (no lsof) so the same task runs on macOS, Linux
// and Windows. The IDE task waits for a line containing "Local" before it opens Chrome.
import net from 'node:net';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PORT = 5173;

const listening = () => new Promise(resolve => {
  const sock = net.connect({ port: PORT, host: '127.0.0.1' });
  sock.once('connect', () => { sock.destroy(); resolve(true); });
  sock.once('error', () => resolve(false));
});

// Vite 8 (rolldown) needs Node 22+, but a login shell often defaults to an older Node (the IDE task
// runs `zsh -l`). If the running Node is too old, put the newest nvm-installed Node 22+ first on the
// child's PATH instead of failing with a styleText error.
const env = { ...process.env };
if (Number(process.versions.node.split('.')[0]) < 22) {
  const root = path.join(os.homedir(), '.nvm', 'versions', 'node');
  const best = fs.existsSync(root)
    ? fs.readdirSync(root)
        .map(v => ({ v, major: Number(v.replace(/^v/, '').split('.')[0]) }))
        .filter(x => x.major >= 22)
        .sort((a, b) => b.major - a.major || b.v.localeCompare(a.v, undefined, { numeric: true }))[0]
    : undefined;
  if (best) {
    env.PATH = `${path.join(root, best.v, 'bin')}${path.delimiter}${env.PATH ?? ''}`;
    console.log(`Node ${process.versions.node} is too old for Vite; using ${best.v} from nvm.`);
  } else {
    console.warn(`Node ${process.versions.node} is too old for Vite (needs 22+) and no nvm Node 22+ was found.`);
  }
}

if (await listening()) {
  console.log(`Local: http://localhost:${PORT}/ (already running, reusing it)`);
} else {
  const child = spawn('npm', ['run', 'dev', '--', '--strictPort'], { stdio: 'inherit', env, shell: process.platform === 'win32' });
  child.on('exit', code => process.exit(code ?? 0));
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
}
