import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as http from 'http';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';
import { run } from '../../src/cli';

function listen(server: net.Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve((server.address() as net.AddressInfo).port));
  });
}

/** Runs real CLI commands against fake installer/ECP/console servers on non-standard ports. */
describe('custom ports', () => {
  let tmp: string;
  let servers: net.Server[];
  let ports: string[];
  let installerRequests: string[];
  let ecpRequests: string[];
  let consoleInput: string;
  let log: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rokubot-ports-test-'));
    installerRequests = [];
    ecpRequests = [];
    consoleInput = '';
    const installer = http.createServer((req, res) => {
      installerRequests.push(`${req.method} ${req.url}`);
      req.resume();
      req.on('end', () => {
        if (req.url?.startsWith('/pkgs/')) {
          res.end('fake-image');
        } else if (req.url === '/plugin_inspect') {
          res.end('<img src="pkgs/dev.jpg?time=1">');
        } else {
          res.end('Install Success.');
        }
      });
    });
    const ecp = http.createServer((req, res) => {
      ecpRequests.push(`${req.method} ${req.url}`);
      res.end('<device-info><model-number>4800X</model-number></device-info>');
    });
    const debugConsole = net.createServer((socket) => {
      socket.on('error', () => {});
      socket.on('data', (chunk) => {
        consoleInput += chunk.toString();
        socket.write('Brightscript Debugger> ');
      });
    });
    servers = [installer, ecp, debugConsole];
    const [packagePort, ecpPort, consolePort] = await Promise.all(servers.map(listen));
    ports = ['--package-port', `${packagePort}`, '--ecp-port', `${ecpPort}`, '--console-port', `${consolePort}`];
    log = vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    process.exitCode = undefined;
    await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))));
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  async function rokubot(...args: string[]): Promise<void> {
    run([...args, '--host', '127.0.0.1', '--password', 'pw', '--json', ...ports]);
    await vi.waitFor(() => expect(log).toHaveBeenCalled(), { timeout: 4000 });
    expect(process.exitCode).toBeUndefined();
  }

  it('sideload uses --package-port', async () => {
    const zip = path.join(tmp, 'app.zip');
    fs.writeFileSync(zip, 'fake-zip');
    await rokubot('sideload', zip);
    expect(installerRequests).toContain('POST /plugin_install');
  });

  it('screenshot uses --package-port', async () => {
    await rokubot('screenshot', '--dir', tmp);
    expect(installerRequests).toContain('GET /pkgs/dev.jpg?time=1');
  });

  it.each([
    [['press', 'up'], 'POST /keypress/up'],
    [['text', 'a'], 'POST /keypress/Lit_a'],
    [['launch', 'dev'], 'POST /launch/dev'],
    [['info'], 'GET /query/device-info'],
  ])('%j uses --ecp-port', async (args, expected) => {
    await rokubot(...args);
    expect(ecpRequests.map((r) => r.toLowerCase())).toContain(expected.toLowerCase());
  });

  it.each(['--package-port', '--ecp-port', '--console-port', '--devcmd-port'])('%s without a value is an error', (flag) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    // vitest makes process.exit throw, which is how yargs reports a usage error
    expect(() => run(['apps', '--host', '127.0.0.1', '--password', 'pw', flag])).toThrow(/process\.exit/);
    expect(error.mock.calls.flat().join('\n')).toContain(`Not enough arguments following: ${flag.slice(2)}`);
  });

  it('console --send uses --console-port', async () => {
    await rokubot('console', '--send', 'print 1');
    expect(consoleInput).toBe('print 1\r\n');
  });

  it('debugger-state uses --console-port', async () => {
    await rokubot('debugger-state');
    expect(log.mock.calls.flat().join('')).toMatch(/"pausedAtBreakpoint":\s*true/);
  });
});
