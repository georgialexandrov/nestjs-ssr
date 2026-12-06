#!/usr/bin/env node
// The release gate, runnable locally. lefthook runs it before every push;
// CI runs the same cases in the browser matrix. Green unit tests are not
// enough on their own: v0.4.5 passed them while `nest new` + `init` produced
// an app that did not compile, so every case here drives a real app.
//
//   pnpm verify          all cases (about 4 minutes)
//   pnpm verify --list   print the cases without running them
//
// Stops at the first failure and prints which case broke.
import { spawnSync } from 'node:child_process';
import { connect } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PACKAGE = join(ROOT, 'packages/react');

const CASES = [
  {
    name: 'Library builds',
    cwd: ROOT,
    cmd: ['pnpm', 'build:package'],
  },
  {
    // What CI's lint job runs. knip is the one that fails on an import of a
    // package that is not declared: a fresh app can still pass when the
    // package happens to be hoisted from Express, while a Fastify or strict
    // (PnP, no-hoist) install crashes.
    name: 'Static checks: typecheck, lint, format, knip (undeclared deps), depcruise, security, size, API report',
    cwd: ROOT,
    cmd: [
      'sh',
      '-c',
      [
        'pnpm typecheck',
        'pnpm lint',
        'pnpm format:check',
        'pnpm knip',
        'pnpm --filter @nestjs-ssr/react depcruise',
        'pnpm security:check',
        'pnpm --filter @nestjs-ssr/react size',
        'pnpm --filter @nestjs-ssr/react api:check',
      ].join(' && '),
    ],
  },
  {
    name: 'Unit tests',
    cwd: PACKAGE,
    cmd: ['pnpm', 'test'],
  },
  {
    name: 'Example app, production build (SSR, hydration, route splitting)',
    cwd: PACKAGE,
    cmd: ['pnpm', 'test:example'],
    env: { EXAMPLE_MODE: 'prod' },
  },
  {
    name: 'Example app, dev mode (view edit hot-updates the page; service edit restarts Nest)',
    cwd: PACKAGE,
    cmd: ['pnpm', 'test:example'],
    env: { EXAMPLE_MODE: 'dev' },
  },
  {
    name: 'Fresh install: nest new (Nest 12, Observe on, as a person gets it) + init, prod and dev with hot reload',
    cwd: PACKAGE,
    cmd: ['pnpm', 'test:cli-init'],
    env: { NEST_MAJOR: '12', CLI_INIT_OBSERVE: 'on' },
  },
  {
    name: 'Fresh install: nest new (Nest 12, Observe off) + init, prod and dev with hot reload',
    cwd: PACKAGE,
    cmd: ['pnpm', 'test:cli-init'],
    env: { NEST_MAJOR: '12', CLI_INIT_OBSERVE: 'off' },
  },
  {
    name: 'Fresh install: nest new (Nest 11) + init, prod and dev with hot reload',
    cwd: PACKAGE,
    cmd: ['pnpm', 'test:cli-init'],
    env: { NEST_MAJOR: '11' },
  },
  {
    name: 'Fresh install: init run in a terminal under pnpm exec (answers its prompt, or says why it cannot ask)',
    cwd: PACKAGE,
    cmd: ['pnpm', 'test:cli-init'],
    env: { NEST_MAJOR: '12', CLI_INIT_INTERACTIVE: '1' },
  },
  {
    // Upstream drift: the newest @nestjs/cli from npm, which is what a user
    // runs today. The pinned cases above cannot see a template change.
    name: 'Fresh install: latest Nest CLI from npm (Nest 12) + init, prod and dev with hot reload',
    cwd: PACKAGE,
    cmd: ['pnpm', 'test:cli-init'],
    env: { NEST_MAJOR: '12', CLI_INIT_NEST_CLI: 'latest' },
  },
  {
    name: 'Integration, Nest 12: string and stream SSR apps, dev and prod (hydration, layouts, HMR)',
    cwd: PACKAGE,
    cmd: ['pnpm', 'test:integration'],
    env: { NEST_MAJOR: '12' },
  },
  {
    name: 'Integration, Nest 11: string and stream SSR apps, dev and prod (hydration, layouts, HMR)',
    cwd: PACKAGE,
    cmd: ['pnpm', 'test:integration'],
    env: { NEST_MAJOR: '11' },
  },
  {
    name: 'E2E, Nest 12: Express and Fastify, dev and prod (hydration, navigation, SEO, console errors)',
    cwd: PACKAGE,
    cmd: [
      'sh',
      '-c',
      'pnpm test:e2e:setup && pnpm test:e2e:dev && pnpm test:e2e:prod',
    ],
    env: { NEST_MAJOR: '12' },
  },
  {
    name: 'E2E, Nest 11: Express and Fastify, dev and prod (hydration, navigation, SEO, console errors)',
    cwd: PACKAGE,
    cmd: [
      'sh',
      '-c',
      'pnpm test:e2e:setup && pnpm test:e2e:dev && pnpm test:e2e:prod',
    ],
    env: { NEST_MAJOR: '11' },
  },
];

// Ports the browser cases bind. A server left over from an earlier run makes
// them fail with errors that look like real regressions, so refuse up front.
const INTEGRATION_PORTS = [3001, 3002, 3011, 3012, 5173, 5174];
const E2E_PORTS = [3021, 3022, 3031, 3032, 5181, 5182];
const PORTS = [
  ...INTEGRATION_PORTS,
  ...E2E_PORTS,
  Number(process.env.EXAMPLE_PORT ?? 3107),
  Number(process.env.EXAMPLE_VITE_PORT ?? 5198),
  Number(process.env.CLI_INIT_SMOKE_PORT ?? 3337),
  Number(process.env.CLI_INIT_SMOKE_VITE_PORT ?? 5199),
];

function inUse(port, host) {
  return new Promise((resolve) => {
    const socket = connect({ port, host });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
  });
}

async function busyPorts() {
  const busy = [];
  for (const port of PORTS) {
    if ((await inUse(port, '127.0.0.1')) || (await inUse(port, '::1'))) {
      busy.push(port);
    }
  }
  return busy;
}

function seconds(ms) {
  return `${(ms / 1000).toFixed(0)}s`;
}

async function main() {
  if (process.argv.includes('--list')) {
    CASES.forEach((c, i) => console.log(`${i + 1}. ${c.name}`));
    return;
  }

  const busy = await busyPorts();
  if (busy.length > 0) {
    console.error(
      `verify: port(s) ${busy.join(', ')} already in use, probably a server ` +
        `left over from an earlier run. Stop it (lsof -iTCP:${busy[0]} ` +
        `-sTCP:LISTEN) and try again.`,
    );
    process.exit(1);
  }

  const results = [];
  for (const [i, c] of CASES.entries()) {
    console.log(`\n━━ [${i + 1}/${CASES.length}] ${c.name}`);
    const started = Date.now();
    const { status } = spawnSync(c.cmd[0], c.cmd.slice(1), {
      cwd: c.cwd,
      stdio: 'inherit',
      env: { ...process.env, ...c.env },
    });
    const took = Date.now() - started;
    results.push({ name: c.name, ok: status === 0, took });
    if (status !== 0) break;
  }

  console.log('\n━━ verify summary');
  for (const r of results) {
    console.log(`${r.ok ? '✔' : '✘'} ${r.name} (${seconds(r.took)})`);
  }
  for (const c of CASES.slice(results.length)) {
    console.log(`– ${c.name} (not run)`);
  }

  const failed = results.find((r) => !r.ok);
  if (failed) {
    console.error(`\nverify failed: ${failed.name}`);
    process.exit(1);
  }
  console.log('\nverify passed: every case works.');
}

await main();
