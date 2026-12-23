import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as net from 'net';
import { run } from '../../src/cli';
import { sendDevCommand } from '../../src/commands/devcmd';

const BANNER = "X00000000000 (Test Roku - 16.0.4.853)\r\n";

/** A fake port 8080 console: sends a banner and a bare `>` prompt, as seen on a Roku Ultra (OS 16.0.4). */
describe('devcmd', () => {
  let server: net.Server;
  let port: number;
  let received: string;
  let greeting: string[];
  let respond: (socket: net.Socket, command: string) => void;

  /** Writes chunks as separate packets, so the client sees them as separate reads. */
  async function writeChunks(socket: net.Socket, chunks: (string | Buffer)[], gapMs = 20): Promise<void> {
    for (const chunk of chunks) {
      socket.write(chunk);
      await new Promise((resolve) => setTimeout(resolve, gapMs));
    }
  }

  beforeEach(async () => {
    received = '';
    greeting = [BANNER, '>'];
    respond = (socket) => void socket.write('ok\r\n>');
    server = net.createServer((socket) => {
      socket.setNoDelay(true);
      socket.on('error', () => {});
      socket.on('data', (chunk) => {
        received += chunk.toString();
        respond(socket, chunk.toString().trim());
      });
      void writeChunks(socket, greeting);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as net.AddressInfo).port;
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    process.exitCode = undefined;
    await new Promise((resolve) => server.close(resolve));
  });

  const send = (command: string, timeoutMs = 2000) => sendDevCommand('127.0.0.1', command, timeoutMs, port);

  it('returns the reply without the banner or prompt', async () => {
    expect(await send('free')).toEqual({ sent: 'free', output: 'ok', complete: true });
    expect(received).toBe('free\r\n');
  });

  it('waits for the prompt through pauses longer than the 8085 quiet period', async () => {
    respond = (socket) => void writeChunks(socket, ['one\r\n', 'two\r\n', '>'], 600);
    expect(await send('sgnodes all', 5000)).toMatchObject({ output: 'one\r\ntwo', complete: true });
  });

  it("doesn't mistake a > at the end of a chunk of output for the prompt", async () => {
    respond = (socket) => void writeChunks(socket, ['<Group>', '\r\n  <Label/>', '\r\n</Group>\r\n', '>']);
    expect(await send('sgnodes all')).toMatchObject({ output: '<Group>\r\n  <Label/>\r\n</Group>', complete: true });
  });

  it('decodes a character split across packets', async () => {
    const bytes = Buffer.from('é\r\n>');
    respond = (socket) => void writeChunks(socket, [bytes.subarray(0, 1), bytes.subarray(1)]);
    expect((await send('plugins')).output).toBe('é');
  });

  it('handles a command that prints nothing', async () => {
    respond = (socket) => void socket.write('>');
    expect(await send('bsprof-pause')).toMatchObject({ output: '', complete: true });
  });

  it('treats the device closing the connection as the end of the reply', async () => {
    respond = (socket) => void socket.end('bye\r\n');
    expect(await send('quit')).toMatchObject({ output: 'bye', complete: true });
  });

  it('marks the reply incomplete if the connection closes during any other command', async () => {
    respond = (socket) => void socket.end('half a rep');
    expect(await send('sgnodes all')).toMatchObject({ output: 'half a rep', complete: false });
  });

  it('sends the command as given, including trailing spaces', async () => {
    await send('type hello ');
    expect(received).toBe('type hello \r\n');
  });

  it('returns partial output marked incomplete on timeout', async () => {
    respond = (socket) => void socket.write('partial\r\n');
    expect(await send('sgnodes all', 300)).toMatchObject({ output: 'partial', complete: false });
  });

  it("fails without sending anything if the prompt never appears", async () => {
    greeting = [BANNER];
    await expect(send('free', 300)).rejects.toThrow(/prompt/);
    expect(received).toBe('');
  });

  it.each(['', '  ', 'free\nplugins'])('rejects %j', async (command) => {
    await expect(send(command)).rejects.toThrow(/single, non-empty/);
  });

  describe('command', () => {
    const cli = (...args: string[]) =>
      run(['devcmd', ...args, '--host', '127.0.0.1', '--password', 'pw', '--devcmd-port', `${port}`]);

    it('joins unquoted words and uses --devcmd-port', async () => {
      const log = vi.spyOn(console, 'log').mockImplementation(() => {});
      cli('sgnodes', 'all', '--json');
      await vi.waitFor(() => expect(log).toHaveBeenCalled(), { timeout: 2000 });
      expect(received).toBe('sgnodes all\r\n');
      expect(JSON.parse(log.mock.calls[0][0])).toEqual({ sent: 'sgnodes all', output: 'ok', complete: true });
    });

    it('warns on stderr when the reply is incomplete', async () => {
      respond = (socket) => void socket.write('partial\r\n');
      const log = vi.spyOn(console, 'log').mockImplementation(() => {});
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      cli('free', '--timeout', '300');
      await vi.waitFor(() => expect(error).toHaveBeenCalled(), { timeout: 2000 });
      expect(log).toHaveBeenCalledWith('partial');
      expect(error.mock.calls[0][0]).toMatch(/incomplete/);
    });

    it.each(['help', 'type help'])('sends the words `%s` to the device', async (command) => {
      const log = vi.spyOn(console, 'log').mockImplementation(() => {});
      cli(...command.split(' '));
      await vi.waitFor(() => expect(log).toHaveBeenCalledWith('ok'), { timeout: 2000 });
      expect(received).toBe(`${command}\r\n`);
    });

    it('still shows usage for --help', () => {
      const log = vi.spyOn(console, 'log').mockImplementation(() => {});
      expect(() => cli('free', '--help')).toThrow(/process\.exit/);
      expect(log.mock.calls.flat().join('')).toContain('rokubot devcmd <cmd..>');
    });

    it.each(['abc', '0', 'Infinity', '2147483648'])('rejects --timeout %s', async (timeout) => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      cli('free', '--timeout', timeout);
      await vi.waitFor(() => expect(error).toHaveBeenCalled(), { timeout: 2000 });
      expect(error.mock.calls[0][0]).toMatch(/Invalid --timeout/);
      expect(process.exitCode).toBe(1);
      expect(received).toBe('');
    });
  });
});
