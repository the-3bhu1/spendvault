// Starts the Vite dev server on 5173 for the IDE launch config ("SpendVault: dev server + Chrome"),
// or reuses one that is already listening there, so a second click never ends up on 5174 with the
// Chrome window still pointed at 5173. Plain Node (no lsof) so the same task runs on macOS, Linux
// and Windows. The IDE task waits for a line containing "Local" before it opens Chrome.
import net from 'node:net';
import { spawn } from 'node:child_process';

const PORT = 5173;

const listening = () => new Promise(resolve => {
  const sock = net.connect({ port: PORT, host: '127.0.0.1' });
  sock.once('connect', () => { sock.destroy(); resolve(true); });
  sock.once('error', () => resolve(false));
});

if (await listening()) {
  console.log(`Local: http://localhost:${PORT}/ (already running, reusing it)`);
} else {
  const child = spawn('npm', ['run', 'dev', '--', '--strictPort'], { stdio: 'inherit', shell: process.platform === 'win32' });
  child.on('exit', code => process.exit(code ?? 0));
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
}
