/**
 * `npm run build` / `npm start` at the repository root.
 *
 * On Render (it sets RENDER=true) they build and start the API in server/, so a Render service
 * that uses the repository root and the default commands works. Everywhere else they build and
 * serve the Angular app as before (`ng build`, `ng serve`).
 */
import { spawnSync } from 'node:child_process';

const task = process.argv[2];
const onRender = process.env.RENDER === 'true';
const run = (cmd, cwd = '.') => {
  console.log(`> ${cmd}${cwd !== '.' ? `  (in ${cwd})` : ''}`);
  const r = spawnSync(cmd, { cwd, stdio: 'inherit', shell: true });
  if (r.status !== 0) process.exit(r.status ?? 1);
};

if (task === 'build') {
  if (onRender) { run('npm ci', 'server'); run('npm run build', 'server'); }
  else run('ng build');
} else if (task === 'start') {
  if (onRender) run('npm start', 'server');
  else run('ng serve');
} else {
  console.error('Usage: node scripts/run.mjs build|start');
  process.exit(1);
}
