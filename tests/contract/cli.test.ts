import { afterEach, describe, expect, it } from 'bun:test';
import { join } from 'node:path';
import {
  DROP_BIN,
  freePort,
  makeTempDir,
  removeTempDir,
  runCli,
  startDrop,
  type RunningDrop,
} from './harness.ts';
import { buildDropCommand, DURATIONS } from '../../site/drop-command.ts';

const HELP_TEXT = `
Drop - share a file over your Wi-Fi with a link and a QR code

Usage:
  drop <file|folder> [options]    Share a file (folders are sent as .tar)
  drop receive [options]          Open a page where others can upload to you

Options:
  -t, --time <duration>   How long the link works (default: 5m)
                          Formats: 90s, 5m, 1h, or seconds (300)
  -p, --port <number>     Port to listen on (default: 8080, or 80 with -a)
  -a, --alias <name>      Also publish <name>.local over mDNS
      --host <ip|iface>   Address to put in the link, e.g. 192.168.1.20 or en0
                          (use it when a VPN or second adapter is picked)
      --max-upload <size> Largest upload drop receive accepts (default: 1gb)
  -f, --file <path>       Same as passing the path directly
  -v, --version           Print the version
  -h, --help              Show this help

While running, press q or Ctrl-C to stop the link at once.

Examples:
  drop ./report.pdf
  drop ./photos -t 30m
  drop video.mp4 --host en0
  drop receive -t 10m --max-upload 2gb

`;

describe.skipIf(!DROP_BIN)('drop binary cli', () => {
  let dir: string;
  let filePath: string;
  let running: RunningDrop[] = [];

  afterEach(async () => {
    for (const drop of running) {
      if (!drop.exited()) await drop.stop('SIGKILL').catch(() => 0);
    }
    running = [];
    if (dir) await removeTempDir(dir);
  });

  async function fixture(): Promise<string> {
    dir = await makeTempDir();
    filePath = join(dir, 'hello.txt');
    await Bun.write(filePath, 'hello world\n');
    return filePath;
  }

  it('prints the exact help text for --help and -h', async () => {
    for (const flag of ['--help', '-h']) {
      const result = await runCli([flag]);
      expect(result.exitCode).toBe(0);
      expect(result.stderr).toBe('');
      expect(result.stdout).toBe(HELP_TEXT);
    }
  });

  it('prints help for receive --help', async () => {
    const result = await runCli(['receive', '--help']);
    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toBe(HELP_TEXT);
  });

  async function expectedVersionOutput(): Promise<string> {
    const pkg = await Bun.file(new URL('../../package.json', import.meta.url)).json() as {
      version: string;
    };
    return `${pkg.version}\n`;
  }

  it('prints the exact version for --version and -v', async () => {
    const expected = await expectedVersionOutput();
    for (const flag of ['--version', '-v']) {
      const result = await runCli([flag]);
      expect(result.exitCode).toBe(0);
      expect(result.stderr).toBe('');
      expect(result.stdout).toBe(expected);
    }
  });

  it('prints the version instead of starting a share', async () => {
    await fixture();
    const result = await runCli(['-v', filePath]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe(await expectedVersionOutput());
    expect(result.stderr).toBe('');
  });

  it('rejects missing and unknown arguments with exit 1', async () => {
    const unknownBogus = `Unknown option '--bogus'. To specify a positional argument starting `
      + `with a '-', place it at the end of the command after '--', as in '-- "--bogus"`;
    const cases: { args: string[]; message: string }[] = [
      { args: [], message: 'Missing file. Usage: drop <file> [-t 10m]' },
      { args: ['--bogus'], message: unknownBogus },
      { args: ['--help', '--bogus'], message: unknownBogus },
      { args: ['-f'], message: `Option '-f, --file <value>' argument missing` },
      { args: ['--time'], message: `Option '-t, --time <value>' argument missing` },
    ];
    for (const { args, message } of cases) {
      const result = await runCli(args);
      expect(result.exitCode).toBe(1);
      expect(result.stdout).toBe('');
      expect(result.stderr).toBe(
        `Failed to parse arguments: ${message}\n\nRun with -h or --help for usage information.\n`,
      );
    }
  });

  it('rejects a missing file with the stat error and exit 1', async () => {
    dir = await makeTempDir();
    const missing = join(dir, 'no-such-file.txt');
    const result = await runCli([missing]);
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe(
      `Cannot read ${missing}: ENOENT: no such file or directory, stat '${missing}'\n\n`
      + 'Run with -h or --help for usage information.\n',
    );
  });

  it('rejects invalid time, port, size, and extra files', async () => {
    await fixture();
    const other = join(dir, 'other.txt');
    await Bun.write(other, 'other');
    const cases: { args: string[]; message: string }[] = [
      {
        args: [filePath, '-t', 'bogus'],
        message: 'Invalid time format: "bogus". Use formats like: 5m, 1h, 90s, or seconds (300)',
      },
      {
        args: [filePath, '-t', '0s'],
        message: 'Invalid time format: "0s". Use formats like: 5m, 1h, 90s, or seconds (300)',
      },
      {
        args: [filePath, '--time=-5s'],
        message: 'Invalid time format: "-5s". Use formats like: 5m, 1h, 90s, or seconds (300)',
      },
      {
        args: [filePath, '-p', 'notaport'],
        message: 'Invalid port: "notaport". Use a number between 1 and 65535',
      },
      {
        args: [filePath, '-p', '0'],
        message: 'Invalid port: "0". Use a number between 1 and 65535',
      },
      {
        args: [filePath, '-p', '99999'],
        message: 'Invalid port: "99999". Use a number between 1 and 65535',
      },
      {
        args: [filePath, other],
        message: 'Drop shares one file at a time. Pass a folder to share several.',
      },
      {
        args: ['receive', '--max-upload', 'bogus'],
        message: 'Invalid size: "bogus". Use formats like: 500mb, 2gb',
      },
      {
        args: ['receive', '--max-upload', '0'],
        message: 'Invalid size: "0". Use formats like: 500mb, 2gb',
      },
      {
        args: ['receive', 'extra'],
        message: 'drop receive does not take a file. Run drop <file> to send one.',
      },
      {
        args: ['receive', '-f', 'x'],
        message: 'drop receive does not take a file. Run drop <file> to send one.',
      },
      {
        args: [filePath, '-a', 'bad alias!'],
        message: 'Invalid alias format. Use letters, numbers, or hyphens (e.g. john, marcos-laptop)',
      },
    ];
    for (const { args, message } of cases) {
      const result = await runCli(args);
      expect(result.exitCode).toBe(1);
      expect(result.stdout).toBe('');
      expect(result.stderr).toBe(
        `Failed to parse arguments: ${message}\n\nRun with -h or --help for usage information.\n`,
      );
    }
  });

  it('accepts the -f/--file form and duration formats 90s, 300, and --time=90s', async () => {
    await fixture();
    const starts: string[][] = [
      ['-f', filePath, '-t', '90s'],
      [filePath, '-t', '300'],
      [filePath, '--time=90s'],
    ];
    for (const args of starts) {
      const drop = await startDrop(args, { port: await freePort() });
      running.push(drop);
      const response = await fetch(drop.url);
      expect(response.status).toBe(200);
      expect(await response.text()).toContain('hello.txt');
      await drop.stop('SIGINT');
    }
  });

  it('accepts every command the site offers', async () => {
    dir = await makeTempDir();
    const missing = join(dir, 'photos');
    for (const duration of DURATIONS) {
      const command = buildDropCommand(duration.flag, ['-a marcos', '--host en0', '-p 9000']);
      const args = command.split(' ').slice(1).map((arg) => arg === 'photos' ? missing : arg);
      const result = await runCli(args);
      expect(result.stderr).toContain(`Cannot read ${missing}: ENOENT`);
    }
  });
});
