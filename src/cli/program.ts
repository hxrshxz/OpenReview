import { cac } from 'cac';

import type { Env } from '../config/env.js';
import { type StartServerRuntimeOptions } from '../http/server.js';
import type { ReviewEngine } from '../review/review-engine.js';
import type { ReviewStateStore } from '../storage/sqlite.js';
import { isReviewUsageError } from './command.js';
import { runInspectConfigCommand } from './commands/inspect/config.js';
import { runInspectMemoryCommand } from './commands/inspect/memory.js';
import { runInspectRunsCommand } from './commands/inspect/runs.js';
import { runReviewCommand, type CliCommandResult } from './commands/review.js';
import { runServeCommand } from './commands/serve.js';
import {
  generateBashCompletion,
  generateZshCompletion,
  generateFishCompletion,
} from './completion.js';
import { VERSION } from './version.js';

interface RunCliOptions {
  readonly reviewEngine?: ReviewEngine;
  readonly env?: Env;
  readonly startServerRuntime?: (options?: StartServerRuntimeOptions) => Promise<unknown>;
  readonly createReviewStateStore?: (options: { databasePath: string }) => ReviewStateStore;
}

export function buildCliProgram(options: RunCliOptions = {}): {
  readonly cli: ReturnType<typeof cac>;
  getCommandResult(): Promise<CliCommandResult> | undefined;
} {
  const cli = cac('openrev');
  let commandResult: Promise<CliCommandResult> | undefined;

  cli.help();
  cli.version(VERSION);

  cli
    .command('review', 'Run a local review against repository changes')
    .option('--staged', 'Review staged changes')
    .option('--worktree', 'Review unstaged worktree changes')
    .option('--committed', 'Review committed changes relative to a base ref')
    .option('--all', 'Review all tracked changes relative to a base ref')
    .option('--base <ref>', 'Base ref to use for committed or all review modes')
    .option('--format <format>', 'Render review output as text, json, or agent')
    .option('--cwd <path>', 'Run the review from a specific repository path')
    .option('--severity <level>', 'Minimum severity to display (critical, high, medium, low, nit)')
    .option(
      '--fail-on <level>',
      'Exit with code 1 when findings at this severity or above (default: high)',
    )
    .option('-q, --quiet', 'Suppress banner, spinner, and informational messages')
    .option('--verbose', 'Show additional diagnostic information before the review')
    .action((commandOptions) => {
      const quiet = commandOptions.quiet === true;
      const verbose = commandOptions.verbose === true;
      commandResult = runReviewCommand(commandOptions, options, { quiet, verbose });
    });

  cli.command('serve', 'Start the OpenReview server').action(() => {
    commandResult = runServeCommand(options);
  });

  cli.command('inspect', 'Inspect runtime state');

  return {
    cli,
    getCommandResult() {
      return commandResult;
    },
  };
}

function buildInspectProgram(options: RunCliOptions = {}): {
  readonly cli: ReturnType<typeof cac>;
  getCommandResult(): Promise<CliCommandResult> | undefined;
} {
  const cli = cac('openrev inspect');
  let commandResult: Promise<CliCommandResult> | undefined;

  cli.help();
  cli.command('config', 'Show runtime configuration').action(() => {
    commandResult = runInspectConfigCommand(options);
  });
  cli
    .command('memory', 'Inspect review memory state')
    .option('--cwd <path>', 'Inspect review memory for a specific repository path')
    .option('--target <target>', 'Inspect a review target: worktree, staged, or branch')
    .option('--base-ref <ref>', 'Base branch ref to use for branch target inspection')
    .action((commandOptions) => {
      commandResult = runInspectMemoryCommand(commandOptions);
    });
  cli.command('runs', 'Inspect recent review runs').action(() => {
    commandResult = runInspectRunsCommand(options);
  });

  return {
    cli,
    getCommandResult() {
      return commandResult;
    },
  };
}

function buildInspectSubcommandHelpProgram(
  commandName: 'config' | 'memory' | 'runs',
): ReturnType<typeof cac> {
  const cli = cac(`openrev inspect ${commandName}`);

  cli.help();
  cli.usage('[options]');

  if (commandName === 'memory') {
    cli
      .option('--cwd <path>', 'Inspect review memory for a specific repository path')
      .option('--target <target>', 'Inspect a review target: worktree, staged, or branch')
      .option('--base-ref <ref>', 'Base branch ref to use for branch target inspection');
  }

  return cli;
}

function buildReviewSubcommandHelpProgram(): ReturnType<typeof cac> {
  const cli = cac('openrev review');

  cli
    .help()
    .option('--staged', 'Review staged changes from git diff --cached')
    .option('--worktree', 'Review unstaged tracked changes from git diff')
    .option('--committed', 'Review committed changes relative to a base ref')
    .option('--all', 'Review all tracked changes relative to a base ref')
    .option('--base <ref>', 'Base ref to use for committed or all review modes')
    .option('--format <format>', 'Render review output as text, json, or agent')
    .option('--cwd <path>', 'Run the review from a specific repository path')
    .option('--severity <level>', 'Minimum severity to display (critical, high, medium, low, nit)')
    .option(
      '--fail-on <level>',
      'Exit with code 1 when findings at this severity or above (default: high)',
    )
    .option('-q, --quiet', 'Suppress banner, spinner, and informational messages')
    .option('--verbose', 'Show additional diagnostic information before the review')
    .example('openrev review --staged')
    .example('openrev review --committed --base main')
    .example('openrev review --all --base origin/main --format json')
    .example('openrev review --worktree --format agent')
    .example('openrev review --staged --severity high')
    .example('openrev review --staged --fail-on critical');

  return cli;
}

function hasHelpFlag(args: string[]): boolean {
  return args.includes('--help') || args.includes('-h');
}

function isKnownTopLevelCommand(
  commandName: string | undefined,
): commandName is 'review' | 'serve' | 'inspect' | 'completion' {
  return (
    commandName === 'review' ||
    commandName === 'serve' ||
    commandName === 'inspect' ||
    commandName === 'completion'
  );
}

function isKnownInspectCommand(
  commandName: string | undefined,
): commandName is 'config' | 'memory' | 'runs' {
  return commandName === 'config' || commandName === 'memory' || commandName === 'runs';
}

function isKnownShell(shell: string | undefined): shell is 'bash' | 'zsh' | 'fish' {
  return shell === 'bash' || shell === 'zsh' || shell === 'fish';
}

function captureHelpOutput(render: () => void): string {
  const lines: string[] = [];
  const originalLog = console.log;

  console.log = (...values: unknown[]) => {
    lines.push(values.map(String).join(' '));
  };

  try {
    render();
  } finally {
    console.log = originalLog;
  }

  return joinLines(lines);
}

export async function runCli(
  args: string[],
  options: RunCliOptions = {},
): Promise<CliCommandResult> {
  const { cli, getCommandResult } = buildCliProgram(options);
  const reviewHelp = () =>
    captureHelpOutput(() => {
      buildReviewSubcommandHelpProgram().outputHelp();
    });

  try {
    if (args.length === 0) {
      return {
        exitCode: 1,
        stdout: captureHelpOutput(() => {
          cli.outputHelp();
        }),
        stderr: 'Missing command',
      };
    }

    const commandName = args[0];
    if (commandName && !commandName.startsWith('-') && !isKnownTopLevelCommand(commandName)) {
      return {
        exitCode: 1,
        stdout: captureHelpOutput(() => {
          cli.outputHelp();
        }),
        stderr: `Unknown command: ${commandName}`,
      };
    }

    if (hasHelpFlag(args)) {
      if (commandName === 'completion') {
        return {
          exitCode: 0,
          stdout:
            'Usage: openrev completion <bash|zsh|fish>\n\nPrint a shell completion script to stdout.',
          stderr: '',
        };
      }

      if (commandName === 'inspect') {
        const inspectCommandName = args[1];

        if (isKnownInspectCommand(inspectCommandName)) {
          return {
            exitCode: 0,
            stdout: captureHelpOutput(() => {
              buildInspectSubcommandHelpProgram(inspectCommandName).outputHelp();
            }),
            stderr: '',
          };
        }

        return {
          exitCode: 0,
          stdout: captureHelpOutput(() => {
            buildInspectProgram(options).cli.outputHelp();
          }),
          stderr: '',
        };
      }

      if (commandName === 'review') {
        return {
          exitCode: 0,
          stdout: reviewHelp(),
          stderr: '',
        };
      }

      return {
        exitCode: 0,
        stdout: captureHelpOutput(() => {
          cli.outputHelp();
        }),
        stderr: '',
      };
    }

    if (commandName === 'completion') {
      const shell = args[1];

      if (!shell || !isKnownShell(shell)) {
        return {
          exitCode: 1,
          stdout: '',
          stderr: shell
            ? `Unknown shell: ${shell}. Supported shells: bash, zsh, fish`
            : 'Usage: openrev completion <bash|zsh|fish>',
        };
      }

      const generators: Record<'bash' | 'zsh' | 'fish', () => string> = {
        bash: generateBashCompletion,
        zsh: generateZshCompletion,
        fish: generateFishCompletion,
      };

      return {
        exitCode: 0,
        stdout: generators[shell](),
        stderr: '',
      };
    }

    if (commandName === 'inspect') {
      const { cli: inspectCli, getCommandResult: getInspectCommandResult } =
        buildInspectProgram(options);
      const inspectCommandName = args[1];

      if (!inspectCommandName || inspectCommandName.startsWith('-')) {
        return {
          exitCode: 1,
          stdout: captureHelpOutput(() => {
            inspectCli.outputHelp();
          }),
          stderr: 'Missing command',
        };
      }

      if (!isKnownInspectCommand(inspectCommandName)) {
        return {
          exitCode: 1,
          stdout: captureHelpOutput(() => {
            inspectCli.outputHelp();
          }),
          stderr: `Unknown command: ${inspectCommandName}`,
        };
      }

      inspectCli.parse(['node', 'openrev inspect', ...args.slice(1)], { run: true });

      const inspectCommandResult = getInspectCommandResult();
      if (inspectCommandResult) {
        return await inspectCommandResult;
      }

      return {
        exitCode: 0,
        stdout: '',
        stderr: '',
      };
    }

    cli.parse(['node', 'openrev', ...args], { run: true });

    const commandResult = getCommandResult();
    if (commandResult) {
      return await commandResult;
    }

    return {
      exitCode: 0,
      stdout: '',
      stderr: '',
    };
  } catch (error) {
    if (isReviewUsageError(error)) {
      return {
        exitCode: 2,
        stdout: commandNameForHelp(args) === 'review' ? reviewHelp() : '',
        stderr: error.message,
      };
    }

    return {
      exitCode: 1,
      stdout: '',
      stderr: error instanceof Error ? error.message : String(error),
    };
  }
}

function commandNameForHelp(args: string[]): string | undefined {
  const commandName = args[0];

  return commandName && !commandName.startsWith('-') ? commandName : undefined;
}

function joinLines(lines: string[]): string {
  return lines.join('\n').trim();
}
