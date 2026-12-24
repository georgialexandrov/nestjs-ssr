import { execFileSync, spawn, type ChildProcess } from 'child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'fs';
import { connect } from 'net';
import { tmpdir } from 'os';
import { delimiter, dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { chromium, type Browser, type Page } from '@playwright/test';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const PACKAGE_ROOT = join(__dirname, '../..');
const REPO_ROOT = join(PACKAGE_ROOT, '../..');
// CLI_INIT_NEST_CLI=latest scaffolds with the newest published Nest CLI and
// its own schematics, as `npx @nestjs/cli new` does for a user, instead of
// the versions pinned in this repo. Pinned is reproducible; latest is what
// users get, and only it notices an upstream template change.
/**
 * A scenario setting, one of `allowed` (the first is the default). Anything
 * else stops the run: a typo or a mangled value once made every scenario
 * quietly test the default setup and pass.
 */
function setting<T extends string>(name: string, allowed: readonly T[]): T {
  const value = process.env[name]?.trim();
  if (value === undefined || value === '') return allowed[0];
  if (!(allowed as readonly string[]).includes(value)) {
    throw new Error(
      `${name} must be one of ${allowed.join(', ')}; got "${value}"`,
    );
  }
  return value as T;
}

const LATEST_CLI =
  setting('CLI_INIT_NEST_CLI', ['pinned', 'latest'] as const) === 'latest';
// CLI_INIT_PACKAGE=<version or dist-tag> installs @nestjs-ssr/react from the
// npm registry instead of packing this checkout: the artifact users receive.
// A dist-tag is resolved to its exact version first: pnpm 11+ resolves `latest`
// to the newest release older than a day, so the nightly canary would test the
// previous release the night after a new one, and report it as the new one.
const PUBLISHED_PACKAGE = resolvePublished(
  process.env.CLI_INIT_PACKAGE?.trim(),
);
// The pinned CLI scaffolds here, inside the repo: `nest new` resolves its
// schematics collection from the working directory upward, and only here does
// it find the pinned one. The latest CLI scaffolds in WORK_DIR directly.
const SCAFFOLD_DIR = join(__dirname, 'fixtures');
// Everything else happens outside the repo, as on a user's machine: npm, yarn
// and bun would find the monorepo's workspace above the app, and init picks
// the package manager from the nearest lockfile. A fresh private directory
// per run (mkdtemp: unique name, mode 0700), not a fixed path in the shared
// temp dir that another user could pre-create.
const WORK_DIR = mkdtempSync(join(tmpdir(), 'nestjs-ssr-cli-init-'));
const APP_NAME = 'cli-init-smoke-app';
const APP_DIR = join(WORK_DIR, APP_NAME);
const ROOT_LOCKFILE = join(REPO_ROOT, 'pnpm-lock.yaml');

// The fresh app must see only what it installed, as on a user's machine.
// pnpm's bin shims (tsx runs this file through one) put this repo's hoisted
// node_modules on NODE_PATH, which CommonJS `require` honours — a Nest 11 app
// could then load a dependency we forgot to declare from the repo and pass —
// and its node_modules/.bin dirs on PATH, where npx and `nest` would find the
// repo's pinned CLI. Strip both for every process this script starts.
delete process.env.NODE_PATH;
// init's own install must cope with pnpm's strict build approval as a user's
// shell has it; only the steps that stand in for the user relax it.
delete process.env.PNPM_CONFIG_STRICT_DEP_BUILDS;
process.env.PATH = (process.env.PATH ?? '')
  .split(delimiter)
  .filter((entry) => !entry.startsWith(REPO_ROOT))
  .join(delimiter);
const NEST_PORT = Number(process.env.CLI_INIT_SMOKE_PORT ?? 3337);
const VITE_PORT = Number(process.env.CLI_INIT_SMOKE_VITE_PORT ?? 5199);
const KEEP_FIXTURE = process.env.KEEP_CLI_INIT_SMOKE === '1';
// The app `nest new` scaffolds: Nest 12 makes an ES module project, Nest 11 a
// CommonJS one. The builder is the one in nest-cli.json.
const NEST_MAJOR = setting('NEST_MAJOR', ['12', '11'] as const);
// The fixture sits inside this package, and `nest new` resolves its
// schematics collection from the working directory upward, so a bare
// `nest new` would scaffold from this package's (Nest 12) collection whatever
// the CLI version. The Nest 11 CLI and collection are installed under
// aliases, as the integration fixtures use them.
const NEST_CLI = join(
  PACKAGE_ROOT,
  NEST_MAJOR === '11'
    ? 'node_modules/@nestjs/cli-11/bin/nest.js'
    : 'node_modules/@nestjs/cli/bin/nest.js',
);
const NEST_SCHEMATICS =
  NEST_MAJOR === '11' ? '@nestjs/schematics-11' : '@nestjs/schematics';
// `nest new` asks a person whether to add @nestjs/observe and defaults to
// yes; since @nestjs/cli 12.0.15 it is also on when nobody is asked. Its
// template ends the root imports array with a trailing comma, which init once
// turned into a hole. Default to what a person gets by pressing Enter; `off`
// covers the other answer. The Nest 11 CLI has no such prompt.
const OBSERVE = setting('CLI_INIT_OBSERVE', ['on', 'off'] as const);
const BUILDER = setting('CLI_INIT_BUILDER', ['tsc', 'swc', 'webpack'] as const);
// The package manager `nest new` is told to use and every later command runs
// with. yarn (classic) and bun are installed into WORK_DIR, as `npm i -g`
// would; pnpm and npm come with the environment.
const PM = setting('CLI_INIT_PM', ['pnpm', 'npm', 'yarn', 'bun'] as const);
const ADAPTER = setting('CLI_INIT_ADAPTER', ['express', 'fastify'] as const);
const MODE = setting('CLI_INIT_MODE', ['string', 'stream'] as const);
const EXAMPLES = setting('CLI_INIT_EXAMPLES', ['on', 'off'] as const) === 'on';
// exec: add the package, then run its `nestjs-ssr` bin with the package
// manager. npx: the command the docs give, `npx @nestjs-ssr/react`, with
// nothing installed first; init installs itself at its own version, so this
// needs that version on the registry (CLI_INIT_PACKAGE).
const INIT_COMMAND = setting('CLI_INIT_COMMAND', ['exec', 'npx'] as const);
if (INIT_COMMAND === 'npx' && !process.env.CLI_INIT_PACKAGE?.trim()) {
  throw new Error(
    'CLI_INIT_COMMAND=npx installs from the registry; set CLI_INIT_PACKAGE',
  );
}
/** Service edits in a row after the first restart; each must come back. */
const RESTART_LOOP = 5;
// What a user approves (`pnpm approve-builds`) after `nest new` on pnpm 11+.
// Nest 11's Jest also brings @parcel/watcher, which nobody approves: init's
// own install must not fail on it (it once did, before any of our code ran).
const NEST_ALLOW_BUILDS = `allowBuilds:
  '@nestjs/core': true
  '@swc/core': true
  unrs-resolver: true
`;
// Build scripts pnpm may leave blocked after init: Nest's template's only. A
// dependency of ours that needs one would show up here and fail the test.
const NEST_BLOCKED_BUILDS = new Set(['@parcel/watcher']);
// The steps a user does before init (`nest new`'s install, adding a builder),
// relaxed so a blocked script in Nest's template does not stop the test
// before it reaches init.
const USER_STEP_ENV = { PNPM_CONFIG_STRICT_DEP_BUILDS: 'false' };
// CLI_INIT_INTERACTIVE=1 runs init in a pseudo-terminal, as a person does,
// and answers its prompt with Stream. Where the terminal cannot deliver the
// answer (pnpm 12 runs `pnpm exec` children in their own process group on
// Linux), init must not ask, and must say how to choose instead of hanging.
const INTERACTIVE =
  setting('CLI_INIT_INTERACTIVE', ['0', '1'] as const) === '1';
const PTY_DRIVER = `
import os, pty, select, sys, time
pid, fd = pty.fork()
if pid == 0:
    os.execvp(sys.argv[1], sys.argv[1:])
out, sent, deadline = b'', False, time.time() + 240
while time.time() < deadline:
    if not select.select([fd], [], [], 0.5)[0]:
        continue
    try:
        chunk = os.read(fd, 4096)
    except OSError:
        break
    if not chunk:
        break
    out += chunk
    sys.stdout.buffer.write(chunk)
    sys.stdout.flush()
    if not sent and b'Choose' in out:
        os.write(fd, b'2\\r')
        sent = True
else:
    os.kill(pid, 9)
    sys.exit('init did not finish within 240 s: waiting for input that cannot arrive?')
sys.exit(os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1]))
`;

function run(
  command: string,
  args: string[],
  options: { cwd: string; env?: NodeJS.ProcessEnv },
): void {
  const display = [command, ...args].join(' ');
  console.log(`$ ${display}`);
  execFileSync(command, args, {
    cwd: options.cwd,
    // No stdin: run from a terminal, init would otherwise ask and wait. The
    // terminal case is CLI_INIT_INTERACTIVE, driven on purpose.
    stdio: ['ignore', 'inherit', 'inherit'],
    env: { ...process.env, ...options.env },
  });
}

function pmAdd(specs: string[], dev = false): [string, string[]] {
  if (PM === 'npm') {
    return ['npm', ['install', ...(dev ? ['--save-dev'] : []), ...specs]];
  }
  return [PM, ['add', ...(dev ? ['--dev'] : []), ...specs]];
}

/** Runs a bin from the app's node_modules, the way each manager does it. */
function pmExec(bin: string, args: string[]): [string, string[]] {
  switch (PM) {
    case 'pnpm':
      return ['pnpm', ['exec', bin, ...args]];
    case 'npm':
      return ['npm', ['exec', '--', bin, ...args]];
    case 'yarn':
      return ['yarn', [bin, ...args]];
    case 'bun':
      return ['bunx', [bin, ...args]];
  }
}

function pmRun(script: string): [string, string[]] {
  return [PM, ['run', script]];
}

function installPackageManager(): void {
  if (PM === 'pnpm' || PM === 'npm') return;
  const prefix = join(WORK_DIR, 'package-manager');
  mkdirSync(prefix, { recursive: true });
  run(
    'npm',
    [
      'install',
      '--prefix',
      prefix,
      '--no-save',
      '--no-audit',
      '--no-fund',
      PM === 'yarn' ? 'yarn@1' : 'bun',
    ],
    { cwd: prefix },
  );
  if (PM === 'bun') {
    // bun's postinstall puts the platform binary in place. npm 12 blocks
    // install scripts it was not told to allow; run it as approving would.
    run(process.execPath, ['install.js'], {
      cwd: join(prefix, 'node_modules/bun'),
    });
  }
  process.env.PATH = `${join(prefix, 'node_modules/.bin')}${delimiter}${process.env.PATH}`;
  run(PM, ['--version'], { cwd: prefix });
}

function initArgs(): string[] {
  return [
    '--port',
    String(VITE_PORT),
    ...(MODE === 'stream' ? ['--mode', 'stream'] : []),
    ...(EXAMPLES ? [] : ['--no-examples']),
  ];
}

function initCommand(): [string, string[]] {
  return INIT_COMMAND === 'npx'
    ? [
        'npx',
        ['--yes', `@nestjs-ssr/react@${PUBLISHED_PACKAGE}`, ...initArgs()],
      ]
    : pmExec('nestjs-ssr', initArgs());
}

/** Switches the scaffolded app to Fastify, as the Nest docs describe. */
function useFastify(): void {
  run(
    ...pmAdd([
      `@nestjs/platform-fastify@^${NEST_MAJOR}`,
      '@fastify/static',
      'fastify',
    ]),
    { cwd: APP_DIR, env: USER_STEP_ENV },
  );
  const path = join(APP_DIR, 'src/main.ts');
  const main = readFileSync(path, 'utf-8');
  // Nest 12 with Observe passes options after the module; the adapter goes
  // between them: create(AppModule, new FastifyAdapter(), { instrument }).
  const fastify = main.replace(
    'NestFactory.create(AppModule',
    'NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter()',
  );
  if (fastify === main) {
    throw new Error(
      "src/main.ts no longer calls NestFactory.create(AppModule...); update the smoke test's Fastify step",
    );
  }
  writeFileSync(
    path,
    `import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';\n${fastify}`,
  );
}

/** Running init again must change nothing and exit 0. */
function assertInitIsIdempotent(): void {
  const files = [
    'src/app.module.ts',
    'src/main.ts',
    'package.json',
    'tsconfig.json',
    'nest-cli.json',
  ];
  const read = (file: string) => readFileSync(join(APP_DIR, file), 'utf-8');
  const before = files.map(read);
  run(...pmExec('nestjs-ssr', [...initArgs(), '--skip-install']), {
    cwd: APP_DIR,
  });
  const changed = files.filter((file, i) => read(file) !== before[i]);
  if (changed.length > 0) {
    throw new Error(`Running init a second time changed ${changed.join(', ')}`);
  }
}

function resolvePublished(requested: string | undefined): string | undefined {
  if (!requested || /^\d+\.\d+\.\d+/.test(requested)) return requested;
  const version = execFileSync(
    'npm',
    ['view', `@nestjs-ssr/react@${requested}`, 'version'],
    { encoding: 'utf-8' },
  ).trim();
  if (!/^\d+\.\d+\.\d+\S*$/.test(version)) {
    throw new Error(`npm has no @nestjs-ssr/react@${requested}: "${version}"`);
  }
  console.log(`@nestjs-ssr/react@${requested} is ${version}`);
  return version;
}

function assertInstalledVersion(): void {
  // An exact version must be the one installed: registry propagation lag
  // must not quietly test an older release in its place.
  if (PUBLISHED_PACKAGE && installedVersion() !== PUBLISHED_PACKAGE) {
    throw new Error(
      `Asked for @nestjs-ssr/react@${PUBLISHED_PACKAGE}, installed ${installedVersion()}`,
    );
  }
}

function portInUse(port: number, host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ port, host });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
  });
}

async function portsStillTaken(): Promise<number[]> {
  const taken: number[] = [];
  for (const port of [NEST_PORT, VITE_PORT]) {
    if (
      (await portInUse(port, '127.0.0.1')) ||
      (await portInUse(port, '::1'))
    ) {
      taken.push(port);
    }
  }
  return taken;
}

function cleanFixture(): void {
  rmSync(join(SCAFFOLD_DIR, APP_NAME), { recursive: true, force: true });
  rmSync(WORK_DIR, { recursive: true, force: true });
}

function findPackedTarball(): string {
  const tarball = readdirSync(WORK_DIR).find(
    (file) => file.startsWith('nestjs-ssr-react-') && file.endsWith('.tgz'),
  );
  if (!tarball) {
    throw new Error('Could not find @nestjs-ssr/react tarball after pnpm pack');
  }
  return join(WORK_DIR, tarball);
}

/** Install the newest Nest CLI of this major outside the repo; returns its bin. */
function installLatestNestCli(): string {
  const prefix = join(WORK_DIR, `nest-cli-${NEST_MAJOR}`);
  rmSync(prefix, { recursive: true, force: true });
  mkdirSync(prefix, { recursive: true });
  const tag = NEST_MAJOR === '11' ? '11' : 'latest';
  run(
    'npm',
    [
      'install',
      '--prefix',
      prefix,
      '--no-save',
      '--no-audit',
      '--no-fund',
      `@nestjs/cli@${tag}`,
    ],
    { cwd: prefix },
  );
  const cliPackage = join(prefix, 'node_modules/@nestjs/cli');
  const version = (
    JSON.parse(readFileSync(join(cliPackage, 'package.json'), 'utf-8')) as {
      version: string;
    }
  ).version;
  if (!version.startsWith(`${NEST_MAJOR}.`)) {
    throw new Error(`Asked for @nestjs/cli@${tag}, installed ${version}`);
  }
  console.log(`Scaffolding with @nestjs/cli ${version} from the npm registry`);
  return join(cliPackage, 'bin/nest.js');
}

function runInitInTerminal(): void {
  const [bin, args] = initCommand();
  const command = [bin, ...args];
  console.log(`$ ${command.join(' ')}   (in a pseudo-terminal, answering 2)`);
  const output = execFileSync('python3', ['-c', PTY_DRIVER, ...command], {
    cwd: APP_DIR,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'inherit'],
    env: process.env,
  });
  process.stdout.write(output);
  const asked = output.includes('Choose');
  const appModule = readFileSync(join(APP_DIR, 'src/app.module.ts'), 'utf-8');
  if (asked && !appModule.includes("mode: 'stream'")) {
    throw new Error(
      'init asked for the render mode, got 2, did not write stream',
    );
  }
  if (!asked && !output.includes('--mode stream')) {
    throw new Error(
      'init neither asked for the render mode nor said how to choose it',
    );
  }
  console.log(
    asked
      ? 'Interactive init: asked, answered Stream, wrote mode stream'
      : 'Interactive init: keyboard input cannot reach init here; it took the default and said how to choose',
  );
}

function assertNoNewBlockedBuilds(): void {
  const modules = JSON.parse(
    readFileSync(join(APP_DIR, 'node_modules/.modules.yaml'), 'utf-8'),
  ) as { ignoredBuilds?: string[] };
  const unexpected = (modules.ignoredBuilds ?? [])
    .map((entry) => entry.replace(/@[^@/]+$/, ''))
    .filter((name) => !NEST_BLOCKED_BUILDS.has(name));
  if (unexpected.length > 0) {
    throw new Error(
      `pnpm blocked build scripts init's dependencies need: ${unexpected.join(', ')}`,
    );
  }
}

function installedVersion(): string {
  return (
    JSON.parse(
      readFileSync(
        join(APP_DIR, 'node_modules/@nestjs-ssr/react/package.json'),
        'utf-8',
      ),
    ) as { version: string }
  ).version;
}

function readRootLockfile(): string | null {
  return existsSync(ROOT_LOCKFILE)
    ? readFileSync(ROOT_LOCKFILE, 'utf-8')
    : null;
}

function writeSmokePage(): void {
  writeFileSync(
    join(APP_DIR, 'src/views/home.tsx'),
    `import { useState } from 'react';
import type { PageProps } from '@nestjs-ssr/react';

interface HomeProps {
  message: string;
  initialCount: number;
}

export default function Home({
  message,
  initialCount,
}: PageProps<HomeProps>) {
  const [count, setCount] = useState(initialCount);

  return (
    <main data-testid="home-page">
      <h1 data-testid="message">{message}</h1>
      <p data-testid="count">{count}</p>
      <button data-testid="increment" onClick={() => setCount((c) => c + 1)}>
        Increment
      </button>
    </main>
  );
}
`,
  );

  // Nest 12's `nest new` creates ES module projects, where relative imports
  // need the `.js` extension (init writes its own imports the same way).
  const isEsm =
    JSON.parse(readFileSync(join(APP_DIR, 'package.json'), 'utf-8')).type ===
    'module';
  writeFileSync(
    join(APP_DIR, 'src/app.controller.ts'),
    `import { Controller, Get } from '@nestjs/common';
import { Render, type RenderResponse } from '@nestjs-ssr/react';
import Home from './views/home${isEsm ? '.js' : ''}';

interface HomeProps {
  message: string;
  initialCount: number;
}

@Controller()
export class AppController {
  @Get()
  @Render(Home)
  getHome(): RenderResponse<HomeProps> {
    return {
      props: {
        message: 'CLI init smoke works',
        initialCount: 2,
      },
      head: {
        title: 'CLI Init Smoke',
        description: 'Fresh Nest app initialized by @nestjs-ssr/react',
      },
    };
  }
}
`,
  );
}

function assertInitOutput(): void {
  const packageJson = JSON.parse(
    readFileSync(join(APP_DIR, 'package.json'), 'utf-8'),
  ) as { scripts: Record<string, string> };
  const tsconfig = JSON.parse(
    readFileSync(join(APP_DIR, 'tsconfig.json'), 'utf-8'),
  ) as { compilerOptions: Record<string, unknown>; exclude: string[] };
  const appModule = readFileSync(join(APP_DIR, 'src/app.module.ts'), 'utf-8');
  const main = readFileSync(join(APP_DIR, 'src/main.ts'), 'utf-8');
  const template = readFileSync(join(APP_DIR, 'src/views/index.html'), 'utf-8');

  if (!appModule.includes('RenderModule.forRoot')) {
    throw new Error('init did not register RenderModule.forRoot');
  }
  if (!appModule.includes(`port: ${VITE_PORT}`)) {
    throw new Error(
      'init did not pass the requested Vite port to RenderModule',
    );
  }
  if (!main.includes('app.enableShutdownHooks();')) {
    throw new Error('init did not add app.enableShutdownHooks()');
  }
  if (!template.includes('<!--initial-state-->')) {
    throw new Error('init did not copy the SSR HTML template');
  }
  if (tsconfig.compilerOptions.jsx !== 'react-jsx') {
    throw new Error('init did not configure TSX support');
  }
  if (!tsconfig.exclude.includes('src/views/entry-client.tsx')) {
    throw new Error('init did not exclude entry-client.tsx from TS build');
  }
  if (!packageJson.scripts.build?.includes('build:client')) {
    throw new Error('init did not add the production build scripts');
  }
  if (!packageJson.scripts['dev:vite']?.includes(String(VITE_PORT))) {
    throw new Error('init did not configure the requested Vite port');
  }
  if (MODE === 'stream' && !appModule.includes("mode: 'stream'")) {
    throw new Error('init --mode stream did not configure streaming');
  }
  if (existsSync(join(APP_DIR, 'src/views/welcome.tsx')) !== EXAMPLES) {
    throw new Error(
      EXAMPLES
        ? 'init did not add the starter pages'
        : 'init --no-examples still added the starter pages',
    );
  }
  if (/,\s*,|\[\s*,/.test(appModule)) {
    throw new Error('init left a hole in an array in src/app.module.ts');
  }
}

async function waitForServer(
  proc: ChildProcess,
  url: string,
  logs: string[],
): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < 30000) {
    if (proc.exitCode !== null) {
      throw new Error(`Server exited before becoming ready.\n${logs.join('')}`);
    }

    try {
      const response = await fetch(url);
      if (response.status < 500) {
        return;
      }
    } catch {
      // Server is not ready yet.
    }

    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  throw new Error(`Server did not become ready at ${url}\n${logs.join('')}`);
}

function stopProcess(proc: ChildProcess): void {
  if (!proc.pid || proc.exitCode !== null) {
    return;
  }

  try {
    process.kill(-proc.pid, 'SIGTERM');
  } catch {
    try {
      proc.kill('SIGTERM');
    } catch {
      // Process already exited.
    }
  }
}

async function verifyRunningApp(): Promise<void> {
  const logs: string[] = [];
  // What Nest's start:prod runs. init keeps vite.config.ts out of the Nest
  // build so the app stays here rather than moving to dist/src/.
  const entry = 'dist/main.js';
  if (!existsSync(join(APP_DIR, entry))) {
    throw new Error(`${entry} is missing, so \`start:prod\` would fail`);
  }
  // The script itself, not the entry, so a broken start:prod fails here.
  const [prodBin, prodArgs] = pmRun('start:prod');
  const proc = spawn(prodBin, prodArgs, {
    cwd: APP_DIR,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(NEST_PORT),
    },
  });

  proc.stdout?.on('data', (chunk) => logs.push(chunk.toString()));
  proc.stderr?.on('data', (chunk) => logs.push(chunk.toString()));

  let browser: Browser | undefined;
  try {
    await waitForServer(proc, `http://localhost:${NEST_PORT}`, logs);

    const response = await fetch(`http://localhost:${NEST_PORT}`);
    const html = await response.text();
    if (!html.includes('CLI init smoke works')) {
      throw new Error('SSR HTML did not include controller data');
    }
    if (!html.includes('window.__INITIAL_STATE__')) {
      throw new Error('SSR HTML did not include hydration state');
    }
    if (!html.includes('<title>CLI Init Smoke</title>')) {
      throw new Error('SSR HTML did not include page head metadata');
    }

    browser = await chromium.launch();
    const page = await browser.newPage();
    const problems = watchForProblems(page);

    await page.goto(`http://localhost:${NEST_PORT}`);
    await waitForHydration(page);
    const count = await page.getByTestId('count').textContent();
    if (count !== '3') {
      throw new Error(`Expected hydrated counter to reach 3, got ${count}`);
    }

    if (EXAMPLES) await verifyStarterPage(page);

    if (problems.length > 0) {
      throw new Error(
        `The production pages logged errors or failed requests:\n${problems.join('\n')}`,
      );
    }
  } finally {
    await browser?.close();
    stopProcess(proc);
  }
}

/**
 * Every console error (hydration warnings included), uncaught page error and
 * failed request (an asset that 404s) on the page, as a list to assert empty.
 */
function watchForProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on('console', (message) => {
    const text = message.text();
    if (
      message.type() === 'error' ||
      /hydration|mismatch|did not match/i.test(text)
    ) {
      problems.push(`console: ${text}`);
    }
  });
  page.on('pageerror', (error) =>
    problems.push(`page error: ${error.message}`),
  );
  page.on('response', (response) => {
    if (response.status() >= 400) {
      problems.push(`${response.status()} ${response.url()}`);
    }
  });
  return problems;
}

/** The starter page init adds: rendered, hydrated, and its theme cookie read on the server. */
async function verifyStarterPage(page: Page): Promise<void> {
  const url = `http://localhost:${NEST_PORT}/welcome`;
  const response = await fetch(url);
  const html = await response.text();
  if (
    response.status !== 200 ||
    !html.includes('Your NestJS app renders React.')
  ) {
    throw new Error(
      `/welcome did not server-render the starter page (${response.status})`,
    );
  }
  await page.goto(url);
  await page.waitForFunction(
    () => performance.getEntriesByName('nestjs-ssr:hydrate').length > 0,
    undefined,
    { timeout: 30_000 },
  );
  await page.getByRole('button', { name: 'Clicked 0 times' }).click();
  await page
    .getByRole('button', { name: 'Clicked 1 time', exact: true })
    .waitFor({ timeout: 5_000 })
    .catch(() => {
      throw new Error('The starter page button did not count: not hydrated');
    });
  await page.locator('header .toggle').click();
  const theme = (await page.context().cookies()).find(
    (cookie) => cookie.name === 'theme',
  )?.value;
  if (theme !== 'dark' && theme !== 'light') {
    throw new Error(`The theme toggle did not set the theme cookie (${theme})`);
  }
  const reloaded = await page.goto(url);
  if (!(await reloaded?.text())?.includes(`data-theme="${theme}"`)) {
    throw new Error(
      `After a reload the server did not render the theme from the cookie (${theme})`,
    );
  }
}

function setBuilder(): void {
  if (BUILDER === 'tsc') return;
  const path = join(APP_DIR, 'nest-cli.json');
  const nestCli = JSON.parse(readFileSync(path, 'utf-8')) as {
    compilerOptions?: Record<string, unknown>;
  };
  nestCli.compilerOptions = { ...nestCli.compilerOptions, builder: BUILDER };
  writeFileSync(path, JSON.stringify(nestCli, null, 2));
}

/**
 * `pnpm start:dev` with the production build still in dist/, as after
 * `pnpm build`: the runner must start from the fresh compile, and a view
 * edit must reach the next server render.
 */
async function verifyDevAfterBuild(): Promise<void> {
  const logs: string[] = [];
  const [devBin, devArgs] = pmRun('start:dev');
  const proc = spawn(devBin, devArgs, {
    cwd: APP_DIR,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: String(NEST_PORT), FORCE_COLOR: '0' },
  });
  proc.stdout?.on('data', (chunk) => logs.push(chunk.toString()));
  proc.stderr?.on('data', (chunk) => logs.push(chunk.toString()));
  const output = () => logs.join('');
  const html = async () => {
    try {
      const response = await fetch(`http://localhost:${NEST_PORT}`);
      return response.ok ? await response.text() : '';
    } catch {
      return '';
    }
  };
  const waitFor = async (check: () => Promise<boolean>, what: string) => {
    const started = Date.now();
    while (Date.now() - started < 90_000) {
      if (proc.exitCode !== null) {
        throw new Error(
          `start:dev exited while waiting for ${what}.\n${output()}`,
        );
      }
      if (await check()) return;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    throw new Error(`Timed out waiting for ${what}.\n${output()}`);
  };

  let browser: Browser | undefined;
  try {
    await waitFor(
      async () => (await html()).includes('CLI init smoke works'),
      'the dev server',
    );
    if (/ERR_MODULE_NOT_FOUND|Cannot find module/.test(output())) {
      throw new Error(
        `The dev runner started a half-written build before the fresh one.\n${output()}`,
      );
    }

    // A user's open tab: hydrated, then marked so a full page reload (which
    // would wipe the marker) can be told apart from a hot update.
    browser = await chromium.launch();
    const page = await browser.newPage();
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.goto(`http://localhost:${NEST_PORT}`);
    await waitForHydration(page);
    await page.evaluate(() => {
      (window as unknown as { __smokeTab?: boolean }).__smokeTab = true;
    });

    const view = join(APP_DIR, 'src/views/home.tsx');
    const before = output().length;
    writeFileSync(
      view,
      readFileSync(view, 'utf-8').replace('Increment', 'Increment (edited)'),
    );
    await page
      .getByTestId('increment')
      .filter({ hasText: 'Increment (edited)' })
      .waitFor({ timeout: HMR_BUDGET_MS })
      .catch(() => {
        throw new Error(
          `The view edit did not reach the open page within ${HMR_BUDGET_MS} ms.\n${output()}`,
        );
      });
    // webpack restarts Nest on a view edit, which drops the proxied HMR
    // socket, so Vite's client reloads the page there by design.
    if (BUILDER !== 'webpack' && !(await tabSurvived(page))) {
      throw new Error(
        'The view edit reloaded the page instead of hot-updating it.',
      );
    }
    await waitFor(
      async () => (await html()).includes('Increment (edited)'),
      'the view edit in a server render',
    );
    // webpack bundles views into main.js, so only there does an edit
    // restart Nest.
    const expected =
      BUILDER === 'webpack'
        ? 'Restarting Nest'
        : 'View updated without restarting Nest';
    await waitFor(
      async () => output().slice(before).includes(expected),
      `"${expected}"`,
    );

    // A code change outside the views restarts Nest. This also proves the
    // runner is still watching the output directory after the first compile
    // replaced it.
    const service = join(APP_DIR, 'src/app.service.ts');
    const restartFrom = output().length;
    writeFileSync(
      service,
      `${readFileSync(service, 'utf-8')}\nexport const SMOKE_PROBE = ${Date.now()};\n`,
    );
    await waitFor(
      async () => output().slice(restartFrom).includes('Restarting Nest'),
      'the service edit to restart Nest',
    );
    await waitFor(
      async () => (await html()).includes('Increment (edited)'),
      'the server after the restart',
    );

    // Hot reloading must survive the restart: the HMR socket is proxied
    // through Nest, so a restart is exactly what used to leave it dead.
    await page.goto(`http://localhost:${NEST_PORT}`);
    await waitForHydration(page);
    await page.evaluate(() => {
      (window as unknown as { __smokeTab?: boolean }).__smokeTab = true;
    });
    writeFileSync(
      view,
      readFileSync(view, 'utf-8').replace(
        'Increment (edited)',
        'Increment (edited twice)',
      ),
    );
    await page
      .getByTestId('increment')
      .filter({ hasText: 'Increment (edited twice)' })
      .waitFor({ timeout: HMR_BUDGET_MS })
      .catch(() => {
        throw new Error(
          `After a Nest restart, a view edit did not reach the open page within ${HMR_BUDGET_MS} ms.\n${output()}`,
        );
      });
    if (BUILDER !== 'webpack' && !(await tabSurvived(page))) {
      throw new Error(
        'After a Nest restart, the view edit reloaded the page instead of hot-updating it.',
      );
    }
    if (pageErrors.length > 0) {
      throw new Error(`The page threw in dev mode:\n${pageErrors.join('\n')}`);
    }
    await browser.close();
    browser = undefined;

    // A working session edits code all day: every restart must come back,
    // and none may find the previous Nest still holding the port.
    for (let i = 1; i <= RESTART_LOOP; i++) {
      const from = output().length;
      writeFileSync(
        service,
        `${readFileSync(service, 'utf-8')}\nexport const SMOKE_LOOP_${i} = ${Date.now()};\n`,
      );
      await waitFor(
        async () =>
          /Restarting Nest[\s\S]*successfully started/.test(
            output().slice(from),
          ),
        `restart ${i} of ${RESTART_LOOP} to finish`,
      );
      await waitFor(
        async () => (await html()).includes('Increment (edited twice)'),
        `the server after restart ${i} of ${RESTART_LOOP}`,
      );
    }
    if (output().includes('EADDRINUSE')) {
      throw new Error(
        `A restart found its port still taken (EADDRINUSE).\n${output()}`,
      );
    }

    // Ctrl-C: the whole dev session stops and gives both ports back.
    process.kill(-proc.pid!, 'SIGINT');
    const exitedAt = Date.now();
    while (proc.exitCode === null && proc.signalCode === null) {
      if (Date.now() - exitedAt > 10_000) {
        throw new Error(
          `start:dev did not exit within 10 s of Ctrl-C.\n${output()}`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    let taken = await portsStillTaken();
    for (let wait = 0; taken.length > 0 && wait < 25; wait++) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      taken = await portsStillTaken();
    }
    if (taken.length > 0) {
      throw new Error(
        `After Ctrl-C, port(s) ${taken.join(', ')} were still in use: a process outlived the dev session`,
      );
    }
  } finally {
    await browser?.close();
    stopProcess(proc);
  }
}

/** Budget for a view edit to show up in an open page via Vite HMR. */
const HMR_BUDGET_MS = 15_000;

/** Waits until the client entry has hydrated the page and it is interactive. */
async function waitForHydration(page: Page): Promise<void> {
  await page.waitForFunction(
    () => performance.getEntriesByName('nestjs-ssr:hydrate').length > 0,
    undefined,
    { timeout: 30_000 },
  );
  const count = Number(await page.getByTestId('count').textContent());
  await page.getByTestId('increment').click();
  await page
    .getByTestId('count')
    .filter({ hasText: String(count + 1) })
    .waitFor({ timeout: 5_000 });
}

/** True while the tab marked before an edit has not been reloaded. */
async function tabSurvived(page: Page): Promise<boolean> {
  return page.evaluate(
    () => (window as unknown as { __smokeTab?: boolean }).__smokeTab === true,
  );
}

async function main(): Promise<void> {
  mkdirSync(SCAFFOLD_DIR, { recursive: true });
  rmSync(join(SCAFFOLD_DIR, APP_NAME), { recursive: true, force: true });
  const rootLockfileBefore = readRootLockfile();
  let scenarioError: unknown;

  try {
    let packageSpec: string;
    if (PUBLISHED_PACKAGE) {
      packageSpec = `@nestjs-ssr/react@${PUBLISHED_PACKAGE}`;
    } else {
      run('pnpm', ['build'], { cwd: PACKAGE_ROOT });
      run('pnpm', ['pack', '--pack-destination', WORK_DIR], {
        cwd: PACKAGE_ROOT,
      });
      packageSpec = findPackedTarball();
    }

    // Not npx: under `pnpm test:cli-init` PATH holds this repo's
    // node_modules/.bin, and npx runs the `nest` it finds there (the pinned
    // CLI) whatever version is asked for. Install the requested CLI into its
    // own prefix and run its binary by path, as a global install would.
    installPackageManager();
    const [nestCommand, ...nestPrefix] = LATEST_CLI
      ? [process.execPath, installLatestNestCli()]
      : [process.execPath, NEST_CLI];
    run(
      nestCommand,
      [
        ...nestPrefix,
        'new',
        APP_NAME,
        ...(LATEST_CLI ? [] : ['--collection', NEST_SCHEMATICS]),
        '--package-manager',
        PM,
        '--skip-git',
        '--skip-install',
        ...(NEST_MAJOR === '12'
          ? [OBSERVE === 'on' ? '--observe' : '--no-observe']
          : []),
      ],
      { cwd: LATEST_CLI ? WORK_DIR : SCAFFOLD_DIR },
    );
    if (!LATEST_CLI) {
      cpSync(join(SCAFFOLD_DIR, APP_NAME), APP_DIR, { recursive: true });
      rmSync(join(SCAFFOLD_DIR, APP_NAME), { recursive: true, force: true });
    }
    const scaffolded = (
      JSON.parse(readFileSync(join(APP_DIR, 'package.json'), 'utf-8')) as {
        dependencies: Record<string, string>;
      }
    ).dependencies['@nestjs/core'];
    if (!scaffolded?.replace(/^\D*/, '').startsWith(`${NEST_MAJOR}.`)) {
      throw new Error(
        `Asked for a Nest ${NEST_MAJOR} app, got @nestjs/core ${scaffolded}`,
      );
    }
    if (PM === 'pnpm') {
      writeFileSync(
        join(APP_DIR, 'pnpm-workspace.yaml'),
        `packages:\n  - .\n${NEST_ALLOW_BUILDS}`,
      );
    }

    run(PM, ['install'], { cwd: APP_DIR, env: USER_STEP_ENV });
    setBuilder();
    if (BUILDER === 'swc') {
      run(...pmAdd(['@swc/cli', '@swc/core'], true), {
        cwd: APP_DIR,
        env: USER_STEP_ENV,
      });
    }
    if (ADAPTER === 'fastify') useFastify();
    if (INIT_COMMAND === 'exec') {
      run(...pmAdd([packageSpec]), { cwd: APP_DIR, env: USER_STEP_ENV });
      assertInstalledVersion();
    }
    console.log(
      `Testing @nestjs-ssr/react ${PUBLISHED_PACKAGE ?? installedVersion()} from ${PUBLISHED_PACKAGE ? 'the npm registry' : 'this checkout'}, ` +
        `${PM}, Nest CLI ${LATEST_CLI ? 'latest' : 'pinned'}, init via ${INIT_COMMAND === 'npx' ? 'npx @nestjs-ssr/react' : `${PM} exec`}`,
    );
    // init's own install, as a user runs it: it must succeed on the current
    // package manager and exit non-zero if it does not.
    if (INTERACTIVE) {
      runInitInTerminal();
    } else {
      run(...initCommand(), { cwd: APP_DIR });
    }
    if (INIT_COMMAND === 'npx') assertInstalledVersion();
    if (PM === 'pnpm') assertNoNewBlockedBuilds();

    assertInitOutput();
    assertInitIsIdempotent();
    // The app's own checks, before the smoke page replaces its controller:
    // init promises to leave them working.
    run(
      join(APP_DIR, 'node_modules/.bin/tsc'),
      ['--noEmit', '-p', 'tsconfig.json'],
      { cwd: APP_DIR },
    );
    run(...pmRun('test'), { cwd: APP_DIR });
    writeSmokePage();
    run(...pmRun('build'), { cwd: APP_DIR });
    await verifyRunningApp();
    await verifyDevAfterBuild();
  } catch (error) {
    scenarioError = error;
  } finally {
    if (KEEP_FIXTURE) {
      console.log(`Kept the app at ${APP_DIR}`);
    } else {
      cleanFixture();
    }
  }

  if (readRootLockfile() !== rootLockfileBefore) {
    throw new Error(
      'CLI init smoke test mutated the root pnpm-lock.yaml. ' +
        'The generated fixture must stay isolated from the monorepo workspace.',
    );
  }

  if (scenarioError) {
    throw scenarioError;
  }

  console.log(
    `CLI init smoke test passed (Nest ${NEST_MAJOR}, ${BUILDER}` +
      `${NEST_MAJOR === '12' ? `, observe ${OBSERVE}` : ''}` +
      `${LATEST_CLI ? ', latest Nest CLI' : ''}` +
      `${INTERACTIVE ? ', interactive init' : ''}, ${PM}, ${ADAPTER}, ${MODE}` +
      `${EXAMPLES ? '' : ', no examples'}` +
      `${INIT_COMMAND === 'npx' ? ', npx @nestjs-ssr/react' : ''}` +
      `${PUBLISHED_PACKAGE ? `, @nestjs-ssr/react@${PUBLISHED_PACKAGE} from npm` : ''})`,
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
