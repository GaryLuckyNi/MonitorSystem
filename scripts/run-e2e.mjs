import { rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';

const cwd = process.cwd();
const shouldRunAi = process.argv.includes('--ai');
const monitorPort = '3101';
const previewPort = '4175';
const storageRoot = path.join(cwd, 'server', '.e2e-storage');
const sharedEnv = {
  ...process.env,
  HOST: '127.0.0.1',
  PORT: monitorPort,
  MONITOR_SERVER: `http://127.0.0.1:${monitorPort}`,
  MONITOR_STORAGE_ROOT: storageRoot,
  PLAYWRIGHT_BASE_URL: `http://127.0.0.1:${previewPort}`,
};

function runCommand(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      stdio: options.stdio || 'inherit',
      shell: options.shell || false,
      env: sharedEnv,
    });

    child.on('exit', (code) => {
      if (code === 0) {
        resolve(child);
        return;
      }

      reject(new Error(`${command} ${args.join(' ')} exited with code ${code}`));
    });
  });
}

function startBackground(command, args) {
  const child = spawn(command, args, {
    cwd,
    stdio: 'inherit',
    shell: false,
    env: sharedEnv,
  });

  return child;
}

async function waitFor(url, timeoutMs = 30_000) {
  const startedAt = Date.now();

  while (Date.now() - startedAt < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.ok) {
        return;
      }
    } catch {}

    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  throw new Error(`Timeout waiting for ${url}`);
}

function cleanup(child) {
  if (child && !child.killed) {
    child.kill('SIGTERM');
  }
}

async function main() {
  rmSync(path.join(storageRoot, 'monitor.db'), { force: true });
  rmSync(path.join(storageRoot, 'sourcemaps'), { recursive: true, force: true });
  rmSync(path.join(cwd, 'playwright-report'), { recursive: true, force: true });

  const server = startBackground('node', ['server/index.js']);
  const preview = { current: null };

  try {
    await waitFor(`http://127.0.0.1:${monitorPort}/api/health`);
    await runCommand('npm', ['run', 'build']);

    preview.current = startBackground('npm', ['run', 'preview', '--', '--host', '127.0.0.1', '--port', previewPort]);
    await waitFor(`http://127.0.0.1:${previewPort}`);

    await runCommand('npx', ['playwright', 'test']);

    if (shouldRunAi) {
      await runCommand('node', ['scripts/ai-e2e-report.mjs']);
    }
  } finally {
    cleanup(preview.current);
    cleanup(server);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
