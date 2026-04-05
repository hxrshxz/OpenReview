import { cac } from 'cac';

import type { Env } from '../config/env.js';
import { type StartServerRuntimeOptions } from '../http/server.js';
import type { ReviewEngine } from '../review/review-engine.js';
import type { ReviewStateStore } from '../storage/sqlite.js';
import { runInspectConfigCommand } from './commands/inspect/config.js';
import { runInspectMemoryCommand } from './commands/inspect/memory.js';
import { runInspectRunsCommand } from './commands/inspect/runs.js';
import { runReviewCommand, type CliCommandResult } from './commands/review.js';
import { runServeCommand } from './commands/serve.js';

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
  const cli = cac('openreview');
  let commandResult: Promise<CliCommandResult> | undefined;

  cli.help();
  cli.version('0.1.0');

  cli
    .command('review', 'Run a local review against repository changes')
    .option('--staged', 'Review staged changes')
    .option('--worktree', 'Review unstaged worktree changes')
    .option('--branch <ref>', 'Review changes against a base branch ref')
    .option('--cwd <path>', 'Run the review from a specific repository path')
    .action((commandOptions) => {
      commandResult = runReviewCommand(commandOptions, options);
    });

  cli
    .command('serve', 'Start the OpenReview server')
    .action(() => {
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
  const cli = cac('openreview inspect');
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

function buildInspectSubcommandHelpProgram(commandName: 'config' | 'memory' | 'runs'): ReturnType<typeof cac> {
  const cli = cac(`openreview inspect ${commandName}`);

  cli.help();

  if (commandName === 'memory') {
    cli
      .option('--cwd <path>', 'Inspect review memory for a specific repository path')
      .option('--target <target>', 'Inspect a review target: worktree, staged, or branch')
      .option('--base-ref <ref>', 'Base branch ref to use for branch target inspection');
  }

  return cli;
}

function buildReviewSubcommandHelpProgram(): ReturnType<typeof cac> {
  const cli = cac('openreview review');

  cli
    .help()
    .option('--staged', 'Review staged changes')
    .option('--worktree', 'Review unstaged worktree changes')
    .option('--branch <ref>', 'Review changes against a base branch ref')
    .option('--cwd <path>', 'Run the review from a specific repository path');

  return cli;
}

function hasHelpFlag(args: string[]): boolean {
  return args.includes('--help') || args.includes('-h');
}

function isKnownTopLevelCommand(commandName: string | undefined): commandName is 'review' | 'serve' | 'inspect' {
  return commandName === 'review' || commandName === 'serve' || commandName === 'inspect';
}

function isKnownInspectCommand(commandName: string | undefined): commandName is 'config' | 'memory' | 'runs' {
  return commandName === 'config' || commandName === 'memory' || commandName === 'runs';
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

export async function runCli(args: string[], options: RunCliOptions = {}): Promise<CliCommandResult> {
  const { cli, getCommandResult } = buildCliProgram(options);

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
          stdout: captureHelpOutput(() => {
            buildReviewSubcommandHelpProgram().outputHelp();
          }),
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

    if (commandName === 'inspect') {
      const { cli: inspectCli, getCommandResult: getInspectCommandResult } = buildInspectProgram(options);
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

      inspectCli.parse(['node', 'openreview inspect', ...args.slice(1)], { run: true });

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

    cli.parse(['node', 'openreview', ...args], { run: true });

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
    return {
      exitCode: 1,
      stdout: '',
      stderr: error instanceof Error ? error.message : String(error),
    };
  }
}

function joinLines(lines: string[]): string {
  return lines.join('\n').trim();
}
