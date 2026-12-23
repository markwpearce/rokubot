import * as fs from 'fs';
import * as path from 'path';
import * as dotenv from 'dotenv';

export interface RokuPorts {
  /** Dev installer (sideload/screenshot) port; defaults to 80 */
  packagePort?: number;
  /** ECP port; defaults to 8060 */
  ecpPort?: number;
  /** Debug console port; defaults to 8085 */
  consolePort?: number;
  /** Developer console (`devcmd`) port; defaults to 8080 */
  devcmdPort?: number;
}

export interface RokuConfig extends RokuPorts {
  host: string;
  password: string;
}

/** For commands that can do something useful without the dev password. */
export interface RokuHostConfig extends RokuPorts {
  host: string;
  password?: string;
}

export interface ConfigOverrides extends RokuPorts {
  host?: string;
  password?: string;
}

interface ConfigFileShape extends RokuPorts {
  host?: string;
  password?: string;
}

function readConfigFile(cwd: string): ConfigFileShape {
  const configPath = path.join(cwd, 'rokubot.config.json');
  if (!fs.existsSync(configPath)) {
    return {};
  }
  const raw = fs.readFileSync(configPath, 'utf8');
  return JSON.parse(raw) as ConfigFileShape;
}

function resolvePort(
  name: string,
  override: number | undefined,
  envValue: string | undefined,
  fileValue: unknown,
): number | undefined {
  // an empty env var (e.g. `ROKU_ECP_PORT=` in .env) or config file value counts as unset
  const fromFile = typeof fileValue === 'string' ? fileValue.trim() || undefined : fileValue;
  const value = override ?? (envValue?.trim() || undefined) ?? fromFile;
  if (value === undefined || value === null) {
    return undefined;
  }
  // the config file can hold any JSON type, and Number() would turn e.g. `true` into 1
  const port = typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid ${name} port '${value}' - must be a whole number from 1 to 65535`);
  }
  return port;
}

function resolve(overrides: ConfigOverrides, cwd: string, needsPassword: boolean): RokuHostConfig {
  dotenv.config({ path: path.join(cwd, '.env') });

  const fileConfig = readConfigFile(cwd);

  const host = overrides.host ?? process.env.ROKU_HOST ?? fileConfig.host;
  const password = overrides.password ?? process.env.ROKU_PASSWORD ?? fileConfig.password;

  if (!host || (needsPassword && !password)) {
    const missing = [!host && 'host', needsPassword && !password && 'password'].filter(Boolean).join(' and ');
    throw new Error(
      `Missing Roku ${missing}. Provide it via --host/--password, the ROKU_HOST/ROKU_PASSWORD ` +
        `environment variables, a .env file, or rokubot.config.json in the current directory.`,
    );
  }

  return {
    host,
    password,
    packagePort: resolvePort('package', overrides.packagePort, process.env.ROKU_PACKAGE_PORT, fileConfig.packagePort),
    ecpPort: resolvePort('ECP', overrides.ecpPort, process.env.ROKU_ECP_PORT, fileConfig.ecpPort),
    consolePort: resolvePort('console', overrides.consolePort, process.env.ROKU_CONSOLE_PORT, fileConfig.consolePort),
    devcmdPort: resolvePort('devcmd', overrides.devcmdPort, process.env.ROKU_DEVCMD_PORT, fileConfig.devcmdPort),
  };
}

/**
 * Resolution order: CLI flags > ROKU_* env vars > .env in cwd > rokubot.config.json in cwd.
 * dotenv.config() only sets vars that aren't already in process.env, so an already-exported
 * var naturally wins over .env without extra bookkeeping here.
 */
export function resolveConfig(overrides: ConfigOverrides = {}, cwd: string = process.cwd()): RokuConfig {
  return resolve(overrides, cwd, true) as RokuConfig;
}

/** Like resolveConfig(), but a missing password isn't an error. */
export function resolveHostConfig(overrides: ConfigOverrides = {}, cwd: string = process.cwd()): RokuHostConfig {
  return resolve(overrides, cwd, false);
}
