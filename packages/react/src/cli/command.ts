import { parseArgs, type ParseArgsOptionsConfig } from 'node:util';

/**
 * A single-command CLI on Node's built-in `util.parseArgs`.
 *
 * Replaces `citty` with the subset init uses: typed boolean and string flags,
 * defaults, one-letter aliases, `--no-<flag>` for booleans, `--help` and
 * `--version`. Unknown flags warn and are ignored, as they were under citty,
 * so a script passing one keeps working.
 */
export interface ArgDef {
  type: 'boolean' | 'string';
  description: string;
  alias?: string;
  default?: boolean | string;
}

type ArgValue<D extends ArgDef> = D extends { type: 'boolean' }
  ? D extends { default: boolean }
    ? boolean
    : boolean | undefined
  : D extends { default: string }
    ? string
    : string | undefined;

export type ParsedArgs<A extends Record<string, ArgDef>> = {
  [K in keyof A]: ArgValue<A[K]>;
};

export interface CommandDef<A extends Record<string, ArgDef>> {
  meta: { name: string; description: string; version?: string };
  args: A;
  run: (context: { args: ParsedArgs<A> }) => unknown;
}

export function defineCommand<const A extends Record<string, ArgDef>>(
  def: CommandDef<A>,
): CommandDef<A> {
  return def;
}

function usage(def: CommandDef<Record<string, ArgDef>>): string {
  const rows = Object.entries(def.args).map(([name, arg]) => {
    const flag = `${arg.alias ? `-${arg.alias}, ` : '    '}--${name}${arg.type === 'string' ? ' <value>' : ''}`;
    const fallback =
      arg.default === undefined || arg.default === false
        ? ''
        : ` (default: ${String(arg.default)})`;
    return [flag, `${arg.description}${fallback}`] as const;
  });
  rows.push(['    --help', 'Show this help']);
  rows.push(['    --version', 'Show the version']);
  const width = Math.max(...rows.map(([flag]) => flag.length));
  return [
    `${def.meta.description} (${def.meta.name}${def.meta.version ? ` v${def.meta.version}` : ''})`,
    '',
    `Usage: ${def.meta.name} [options]`,
    '',
    'Options:',
    ...rows.map(([flag, text]) => `  ${flag.padEnd(width)}  ${text}`),
  ].join('\n');
}

/**
 * Parse argv against the command's flags and run it. Never throws: errors
 * are printed and set a failing exit code, so the caller can fire and forget.
 */
export async function runMain<A extends Record<string, ArgDef>>(
  def: CommandDef<A>,
  argv: string[] = process.argv.slice(2),
): Promise<void> {
  const generic = def as unknown as CommandDef<Record<string, ArgDef>>;
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(usage(generic));
    return;
  }
  if (argv.includes('--version')) {
    console.log(def.meta.version ?? '');
    return;
  }

  const options: ParseArgsOptionsConfig = {};
  for (const [name, arg] of Object.entries(generic.args)) {
    options[name] = {
      type: arg.type,
      ...(arg.alias ? { short: arg.alias } : {}),
      ...(arg.default !== undefined ? { default: arg.default } : {}),
    };
  }

  let values: Record<
    string,
    string | boolean | (string | boolean)[] | undefined
  >;
  try {
    ({ values } = parseArgs({
      args: argv,
      options,
      strict: false,
      allowPositionals: true,
      allowNegative: true,
    }));
  } catch (error) {
    console.error(`✖ ${(error as Error).message}`);
    process.exitCode = 1;
    return;
  }

  // strict: false keeps unknown flags from failing the run, but it also stops
  // parseArgs enforcing types. Do that here for the flags we declare.
  const args: Record<string, string | boolean> = {};
  for (const [name, value] of Object.entries(values)) {
    const arg = generic.args[name];
    // No flag is declared `multiple`, so a repeated flag keeps its last value.
    if (value === undefined || Array.isArray(value)) continue;
    if (!arg) {
      console.warn(`⚠ Unknown option --${name} (ignored)`);
      continue;
    }
    if (arg.type === 'string' && typeof value !== 'string') {
      console.error(`✖ Option --${name} needs a value\n\n${usage(generic)}`);
      process.exitCode = 1;
      return;
    }
    if (arg.type === 'boolean' && typeof value !== 'boolean') {
      console.error(`✖ Option --${name} does not take a value`);
      process.exitCode = 1;
      return;
    }
    args[name] = value;
  }

  try {
    await def.run({ args: args as ParsedArgs<A> });
  } catch (error) {
    console.error(
      `✖ ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  }
}
