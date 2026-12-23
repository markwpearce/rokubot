import type { CommandModule } from 'yargs';
import { Parser } from 'yargs/helpers';
import { resolveConfig } from '../config';
import { printResult, printError } from '../output';
import type { GlobalArgs } from '../cli-types';
import { openConsoleSocket } from './console';

const DEVCMD_PORT = 8080;
const MAX_TIMEOUT_MS = 2 ** 31 - 1; // setTimeout fires straight away for anything longer

// stands in for the word `help`; real arguments can't contain a NUL
const HELP_WORD = 'help\0';

/**
 * yargs takes a last word of `help` as a request for its own usage text, before the command sees it,
 * so hide it to let `rokubot devcmd help` reach the device. `--help` still shows the usage.
 */
export function protectHelpWord(argv: string[]): string[] {
  if (Parser(argv, { boolean: ['json'] })._[0] !== 'devcmd') {
    return argv;
  }
  return argv.map((arg) => (arg === 'help' ? HELP_WORD : arg));
}

export interface DevCommandResult {
  sent: string;
  output: string;
  /** False if the timeout passed or the connection closed before the prompt came back, so `output` may be cut short */
  complete: boolean;
}

/** The prompt is a bare `>` on its own line; a `>` ending a line of output (e.g. a node tag) isn't one. */
function endsWithPrompt(text: string): boolean {
  return text === '>' || text.endsWith('\n>');
}

/**
 * Sends one command to the port 8080 developer console and reads until its prompt comes back.
 * Unlike the 8085 console this one always prompts, so there's no need to wait for it to go quiet.
 */
export function sendDevCommand(
  host: string,
  command: string,
  timeoutMs: number,
  port: number = DEVCMD_PORT,
): Promise<DevCommandResult> {
  if (!command.trim() || /[\r\n]/.test(command)) {
    return Promise.reject(new Error('The command must be a single, non-empty line'));
  }
  return new Promise((resolve, reject) => {
    const socket = openConsoleSocket(host, port);
    socket.setEncoding('utf8');
    let buffer = '';
    let commandSent = false;

    const finish = (complete: boolean) => {
      clearTimeout(timer);
      socket.destroy();
      if (!commandSent) {
        reject(new Error(`No prompt from the developer console at ${host}:${port}, so '${command}' wasn't sent`));
        return;
      }
      const output = endsWithPrompt(buffer) ? buffer.slice(0, -1) : buffer;
      resolve({ sent: command, output: output.trimEnd(), complete });
    };
    const timer = setTimeout(() => finish(false), timeoutMs);

    socket.on('data', (chunk) => {
      buffer += chunk;
      if (!endsWithPrompt(buffer)) {
        return;
      }
      if (commandSent) {
        finish(true);
      } else {
        commandSent = true;
        buffer = '';
        socket.write(`${command}\r\n`);
      }
    });
    // these close the connection instead of prompting again; for anything else the reply was cut off
    socket.on('close', () => finish(/^(exit|quit|q)$/.test(command.trim())));
    socket.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

interface DevcmdArgs extends GlobalArgs {
  cmd: string[];
  timeout: number;
}

export const devcmdCommand: CommandModule<GlobalArgs, DevcmdArgs> = {
  command: 'devcmd <cmd..>',
  describe:
    'Send one command to the developer console on port 8080 and return its output, e.g. `rokubot devcmd sgnodes all`. ' +
    '`rokubot devcmd help` lists the commands. Quote commands that have their own flags',
  builder: (yargs) =>
    yargs
      .positional('cmd', {
        type: 'string',
        array: true,
        demandOption: true,
        describe: 'The command and its arguments',
        coerce: (words: string[]) => words.map((word) => (word === HELP_WORD ? 'help' : word)),
      })
      .option('timeout', {
        type: 'number',
        default: 10000,
        describe: 'Max ms to wait for the full response before returning what arrived so far',
      }),
  handler: async (argv) => {
    try {
      if (!(argv.timeout >= 1 && argv.timeout <= MAX_TIMEOUT_MS)) {
        throw new Error(`Invalid --timeout '${argv.timeout}' - must be a number of ms from 1 to ${MAX_TIMEOUT_MS}`);
      }
      const config = resolveConfig(argv);
      const result = await sendDevCommand(config.host, argv.cmd.join(' '), argv.timeout, config.devcmdPort);
      printResult(result, argv.json, (r) => r.output);
      if (!result.complete) {
        console.error(
          'Warning: the output may be incomplete - the connection closed or --timeout passed before the prompt came back',
        );
      }
    } catch (error) {
      printError(error, argv.json);
      process.exitCode = 1;
    }
  },
};
