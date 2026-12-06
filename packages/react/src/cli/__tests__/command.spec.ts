import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineCommand, runMain } from '../command';

function initLike(run = vi.fn()) {
  const command = defineCommand({
    meta: {
      name: 'nestjs-ssr',
      description: 'Initialize @nestjs-ssr/react',
      version: '1.2.3',
    },
    args: {
      force: { type: 'boolean', description: 'Overwrite', alias: 'f' },
      views: { type: 'string', description: 'Views', default: 'src/views' },
      'skip-install': {
        type: 'boolean',
        description: 'Skip install',
        default: false,
      },
      port: { type: 'string', description: 'Port', default: '5173' },
      project: { type: 'string', description: 'Project' },
      examples: { type: 'boolean', description: 'Examples', default: true },
      yes: { type: 'boolean', description: 'Yes', alias: 'y', default: false },
    },
    run,
  });
  return { command, run };
}

describe('command', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    process.exitCode = undefined;
  });

  it('applies defaults when no flags are passed', async () => {
    const { command, run } = initLike();
    await runMain(command, []);
    expect(run).toHaveBeenCalledWith({
      args: {
        views: 'src/views',
        'skip-install': false,
        port: '5173',
        examples: true,
        yes: false,
      },
    });
  });

  it('parses strings, booleans, kebab-case names and short aliases', async () => {
    const { command, run } = initLike();
    await runMain(command, [
      '--port',
      '5199',
      '--views=app/views',
      '--skip-install',
      '--project',
      'web',
      '-f',
      '-y',
    ]);
    expect(run.mock.calls[0][0].args).toMatchObject({
      port: '5199',
      views: 'app/views',
      'skip-install': true,
      project: 'web',
      force: true,
      yes: true,
    });
  });

  it('turns a boolean off with --no-<name>', async () => {
    const { command, run } = initLike();
    await runMain(command, ['--no-examples']);
    expect(run.mock.calls[0][0].args.examples).toBe(false);
  });

  it('prints usage for --help without running', async () => {
    const { command, run } = initLike();
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await runMain(command, ['--help']);
    expect(run).not.toHaveBeenCalled();
    const usage = log.mock.calls.map((c) => c.join(' ')).join('\n');
    expect(usage).toContain('nestjs-ssr');
    expect(usage).toContain('--skip-install');
    expect(usage).toContain('-f, --force');
    expect(usage).toContain('default: 5173');
  });

  it('prints the version for --version without running', async () => {
    const { command, run } = initLike();
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await runMain(command, ['--version']);
    expect(run).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith('1.2.3');
  });

  it('warns about unknown flags and still runs, as citty did', async () => {
    const { command, run } = initLike();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await runMain(command, ['--unknown-flag']);
    expect(warn.mock.calls.flat().join(' ')).toContain('--unknown-flag');
    expect(run).toHaveBeenCalled();
  });

  it('reports a string flag given without a value and does not run', async () => {
    const { command, run } = initLike();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await runMain(command, ['--port']);
    expect(run).not.toHaveBeenCalled();
    expect(error.mock.calls.flat().join(' ')).toContain('--port');
    expect(process.exitCode).toBe(1);
  });

  it('reports an error thrown by run and sets a failing exit code', async () => {
    const { command } = initLike(
      vi.fn(() => {
        throw new Error('boom');
      }),
    );
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await runMain(command, []);
    expect(error.mock.calls.flat().join(' ')).toContain('boom');
    expect(process.exitCode).toBe(1);
  });
});
