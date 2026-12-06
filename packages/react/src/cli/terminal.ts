import { execFileSync } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { styleText } from 'node:util';

/**
 * Terminal output and the one prompt init asks, on Node built-ins.
 *
 * Replaces `consola` with the subset init and the dev runner use. Colours go
 * through `util.styleText`, which drops them when the stream is not a TTY or
 * NO_COLOR is set, so piped and CI output stays plain text.
 */
type Style = Parameters<typeof styleText>[0];

function paint(style: Style, text: string, stream: NodeJS.WriteStream) {
  return styleText(style, text, { stream });
}

function line(parts: unknown[]): string {
  return parts.map(String).join(' ');
}

export const term = {
  log: (...parts: unknown[]) => console.log(line(parts)),
  info: (...parts: unknown[]) =>
    console.log(`${paint('cyan', 'ℹ', process.stdout)} ${line(parts)}`),
  start: (...parts: unknown[]) =>
    console.log(`${paint('magenta', '◐', process.stdout)} ${line(parts)}`),
  success: (...parts: unknown[]) =>
    console.log(`${paint('green', '✔', process.stdout)} ${line(parts)}`),
  warn: (...parts: unknown[]) =>
    console.warn(`${paint('yellow', '⚠', process.stderr)} ${line(parts)}`),
  error: (...parts: unknown[]) =>
    console.error(`${paint('red', '✖', process.stderr)} ${line(parts)}`),
  box: (text: string) => console.log(box(text)),
};

/** Frame text in a box, every line padded to the longest. */
export function box(text: string): string {
  const lines = text.split('\n');
  const width = Math.max(...lines.map((l) => l.length));
  const rule = '─'.repeat(width + 4);
  return [
    `╭${rule}╮`,
    ...lines.map((l) => `│  ${l.padEnd(width)}  │`),
    `╰${rule}╯`,
  ].join('\n');
}

export interface SelectOption<V extends string> {
  value: V;
  label: string;
  hint?: string;
}

/**
 * Ask the user to pick one option by number. Enter takes `initial`; input
 * that ends (Ctrl-D) or closes also takes `initial`, as consola's
 * `cancel: 'default'` did. Anything else asks again.
 */
export async function select<V extends string>(
  message: string,
  options: readonly SelectOption<V>[],
  initial: V,
  stdio: {
    input: NodeJS.ReadableStream;
    output: NodeJS.WritableStream;
  } = { input: process.stdin, output: process.stdout },
): Promise<V> {
  const initialIndex = Math.max(
    0,
    options.findIndex((o) => o.value === initial),
  );
  const rl = createInterface({
    input: stdio.input,
    output: stdio.output,
    terminal: false,
  });
  // The iterator buffers lines, so an answer that arrives before we ask for
  // it (piped input) is not lost, and it ends cleanly when input closes.
  const lines = rl[Symbol.asyncIterator]();

  stdio.output.write(`? ${message}\n`);
  options.forEach((o, i) => {
    stdio.output.write(
      `  ${i + 1}) ${o.label}${o.hint ? ` — ${o.hint}` : ''}\n`,
    );
  });

  try {
    for (;;) {
      stdio.output.write(`Choose 1-${options.length} [${initialIndex + 1}]: `);
      const next = await lines.next();
      if (next.done) return initial;
      const trimmed = String(next.value).trim();
      if (trimmed === '') return initial;
      const index = Number(trimmed) - 1;
      if (Number.isInteger(index) && index >= 0 && index < options.length) {
        return options[index].value;
      }
    }
  } finally {
    rl.close();
  }
}

/**
 * Whether keystrokes reach this process. Only the terminal's foreground
 * process group receives input; a process outside it waits forever on a
 * prompt. pnpm 12's Linux binary starts `pnpm exec` children in a process
 * group of their own, so init run that way must not ask.
 *
 * Unknown (Windows, no `ps`, no controlling terminal) counts as yes: the
 * prompt behaves as it always has there.
 */
export function ownsTerminal(
  readGroups: () => string = () =>
    execFileSync('ps', ['-o', 'tpgid=,pgid=', '-p', String(process.pid)], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }),
  platform: NodeJS.Platform = process.platform,
): boolean {
  if (platform === 'win32') return true;
  try {
    const [foreground, own] = readGroups().trim().split(/\s+/).map(Number);
    if (!(foreground > 0) || !(own > 0)) return true;
    return foreground === own;
  } catch {
    return true;
  }
}
