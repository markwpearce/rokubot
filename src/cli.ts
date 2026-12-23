#!/usr/bin/env node
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import { infoCommand } from './commands/info';
import { appsCommand } from './commands/apps';
import { activeAppCommand } from './commands/activeApp';
import { launchCommand } from './commands/launch';
import { pressCommand } from './commands/press';
import { textCommand } from './commands/text';
import { screenshotCommand } from './commands/screenshot';
import { consoleCommand } from './commands/console';
import { devcmdCommand, protectHelpWord } from './commands/devcmd';
import { debuggerStateCommand } from './commands/debuggerState';
import { interactiveCommand } from './commands/interactive';
import { sideloadCommand } from './commands/sideload';
import { ecpCommand } from './commands/ecp';
import { skillCommand } from './commands/skill';
import { texturesCommand } from './commands/textures';
import { perfCommand } from './commands/perf';
import { fpsCommand } from './commands/fps';
import { monitorCommand } from './commands/monitor';
import { doctorCommand } from './commands/doctor';

export function run(argv: string[] = hideBin(process.argv)): void {
  yargs(protectHelpWord(argv))
    .scriptName('rokubot')
    .usage('$0 <command>', 'Drive any Roku device via ECP - built for Roku developers and for AI agents')
    .option('host', { type: 'string', describe: 'IP address of the Roku (defaults to ROKU_HOST)' })
    .option('password', { type: 'string', describe: 'Roku dev password (defaults to ROKU_PASSWORD)' })
    .option('package-port', {
      type: 'number',
      requiresArg: true,
      describe: 'Dev installer port, used by sideload/screenshot/doctor (defaults to ROKU_PACKAGE_PORT, then 80)',
    })
    .option('ecp-port', {
      type: 'number',
      requiresArg: true,
      describe: 'ECP port (defaults to ROKU_ECP_PORT, then 8060)',
    })
    .option('console-port', {
      type: 'number',
      requiresArg: true,
      describe: 'Debug console port (defaults to ROKU_CONSOLE_PORT, then 8085)',
    })
    .option('devcmd-port', {
      type: 'number',
      requiresArg: true,
      describe: 'Developer console port, used by devcmd/doctor (defaults to ROKU_DEVCMD_PORT, then 8080)',
    })
    .option('json', { type: 'boolean', default: false, describe: 'Print machine-readable JSON output' })
    .command(doctorCommand)
    .command(infoCommand)
    .command(appsCommand)
    .command(activeAppCommand)
    .command(launchCommand)
    .command(pressCommand)
    .command(textCommand)
    .command(screenshotCommand)
    .command(consoleCommand)
    .command(devcmdCommand)
    .command(debuggerStateCommand)
    .command(interactiveCommand)
    .command(sideloadCommand)
    .command(texturesCommand)
    .command(perfCommand)
    .command(fpsCommand)
    .command(monitorCommand)
    .command(ecpCommand)
    .command(skillCommand)
    .demandCommand(1)
    .strict()
    .help()
    .parse();
}

if (require.main === module) {
  run();
}
