import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { resolveConfig } from '../../src/config';

describe('resolveConfig', () => {
  let cwd: string;
  const originalEnv = { ...process.env };

  beforeEach(() => {
    cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'rokubot-config-test-'));
    delete process.env.ROKU_HOST;
    delete process.env.ROKU_PASSWORD;
    delete process.env.ROKU_PACKAGE_PORT;
    delete process.env.ROKU_ECP_PORT;
    delete process.env.ROKU_CONSOLE_PORT;
    delete process.env.ROKU_DEVCMD_PORT;
  });

  afterEach(() => {
    fs.rmSync(cwd, { recursive: true, force: true });
    process.env = { ...originalEnv };
  });

  it('throws a helpful error when nothing is configured', () => {
    expect(() => resolveConfig({}, cwd)).toThrow(/Missing Roku host and password/);
  });

  it('falls back to rokubot.config.json in cwd', () => {
    fs.writeFileSync(path.join(cwd, 'rokubot.config.json'), JSON.stringify({ host: '10.0.0.5', password: 'file-pw' }));
    expect(resolveConfig({}, cwd)).toEqual({ host: '10.0.0.5', password: 'file-pw' });
  });

  it('env vars override the config file', () => {
    fs.writeFileSync(path.join(cwd, 'rokubot.config.json'), JSON.stringify({ host: '10.0.0.5', password: 'file-pw' }));
    process.env.ROKU_HOST = '10.0.0.9';
    process.env.ROKU_PASSWORD = 'env-pw';
    expect(resolveConfig({}, cwd)).toEqual({ host: '10.0.0.9', password: 'env-pw' });
  });

  it('CLI flag overrides override everything else', () => {
    process.env.ROKU_HOST = '10.0.0.9';
    process.env.ROKU_PASSWORD = 'env-pw';
    expect(resolveConfig({ host: '10.0.0.1', password: 'flag-pw' }, cwd)).toEqual({
      host: '10.0.0.1',
      password: 'flag-pw',
    });
  });

  it('partial overrides still require the missing piece from somewhere', () => {
    process.env.ROKU_HOST = '10.0.0.9';
    expect(() => resolveConfig({}, cwd)).toThrow(/Missing Roku password/);
  });

  describe('ports', () => {
    const device = { host: '10.0.0.1', password: 'pw' };

    it('are undefined when not configured', () => {
      const config = resolveConfig(device, cwd);
      expect([config.packagePort, config.ecpPort, config.consolePort, config.devcmdPort]).toEqual(Array(4).fill(undefined));
    });

    it('resolve flags > env vars > config file', () => {
      fs.writeFileSync(
        path.join(cwd, 'rokubot.config.json'),
        JSON.stringify({ packagePort: 1001, ecpPort: 1002, consolePort: 1003, devcmdPort: 1004 }),
      );
      process.env.ROKU_PACKAGE_PORT = '2001';
      process.env.ROKU_ECP_PORT = '2002';
      process.env.ROKU_DEVCMD_PORT = '2004';
      expect(resolveConfig({ ...device, packagePort: 3001 }, cwd)).toEqual({
        ...device,
        packagePort: 3001,
        ecpPort: 2002,
        consolePort: 1003,
        devcmdPort: 2004,
      });
    });

    it('treat an empty env var as unset', () => {
      process.env.ROKU_ECP_PORT = '';
      expect(resolveConfig(device, cwd).ecpPort).toBeUndefined();
    });

    it.each([null, '', ' '])('treat %j in the config file as unset', (ecpPort) => {
      fs.writeFileSync(path.join(cwd, 'rokubot.config.json'), JSON.stringify({ ecpPort }));
      expect(resolveConfig(device, cwd).ecpPort).toBeUndefined();
    });

    it('accept a numeric string in the config file', () => {
      fs.writeFileSync(path.join(cwd, 'rokubot.config.json'), JSON.stringify({ ecpPort: '9060' }));
      expect(resolveConfig(device, cwd).ecpPort).toBe(9060);
    });

    it.each([true, [9060], {}, 'abc'])('reject %j in the config file', (ecpPort) => {
      fs.writeFileSync(path.join(cwd, 'rokubot.config.json'), JSON.stringify({ ecpPort }));
      expect(() => resolveConfig(device, cwd)).toThrow(/Invalid ECP port/);
    });

    it.each([0, 65536, 80.5, NaN])('reject %s', (port) => {
      expect(() => resolveConfig({ ...device, ecpPort: port }, cwd)).toThrow(/Invalid ECP port/);
    });
  });
});
