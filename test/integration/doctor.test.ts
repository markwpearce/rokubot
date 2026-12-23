import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as http from 'http';
import * as net from 'net';
import { run } from '../../src/cli';
import { runDoctor, type DoctorReport } from '../../src/commands/doctor';
import { PerfAdvisor } from '../../src/device';
import { EcpClient } from '../../src/ecp/client';

const HOST = '127.0.0.1';

function listen(server: net.Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, HOST, () => resolve((server.address() as net.AddressInfo).port));
  });
}

/** `doctor`, and the advice perf commands take from the same checks, against fake device servers. */
describe('device checks', () => {
  let servers: net.Server[];
  let ports: { packagePort: number; ecpPort: number; consolePort: number; devcmdPort: number };
  let device: { ecpMode: string; developer: boolean; os: string; perfStatus: number; perfBody?: string; cutOff?: boolean };
  let ecpRequests: string[];
  let consoleInput: string;
  let log: ReturnType<typeof vi.spyOn>;
  let error: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    device = { ecpMode: 'enabled', developer: true, os: '15.3.4', perfStatus: 200 };
    ecpRequests = [];
    consoleInput = '';
    const installer = http.createServer((req, res) => {
      // a digest challenge, then accept only the right password's user name + response pair
      if (!req.headers.authorization) {
        res.writeHead(401, { 'WWW-Authenticate': 'Digest realm="rokudev", nonce="1", qop="auth"' });
      } else if (device.developer && acceptPassword) {
        res.writeHead(200);
      } else {
        res.writeHead(401);
      }
      res.end();
    });
    const ecp = http.createServer((req, res) => {
      ecpRequests.push(`${req.method} ${req.url}`);
      if (device.cutOff) {
        res.writeHead(200, { 'Content-Length': 1000 });
        res.write('<device-info>', () => res.destroy());
      } else if (device.ecpMode === 'disabled' || (device.ecpMode === 'limited' && req.url !== '/query/device-info')) {
        res.writeHead(403, { Server: 'Roku/15.3.4' });
        res.end('ECP command not allowed in Limited mode.');
      } else if (req.url === '/query/device-info') {
        res.end(
          `<device-info><friendly-model-name>Roku Ultra</friendly-model-name><software-version>${device.os}</software-version>` +
            `<developer-enabled>${device.developer}</developer-enabled><ecp-setting-mode>${device.ecpMode}</ecp-setting-mode></device-info>`,
        );
      } else if (req.url === '/query/apps') {
        res.end('<apps></apps>');
      } else {
        res.statusCode = device.perfStatus;
        res.end(device.perfBody ?? (device.perfStatus === 200 ? '<x><fps>60</fps><status>OK</status></x>' : 'nope'));
      }
    });
    const makeConsole = () =>
      net.createServer((socket) => {
        socket.on('error', () => {});
        socket.on('data', (chunk) => (consoleInput += chunk.toString()));
      });
    servers = [installer, ecp, makeConsole(), makeConsole()];
    const [packagePort, ecpPort, consolePort, devcmdPort] = await Promise.all(servers.map(listen));
    ports = { packagePort: packagePort!, ecpPort: ecpPort!, consolePort: consolePort!, devcmdPort: devcmdPort! };
    acceptPassword = true;
    log = vi.spyOn(console, 'log').mockImplementation(() => {});
    error = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  let acceptPassword: boolean;

  afterEach(async () => {
    vi.restoreAllMocks();
    process.exitCode = undefined;
    await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))));
  });

  const doctor = (password: string | undefined = 'pw') => runDoctor({ host: HOST, password, ...ports });
  const statuses = (report: DoctorReport) => Object.fromEntries(report.checks.map((check) => [check.id, check.status]));
  const find = (report: DoctorReport, id: string) => report.checks.find((check) => check.id === id);

  async function rokubot(...args: string[]): Promise<void> {
    run([
      ...args,
      '--host', HOST, '--password', 'pw',
      '--package-port', `${ports.packagePort}`, '--ecp-port', `${ports.ecpPort}`,
      '--console-port', `${ports.consolePort}`, '--devcmd-port', `${ports.devcmdPort}`,
    ]);
    await vi.waitFor(() => expect(log.mock.calls.length + error.mock.calls.length).toBeGreaterThan(0), { timeout: 4000 });
  }

  it('passes everything on a device that is set up, without sending anything to the consoles', async () => {
    const report = await doctor();
    expect(report).toMatchObject({ ok: true, model: 'Roku Ultra', osVersion: '15.3.4' });
    expect(new Set(Object.values(statuses(report)))).toEqual(new Set(['ok']));
    expect(report.features.every((feature) => feature.supported)).toBe(true);
    expect(ecpRequests).toEqual(['GET /query/device-info', 'GET /query/apps']);
    expect(consoleInput).toBe('');
  });

  it('reports limited "Control by mobile apps" with how to enable it', async () => {
    device.ecpMode = 'limited';
    const report = await doctor();
    expect(report.ok).toBe(false);
    expect(find(report, 'mobile-control')).toMatchObject({
      status: 'fail',
      detail: 'limited',
      advice: expect.stringContaining('Control by mobile apps'),
    });
  });

  it('treats a blocked device-info as reachable but disabled', async () => {
    device.ecpMode = 'disabled';
    const report = await doctor();
    expect(statuses(report)).toMatchObject({ ecp: 'ok', 'developer-mode': 'skip', 'mobile-control': 'fail' });
    expect(report.features.every((feature) => feature.supported === null)).toBe(true);
  });

  it('reports a rejected password and developer mode being off', async () => {
    acceptPassword = false;
    device.developer = false;
    const report = await doctor();
    expect(statuses(report)).toMatchObject({ 'developer-mode': 'fail', 'web-server': 'ok', password: 'fail' });
    expect(find(report, 'password')?.detail).toBe('rejected by the device');
  });

  it('reports a missing password but still runs the other checks', async () => {
    const report = await runDoctor({ host: HOST, ...ports });
    expect(find(report, 'password')).toMatchObject({ status: 'fail', detail: 'not set' });
    expect(statuses(report)).toMatchObject({ ecp: 'ok', 'debug-console': 'ok' });
  });

  it('reports closed ports, and skips what depends on them', async () => {
    const closed = net.createServer();
    const port = await listen(closed);
    await new Promise((resolve) => closed.close(resolve));
    ports = { packagePort: port, ecpPort: port, consolePort: port, devcmdPort: port };
    expect(statuses(await doctor())).toEqual({
      ecp: 'fail',
      'developer-mode': 'skip',
      'mobile-control': 'skip',
      'web-server': 'fail',
      password: 'skip',
      'debug-console': 'fail',
      'dev-console': 'fail',
    });
  });

  it("doesn't fail for features the OS is too old for", async () => {
    device.os = '12.5.0';
    const report = await doctor();
    expect(report.ok).toBe(true);
    expect(report.features.map((feature) => feature.supported)).toEqual([true, true, false, false, false]);
  });

  it('prints the same checks as text and as --json, and sets the exit code on a failure', async () => {
    await rokubot('doctor');
    expect(log.mock.calls.flat().join('\n')).toMatch(/Roku Ultra - Roku OS 15\.3\.4[\s\S]*ok {4}Dev password[\s\S]*yes {3}Graphics frame rate/);
    expect(process.exitCode).toBeUndefined();

    device.ecpMode = 'limited';
    log.mockClear();
    await rokubot('doctor', '--json');
    const report = JSON.parse(log.mock.calls.flat().join(''));
    expect(report).toMatchObject({ ok: false, features: expect.any(Array) });
    expect(find(report, 'mobile-control')?.status).toBe('fail');
    expect(process.exitCode).toBe(1);
  });

  it.each([['perf'], ['fps'], ['textures']])('%s explains a blocked query', async (command) => {
    device.ecpMode = 'limited';
    await rokubot(command, '--json');
    expect(JSON.parse(error.mock.calls.flat().join('')).error).toMatch(
      /status 403: ECP command not allowed in Limited mode\. "Control by mobile apps" is limited\. Enable Settings/,
    );
    expect(process.exitCode).toBe(1);
  });

  it('fps explains an OS that is too old', async () => {
    device.os = '11.5.0';
    device.perfStatus = 404;
    await rokubot('fps');
    expect(error.mock.calls.flat().join('')).toMatch(/status 404: nope\. Graphics frame rate needs Roku OS 12\.0\+/);
  });

  it('textures explains a FAILED status in a 200 reply', async () => {
    device.developer = false;
    device.perfBody = '<r2d2-bitmaps><status>FAILED</status></r2d2-bitmaps>';
    await rokubot('textures');
    expect(error.mock.calls.flat().join('')).toMatch(/returned status FAILED.*Developer mode is off/);
  });

  it('fails when a reply is cut off', async () => {
    device.cutOff = true;
    await rokubot('doctor', '--json');
    const report = JSON.parse(log.mock.calls.flat().join(''));
    expect(find(report, 'ecp')).toMatchObject({ status: 'fail', detail: expect.stringContaining('cut off') });
    expect(process.exitCode).toBe(1);
  });

  describe('in a long run', () => {
    let ecp: EcpClient;
    let advisor: PerfAdvisor;
    const query = () => advisor.run(() => ecp.getGraphicsFrameRate());

    beforeEach(() => {
      ecp = new EcpClient({ host: HOST, port: ports.ecpPort });
      advisor = new PerfAdvisor(ecp);
    });

    it('stops giving advice once the setting is fixed', async () => {
      device.ecpMode = 'limited';
      await expect(query()).rejects.toThrow(/is limited/);
      device.ecpMode = 'enabled';
      await query();
      device.perfStatus = 500;
      await expect(query()).rejects.toThrow(/status 500: nope$/);
    });

    it('tries the lookup again if it failed', async () => {
      device.ecpMode = 'limited';
      vi.spyOn(ecp, 'raw').mockRejectedValueOnce(new Error('Timed out'));
      await expect(query()).rejects.toThrow(/Limited mode\.$/);
      await expect(query()).rejects.toThrow(/is limited/);
    });

    it('reads the settings again after a while', async () => {
      device.perfStatus = 500;
      await expect(query()).rejects.toThrow(/nope$/);
      device.developer = false;
      const now = Date.now();
      vi.spyOn(Date, 'now').mockReturnValue(now + 60_000);
      await expect(query()).rejects.toThrow(/Developer mode is off/);
    });
  });

  it("leaves the error alone when the settings don't explain it", async () => {
    device.perfStatus = 500;
    await rokubot('fps', '--json');
    expect(JSON.parse(error.mock.calls.flat().join('')).error).toMatch(/status 500: nope$/);
  });

  it('makes no extra requests when a query works', async () => {
    await rokubot('fps');
    expect(ecpRequests).toEqual(['GET /query/graphics-frame-rate']);
  });

  it('monitor looks up the cause once, and shows it once in the table', async () => {
    device.ecpMode = 'limited';
    await rokubot('monitor', '--duration', '0.35', '--interval', '0.1');
    const output = () => log.mock.calls.flat().join('\n');
    await vi.waitFor(() => expect(ecpRequests.filter((r) => r.endsWith('/fps') || r.includes('frame-rate')).length).toBeGreaterThan(1));
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(ecpRequests.filter((request) => request.endsWith('device-info'))).toHaveLength(1);
    expect(output().match(/"Control by mobile apps" is limited/g)).toHaveLength(1);
    expect(output()).toContain('(3 failed)');
  });

  it('monitor --csv puts the advice in the errors column', async () => {
    device.ecpMode = 'limited';
    await rokubot('monitor', '--duration', '0.05', '--interval', '0.1', '--csv');
    await vi.waitFor(() => expect(log.mock.calls).toHaveLength(2));
    expect(log.mock.calls[1]![0]).toMatch(/fps: .*; ""Control by mobile apps"" is limited/);
  });

  it('monitor --json gives the advice with each failed sample', async () => {
    device.ecpMode = 'limited';
    await rokubot('monitor', '--duration', '0.05', '--interval', '0.1', '--json');
    await vi.waitFor(() => expect(log.mock.calls.flat().join('')).toContain('"summary"'));
    const sample = JSON.parse(log.mock.calls[0]![0] as string);
    expect(sample.errors).toHaveLength(3);
    expect(sample.advice).toEqual([expect.stringContaining('"Control by mobile apps" is limited')]);
  });
});
