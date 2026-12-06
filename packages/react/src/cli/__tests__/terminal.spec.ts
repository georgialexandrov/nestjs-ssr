import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { box, ownsTerminal, select, term } from '../terminal';

const OPTIONS = [
  { value: 'string', label: 'String', hint: 'one complete response' },
  { value: 'stream', label: 'Stream', hint: 'faster first byte' },
] as const;

function io(lines: string[], end = true) {
  const input = new PassThrough();
  const output = new PassThrough();
  let written = '';
  output.on('data', (chunk) => (written += chunk.toString()));
  // Answer each prompt as it is asked, like a person typing.
  let next = 0;
  output.on('data', (chunk) => {
    if (!chunk.toString().includes('Choose')) return;
    if (next < lines.length) input.write(`${lines[next++]}\n`);
    else if (end) input.end();
  });
  return { input, output, written: () => written };
}

describe('select', () => {
  it('returns the initial option on Enter', async () => {
    const stdio = io(['']);
    await expect(select('How?', OPTIONS, 'string', stdio)).resolves.toBe(
      'string',
    );
    expect(stdio.written()).toContain('1) String');
    expect(stdio.written()).toContain('one complete response');
  });

  it('returns the option whose number is typed', async () => {
    await expect(select('How?', OPTIONS, 'string', io(['2']))).resolves.toBe(
      'stream',
    );
  });

  it('asks again after an answer that is not an option', async () => {
    const stdio = io(['7', 'x', '2']);
    await expect(select('How?', OPTIONS, 'string', stdio)).resolves.toBe(
      'stream',
    );
    expect(stdio.written().match(/Choose/g)?.length).toBe(3);
  });

  it('falls back to the initial option when input ends (Ctrl-D)', async () => {
    await expect(select('How?', OPTIONS, 'stream', io([]))).resolves.toBe(
      'stream',
    );
  });
});

describe('box', () => {
  it('frames every line at the width of the longest', () => {
    const lines = box('Next steps\n\n  pnpm start:dev').split('\n');
    expect(lines).toHaveLength(5);
    const widths = new Set(lines.map((line) => line.length));
    expect(widths.size).toBe(1);
    expect(lines[1]).toContain('Next steps');
    expect(lines[3]).toContain('  pnpm start:dev');
  });
});

describe('term', () => {
  afterEach(() => vi.restoreAllMocks());

  it('writes info, start and success to stdout and warn, error to stderr', () => {
    const out = vi.spyOn(console, 'log').mockImplementation(() => {});
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    term.info('i');
    term.start('s');
    term.success('ok');
    term.warn('w');
    term.error('e');
    expect(out.mock.calls.flat().join('\n')).toMatch(/i[\s\S]*s[\s\S]*ok/);
    expect(warn.mock.calls.flat().join(' ')).toContain('w');
    expect(err.mock.calls.flat().join(' ')).toContain('e');
  });

  it('passes messages through unchanged, so log lines stay greppable', () => {
    const out = vi.spyOn(console, 'log').mockImplementation(() => {});
    term.info('View updated without restarting Nest');
    expect(out.mock.calls.flat().join(' ')).toContain(
      'View updated without restarting Nest',
    );
  });
});

describe('ownsTerminal', () => {
  it('is true in the foreground process group', () => {
    expect(ownsTerminal(() => ' 4242  4242\n', 'linux')).toBe(true);
  });

  it('is false outside it, where a prompt would wait forever', () => {
    // pnpm 12 on Linux: pnpm holds the terminal (1278), the child has its own group.
    expect(ownsTerminal(() => ' 1278  1304\n', 'linux')).toBe(false);
  });

  it('keeps asking when it cannot tell', () => {
    expect(ownsTerminal(() => '    0 15810\n', 'darwin')).toBe(true);
    expect(ownsTerminal(() => '', 'linux')).toBe(true);
    expect(
      ownsTerminal(() => {
        throw new Error('ps: not found');
      }, 'linux'),
    ).toBe(true);
    expect(ownsTerminal(() => ' 1 2', 'win32')).toBe(true);
  });

  it('reads the real process without throwing', () => {
    expect(typeof ownsTerminal()).toBe('boolean');
  });
});
