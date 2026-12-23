import { EcpClient, EcpQueryError } from './ecp/client';
import { field } from './ecp/xml';

/** The parts of `query/device-info` that decide which debug and perf features work. */
export interface DeviceStatus {
  model?: string;
  osVersion?: string;
  developerMode?: boolean;
  /** "Control by mobile apps": `enabled`, `permissive`, `limited` or `disabled`. */
  ecpMode?: string;
}

export interface PerfFeature {
  name: string;
  minOs: string;
}

export const GRAPHICS_FRAME_RATE: PerfFeature = { name: 'Graphics frame rate', minOs: '12.0' };

export const PERF_FEATURES: PerfFeature[] = [
  GRAPHICS_FRAME_RATE,
  { name: 'Launch beacons', minOs: '12.0' },
  { name: 'App object counts', minOs: '13.0' },
  { name: 'Perfetto tracing', minOs: '15.1' },
  { name: 'chanperf proc-stat', minOs: '15.2' },
];

export const MOBILE_CONTROL_ADVICE =
  'Enable Settings > System > Advanced system settings > Control by mobile apps';
export const DEVELOPER_MODE_ADVICE =
  'Enable developer mode: on the remote press Home 3 times, Up 2 times, then Right, Left, Right, Left, Right';

/** True if the device turned the request down, which is how it answers when "Control by mobile apps" blocks it. */
export function isBlocked(error: unknown): boolean {
  return error instanceof EcpQueryError && (error.statusCode === 401 || error.statusCode === 403);
}

export function isMobileControlOff(ecpMode: string | undefined): boolean {
  return ecpMode === 'limited' || ecpMode === 'disabled';
}

/** Undefined if either version can't be read. */
export function isOsAtLeast(osVersion: string | undefined, minOs: string): boolean | undefined {
  const parse = (version: string | undefined) => version?.match(/^(\d+)(?:\.(\d+))?/)?.slice(1).map((part) => Number(part ?? 0));
  const actual = parse(osVersion);
  const min = parse(minOs);
  if (!actual || !min) {
    return undefined;
  }
  return actual[0] !== min[0] ? actual[0]! > min[0]! : actual[1]! >= min[1]!;
}

export async function readDeviceStatus(ecp: EcpClient): Promise<DeviceStatus> {
  let xml: string;
  try {
    xml = await ecp.raw('GET', '/query/device-info');
  } catch (error) {
    if (isBlocked(error)) {
      // only the `disabled` mode blocks device-info itself
      return { ecpMode: 'disabled' };
    }
    throw error;
  }
  if (!xml.includes('<device-info')) {
    throw new Error('Unexpected response from query/device-info (no <device-info> element)');
  }
  const developerEnabled = field(xml, 'developer-enabled');
  return {
    model: field(xml, 'friendly-model-name') || field(xml, 'model-name') || field(xml, 'model-number') || undefined,
    osVersion: field(xml, 'software-version') || undefined,
    developerMode: developerEnabled ? developerEnabled === 'true' : undefined,
    ecpMode: field(xml, 'ecp-setting-mode')?.toLowerCase() || undefined,
  };
}

/** Why a perf query would fail on this device and how to fix it, or undefined if nothing looks wrong. */
export function adviceFor(status: DeviceStatus, feature?: PerfFeature): string | undefined {
  if (isMobileControlOff(status.ecpMode)) {
    return `"Control by mobile apps" is ${status.ecpMode}. ${MOBILE_CONTROL_ADVICE}`;
  }
  if (status.developerMode === false) {
    return `Developer mode is off. ${DEVELOPER_MODE_ADVICE}`;
  }
  if (feature && isOsAtLeast(status.osVersion, feature.minOs) === false) {
    return `${feature.name} needs Roku OS ${feature.minOs}+, and this device has ${status.osVersion}`;
  }
  return undefined;
}

const STATUS_MAX_AGE_MS = 10_000;

/**
 * Explains failed perf queries. The device's settings are only read after a query has failed, so
 * working runs make no extra requests, and are kept for a while so a failing --watch doesn't read
 * them for every sample.
 */
export class PerfAdvisor {
  private status?: Promise<DeviceStatus | undefined>;
  private readAt = 0;

  constructor(private readonly ecp: EcpClient) {}

  async advise(error: unknown, feature?: PerfFeature): Promise<string | undefined> {
    // a device that never answered won't answer device-info either
    if (!(error instanceof EcpQueryError)) {
      return undefined;
    }
    if (!this.status || Date.now() - this.readAt > STATUS_MAX_AGE_MS) {
      this.readAt = Date.now();
      this.status = readDeviceStatus(this.ecp).catch(() => {
        this.forget();
        return undefined;
      });
    }
    const status = await this.status;
    return status && adviceFor(status, feature);
  }

  /** Call when queries work, since whatever was wrong before may have been fixed. */
  forget(): void {
    this.status = undefined;
  }

  /** Runs a query, adding any advice to the error if it fails. */
  async run<T>(query: () => Promise<T>, feature?: PerfFeature): Promise<T> {
    try {
      const result = await query();
      this.forget();
      return result;
    } catch (error) {
      const advice = await this.advise(error, feature);
      if (!advice) {
        throw error;
      }
      const { message, statusCode } = error as EcpQueryError;
      throw new EcpQueryError(`${message.trimEnd().replace(/\.$/, '')}. ${advice}`, statusCode);
    }
  }
}
