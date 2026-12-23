import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { run } from '../../src/cli';

describe('skill init', () => {
  let tmp: string;

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rokubot-skill-test-'));
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('writes a template that covers the host, password and port settings', async () => {
    const out = path.join(tmp, 'SKILL.md');
    run(['skill', 'init', '--app-name', 'My Channel', '--out', out]);
    await vi.waitFor(() => expect(fs.existsSync(out)).toBe(true));
    const template = fs.readFileSync(out, 'utf8');
    expect(template).toContain('# My Channel');
    for (const setting of ['host', 'password', 'package-port', 'ecp-port', 'console-port', 'devcmd-port']) {
      expect(template).toContain(`\`--${setting}\``);
      expect(template).toContain(`\`ROKU_${setting.toUpperCase().replace('-', '_')}\``);
    }
  });
});
