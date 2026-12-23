import type { CommandModule } from 'yargs';
import { RokuDeploy } from 'roku-deploy';
import { EcpClient } from '../ecp/client';
import { resolveHostConfig, type RokuHostConfig } from '../config';
import { printResult, printError } from '../output';
import type { GlobalArgs } from '../cli-types';
import { openConsoleSocket } from './console';
import {
  DEVELOPER_MODE_ADVICE,
  MOBILE_CONTROL_ADVICE,
  PERF_FEATURES,
  isBlocked,
  isMobileControlOff,
  isOsAtLeast,
  readDeviceStatus,
  type DeviceStatus,
  type PerfFeature,
} from '../device';

export interface DoctorCheck {
  id: 'ecp' | 'developer-mode' | 'mobile-control' | 'web-server' | 'password' | 'debug-console' | 'dev-console';
  name: string;
  /** `skip` means it couldn't be checked, because something it depends on failed. */
  status: 'ok' | 'fail' | 'skip';
  detail?: string;
  advice?: string;
}

export interface DoctorFeature extends PerfFeature {
  /** Whether the device's OS is new enough, or null if its version couldn't be read. */
  supported: boolean | null;
}

export interface DoctorReport {
  /** False if any check failed. An OS too old for a feature doesn't count. */
  ok: boolean;
  host: string;
  model?: string;
  osVersion?: string;
  checks: DoctorCheck[];
  features: DoctorFeature[];
}

const TIMEOUT_MS = 5000;

function message(error: unknown): string {
  return error instanceof Error ? error.message || error.name : String(error);
}

/** Connects and hangs up without sending anything. Resolves to what went wrong, or undefined if it connected. */
function connectError(host: string, port: number): Promise<string | undefined> {
  return new Promise((resolve) => {
    const socket = openConsoleSocket(host, port);
    const finish = (error?: string) => {
      socket.destroy();
      resolve(error);
    };
    socket.setTimeout(TIMEOUT_MS, () => finish('Timed out connecting'));
    socket.on('connect', () => finish());
    socket.on('error', (error) => finish(message(error)));
  });
}

async function checkPort(
  id: DoctorCheck['id'],
  label: string,
  host: string,
  port: number,
  flag: string,
): Promise<DoctorCheck> {
  const name = `${label} (${port})`;
  const error = await connectError(host, port);
  return error
    ? { id, name, status: 'fail', detail: error, advice: `It needs developer mode. If the device uses another port, set ${flag}` }
    : { id, name, status: 'ok' };
}

async function checkMobileControl(ecp: EcpClient, { ecpMode }: DeviceStatus): Promise<DoctorCheck> {
  const check = { id: 'mobile-control', name: 'Control by mobile apps' } as const;
  if (isMobileControlOff(ecpMode)) {
    return { ...check, status: 'fail', detail: ecpMode, advice: MOBILE_CONTROL_ADVICE };
  }
  try {
    // the setting can be missing from device-info, so confirm that a harmless query gets through
    await ecp.raw('GET', '/query/apps');
    return { ...check, status: 'ok', detail: ecpMode };
  } catch (error) {
    return { ...check, status: 'fail', detail: message(error), advice: isBlocked(error) ? MOBILE_CONTROL_ADVICE : undefined };
  }
}

async function checkEcp(config: RokuHostConfig): Promise<{ status: DeviceStatus; checks: DoctorCheck[] }> {
  const port = config.ecpPort ?? 8060;
  const ecp = new EcpClient({ host: config.host, port, timeoutMs: TIMEOUT_MS });
  const ecpCheck = { id: 'ecp', name: `ECP (${port})` } as const;
  const developerMode = { id: 'developer-mode', name: 'Developer mode' } as const;
  let status: DeviceStatus;
  try {
    status = await readDeviceStatus(ecp);
  } catch (error) {
    const detail = 'needs ECP';
    return {
      status: {},
      checks: [
        {
          ...ecpCheck,
          status: 'fail',
          detail: message(error),
          advice: 'Check the host, and that the device is on and on the same network. If it uses another port, set --ecp-port',
        },
        { ...developerMode, status: 'skip', detail },
        { id: 'mobile-control', name: 'Control by mobile apps', status: 'skip', detail },
      ],
    };
  }
  const developerModeCheck: DoctorCheck =
    status.developerMode === undefined
      ? { ...developerMode, status: 'skip', detail: "the device didn't report it" }
      : status.developerMode
        ? { ...developerMode, status: 'ok' }
        : { ...developerMode, status: 'fail', detail: 'off', advice: DEVELOPER_MODE_ADVICE };
  return { status, checks: [{ ...ecpCheck, status: 'ok' }, developerModeCheck, await checkMobileControl(ecp, status)] };
}

async function checkInstaller(config: RokuHostConfig): Promise<DoctorCheck[]> {
  const port = config.packagePort ?? 80;
  const server = await checkPort('web-server', 'Dev web server', config.host, port, '--package-port');
  const check = { id: 'password', name: 'Dev password' } as const;
  if (!config.password) {
    return [server, { ...check, status: 'fail', detail: 'not set', advice: 'Set it with --password or ROKU_PASSWORD' }];
  }
  if (server.status !== 'ok') {
    return [server, { ...check, status: 'skip', detail: 'needs the dev web server' }];
  }
  try {
    const valid = await new RokuDeploy().validateDeveloperPassword({
      device: { host: config.host },
      password: config.password,
      port,
      timeout: TIMEOUT_MS,
    });
    return [
      server,
      valid
        ? { ...check, status: 'ok' }
        : {
            ...check,
            status: 'fail',
            detail: 'rejected by the device',
            advice: 'Check --password/ROKU_PASSWORD. To set a new one, turn developer mode off and on again on the device',
          },
    ];
  } catch (error) {
    return [server, { ...check, status: 'fail', detail: message(error) }];
  }
}

/** Checks everything the debug and perf commands rely on, without changing anything on the device. */
export async function runDoctor(config: RokuHostConfig): Promise<DoctorReport> {
  const [ecp, installer, debugConsole, devConsole] = await Promise.all([
    checkEcp(config),
    checkInstaller(config),
    checkPort('debug-console', 'Debug console', config.host, config.consolePort ?? 8085, '--console-port'),
    checkPort('dev-console', 'Developer console', config.host, config.devcmdPort ?? 8080, '--devcmd-port'),
  ]);
  const checks = [...ecp.checks, ...installer, debugConsole, devConsole];
  const { model, osVersion } = ecp.status;
  return {
    ok: checks.every((check) => check.status !== 'fail'),
    host: config.host,
    model,
    osVersion,
    checks,
    features: PERF_FEATURES.map((feature) => ({ ...feature, supported: isOsAtLeast(osVersion, feature.minOs) ?? null })),
  };
}

function renderDoctor(report: DoctorReport): string {
  const lines = [`${report.model ?? 'Unknown model'} - Roku OS ${report.osVersion ?? 'unknown'} (${report.host})`, ''];
  for (const check of report.checks) {
    const status = check.status === 'fail' ? 'FAIL' : check.status;
    lines.push(`${status.padEnd(6)}${check.name}${check.detail ? `: ${check.detail}` : ''}`);
    if (check.advice) {
      lines.push(`      ${check.advice}`);
    }
  }
  lines.push('', 'Features on this OS');
  for (const { name, minOs, supported } of report.features) {
    lines.push(`${(supported === null ? '?' : supported ? 'yes' : 'no').padEnd(6)}${name} (${minOs}+)`);
  }
  return lines.join('\n');
}

export const doctorCommand: CommandModule<GlobalArgs, GlobalArgs> = {
  command: 'doctor',
  describe:
    'Check that the device is reachable and set up for the debug and perf commands, and which perf features its ' +
    'Roku OS has. Exits with an error if a check fails',
  handler: async (argv) => {
    try {
      const report = await runDoctor(resolveHostConfig(argv));
      printResult(report, argv.json, renderDoctor);
      if (!report.ok) {
        process.exitCode = 1;
      }
    } catch (error) {
      printError(error, argv.json);
      process.exitCode = 1;
    }
  },
};
