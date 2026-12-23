# rokubot

[![npm version](https://img.shields.io/npm/v/rokubot.svg)](https://www.npmjs.com/package/rokubot)
[![CI](https://github.com/markwpearce/rokubot/actions/workflows/ci.yml/badge.svg)](https://github.com/markwpearce/rokubot/actions/workflows/ci.yml)

A CLI for driving **any** Roku device — sideload, remote control, screenshots, and debug console —
built for Roku developers and for AI agents that need to explore an app and document what it does.

Point it at a device with `--host`/`--password` (or a `.env` file) and it works against any channel,
sideloaded or not.

```
rokubot info
rokubot press select
rokubot text "star wars"
rokubot screenshot
```

## Why

Roku's [External Control Protocol (ECP)](https://developer.roku.com/docs/developer-program/debugging/external-control-api.md)
and the telnet debug console are the two ways to drive a device programmatically, but there's no
official, general-purpose CLI on top of them. [`roku-deploy`](https://github.com/rokucommunity/roku-deploy)
(from [RokuCommunity](https://github.com/rokucommunity)) covers sideloading, key presses, text
entry, and screenshots — `rokubot` wraps that and adds the rest: querying installed apps,
launching/deep-linking, a scriptable debug console, and a raw ECP escape hatch, all behind one
consistent command-line interface with a `--json` mode for scripting.

There are other Roku MCP servers in the wild (e.g. `mcp-remote-control`, `roku-mcp`). `rokubot` is
CLI-first — usable standalone from a terminal or CI, in scripts, or as a building block for your
own MCP server — and is specifically designed around a **screenshot → act → screenshot** loop so
an agent can learn an app and write a `SKILL.md` about it (see [Using rokubot with AI
agents](#using-rokubot-with-ai-agents) below).

## Install

[rokubot is on npm](https://www.npmjs.com/package/rokubot):

```
npm install -g rokubot
```

Or use it without installing:

```
npx rokubot info --host 192.168.1.50 --password <dev-password>
```

### Fast invocation for tight loops

`npx` re-resolves the package on every call, which adds noticeable overhead if you're calling
`rokubot` many times in a row - e.g. an agent's screenshot→act loop. For that, skip `npx` and call
the installed CLI file directly instead:

```
# Installed locally as a project dependency:
./node_modules/.bin/rokubot press up --screenshot

# Or straight at the built file:
./node_modules/rokubot/dist/cli.js press up --screenshot

# Installed globally, `rokubot` is already the direct binary - no npx needed:
rokubot press up --screenshot
```

All three invoke the same file with no extra resolution step; prefer whichever path is easiest to
reference in your agent's working directory.

## Setup

Commands that talk to a device need its host and developer password (the same ones you use to open
`http://<device-ip>` in a browser and log in to the developer web installer). Only `rokubot doctor`
runs without the password. Provide them in whichever way's convenient:

- Flags: `--host 192.168.1.50 --password abcd`
- Environment variables: `ROKU_HOST`, `ROKU_PASSWORD`
- A `.env` file in the current directory (see `env.example`)
- A `rokubot.config.json` file in the current directory: `{ "host": "...", "password": "..." }`

Precedence is flags > env vars > `.env` > `rokubot.config.json`.

If your device doesn't use the standard Roku ports (e.g. a simulator), override them the same way:

| Flag | Environment variable | `rokubot.config.json` | Default | Used for |
| --- | --- | --- | --- | --- |
| `--package-port` | `ROKU_PACKAGE_PORT` | `packagePort` | 80 | `sideload` and screenshots |
| `--ecp-port` | `ROKU_ECP_PORT` | `ecpPort` | 8060 | Key presses, queries, launching |
| `--console-port` | `ROKU_CONSOLE_PORT` | `consolePort` | 8085 | `console`, `debugger-state`, `interactive` |
| `--devcmd-port` | `ROKU_DEVCMD_PORT` | `devcmdPort` | 8080 | `devcmd` |

Run `rokubot doctor` to check the setup, including all four ports. See [Checking the device](#checking-the-device).

## Commands

| Command | What it does |
| --- | --- |
| `rokubot doctor` | Check that the device is reachable and set up for the debug and perf commands, and which perf features its Roku OS has. See [Checking the device](#checking-the-device) |
| `rokubot info` | Device info: model, Roku OS version, friendly name |
| `rokubot apps` | List installed apps/channels |
| `rokubot active-app` | Which app is currently in the foreground |
| `rokubot launch [appId]` `--param k=v` | Launch or deep-link into an app (`appId` defaults to `dev`, the id a sideloaded channel always runs as) |
| `rokubot press <key..>` `--action keypress\|keydown\|keyup` `--screenshot` `--scale <factor>` `--delay <seconds>` | Send one or more remote keys in order (`up`/`down`/`left`/`right`/`select`/`back`/`home`/`play`/`rev`/`fwd`/`instantreplay`/`info`/`backspace`/`search`/`enter`/...), pausing `--delay` (default `0.25`) seconds between each. Key names are case-insensitive and accept aliases: `ok`=`select`, `ff`/`forward`/`fastforward`=`fwd`, `rw`/`rewind`=`rev`, `options`/`*`=`info`, `replay`=`instantreplay` |
| `rokubot text <text>` `--screenshot` `--scale <factor>` | Type literal text, e.g. into a search box |
| `rokubot screenshot` `--dir <path>` `--scale <factor>` | Capture a screenshot (requires a sideloaded/dev channel to be in the foreground - Roku's screenshot API doesn't work from Home). `--scale 0.5` produces a smaller output file - see [Known limitations](#known-limitations) for the speed tradeoff |
| `rokubot console` `--send "<cmd>"` `--timeout <ms>` | Stream the debug console, or send one command and get its response back |
| `rokubot devcmd <cmd..>` `--timeout <ms>` | Send one command to the developer console on port 8080 and get its output back. See [Developer console commands](#developer-console-commands) |
| `rokubot debugger-state` | Check whether the app is currently paused at a BrightScript Micro Debugger prompt (crashed or hit a breakpoint) vs. just idle - a frozen screenshot alone can't tell you which |
| `rokubot interactive` | Drive the device live from your keyboard while the debug console streams in the background - see [key mapping](#rokubot-interactive-key-mapping) below |
| `rokubot sideload <projectDirOrZip>` `--deleteDevChannel` | Stage+zip+sideload a Roku project, or sideload an existing `.zip` |
| `rokubot textures` `--top <n>` `--all` `--group` `--save <file>` `--watch` `--interval <seconds>` `--assert-max-used <MB>` `--assert-min-free <MB>` | Texture (graphics) memory: used/free/max and the largest bitmaps, totals by file with `--group`, or one line per sample with `--watch`. The asserts exit with an error past a limit, for CI. See [Texture memory](#texture-memory) |
| `rokubot textures diff <before> [after]` | Compare a report saved with `--save` against another, or against the device now, to find bitmaps that were never freed |
| `rokubot perf [appId]` `--cpu-window <seconds>` `--watch` `--duration <seconds>` `--interval <seconds>` `--out <file>` `--assert-max-mem <MB>` `--assert-max-cpu <percent>` | CPU and memory of the foreground app (or `appId`), once or sampled over time with a min/avg/p95/max summary. See [Performance](#performance) |
| `rokubot fps` `--watch` `--duration <seconds>` `--interval <seconds>` `--out <file>` `--assert-min <fps>` `--assert-min-p5 <fps>` | Rendered graphics frame rate (not video), once or sampled over time with a min/p5/avg/max summary |
| `rokubot monitor [appId]` `--cpu-window <seconds>` `--interval <seconds>` `--duration <seconds>` `--metrics perf textures fps` `--keys "<key..>"` `--delay <seconds>` `--csv` `--out <file>` `--html <file>` | CPU, memory, texture memory and fps on one live timeline, optionally while pressing a key script, with a per-step breakdown and an HTML report |
| `rokubot ecp <method> <path>` | Raw ECP escape hatch for anything not covered above |
| `rokubot skill init` `--app-name <name>` `--out <path>` | Scaffold a `SKILL.md` template to fill in while exploring an app |

Pass `--json` to any command for machine-readable output.

### `rokubot interactive` key mapping

| Keyboard | Sends |
| --- | --- |
| Up / Down / Left / Right | `up` / `down` / `left` / `right` |
| Enter | `select` |
| Backspace | `back` |
| Space | `play` |
| `h` | `home` |
| `i` | `info` |
| `r` | `rev` |
| `f` | `fwd` |
| `*` | `instantreplay` |
| Esc | Pause navigation and send a one-off debug-console command (like `console --send`), then resume |
| `q` / Ctrl+C | Quit |

This same table is also printed at the start of every `rokubot interactive` session and via `rokubot interactive --help`.

### Examples

```bash
# See what's currently on screen, then navigate and look again
rokubot screenshot
rokubot press down --screenshot   # one round trip: press, then screenshot the result
rokubot press down --screenshot --scale 0.5   # ...and shrink the output file (slightly slower call, smaller file)

# Type into a search box
rokubot press select
rokubot text "the mandalorian"

# Send a sequence of key presses in one call, e.g. to back out three levels of navigation
rokubot press back back back --delay 0.5

# Drive the device live from the keyboard, with the debug console streaming alongside
rokubot interactive

# Deep-link into a piece of content
rokubot launch dev --param contentId=abc123 --param mediaType=movie

# Inspect a variable while paused at a breakpoint in the debug console
rokubot console --send "print myNode.getChildCount()"

# Sideload a build and immediately launch it
rokubot sideload ./out/my-channel --deleteDevChannel
rokubot launch dev
```

## Using rokubot with AI agents

`rokubot` is built around a simple loop an agent can drive without any special tooling:

1. `rokubot screenshot` (or `rokubot press <key..> --screenshot`) to see the current state.
2. Read the screenshot file with whatever image-reading tool the agent has.
3. Decide the next action and call `rokubot press`/`rokubot text`/`rokubot launch` again.
4. Repeat until the goal is reached, calling `rokubot active-app` or `rokubot console --send` for
   extra ground truth when the screen alone isn't enough.

If the screen stops changing, that's ambiguous - nothing may be happening, or the app may have
crashed into a BrightScript Micro Debugger prompt and is frozen showing its last frame forever.
Run `rokubot debugger-state` to tell the two apart without a manual detour through `console`.

If commands fail instead, run `rokubot doctor`: it checks the device's settings, ports and password,
and says how to fix what's wrong.

For this loop, invoke the installed CLI file directly rather than through `npx` (see [Fast
invocation for tight loops](#fast-invocation-for-tight-loops)). If you want smaller screenshot
files for the agent to transmit/process, `--scale 0.5` gives you that - but it makes the `rokubot
screenshot` call itself slightly slower, not faster (see [Known
limitations](#known-limitations)), so only reach for it if file size, not call latency, is your
bottleneck.

Every command supports `--json`, so an agent can parse results reliably instead of scraping
human-formatted text.

To turn what an agent learns into something reusable, run `rokubot skill init` to scaffold a
`SKILL.md` template (Overview / Setup / Screens Discovered / Common Actions / Known Issues), then
have the agent fill it in as it explores - as a session, that file becomes durable documentation
for the next agent (or human) that needs to drive the same app.

```bash
rokubot skill init --app-name "My Channel"
# ... agent explores the app, screenshotting and pressing keys ...
# ... agent edits SKILL.md with what it found ...
```

## Programmatic use

The same functions the CLI commands call are exported for use from Node/TypeScript:

```ts
import { resolveConfig, EcpClient, captureScreenshot } from 'rokubot';

const config = resolveConfig({ host: '192.168.1.50', password: 'abcd' });
const ecp = new EcpClient({ host: config.host, port: config.ecpPort });
console.log(await ecp.getActiveApp());
```

`runDoctor` returns the same report as `rokubot doctor --json`. `resolveHostConfig` is
`resolveConfig` without the password requirement:

```ts
import { resolveHostConfig, runDoctor } from 'rokubot';

const report = await runDoctor(resolveHostConfig({ host: '192.168.1.50' }));
console.log(report.checks.filter((check) => check.status === 'fail'));
```

`EcpClient` queries throw an `EcpQueryError` when the device answers but refuses or reports a
failure, with the HTTP `statusCode` if there was one. Timeouts and connection errors are plain errors.

## Checking the device

`rokubot doctor` checks what the other commands rely on, and says how to fix what's wrong:

```
$ rokubot doctor
Ultra - Roku OS 15.3.4 (192.168.1.50)

ok    ECP (8060)
ok    Developer mode
FAIL  Control by mobile apps: limited
      Enable Settings > System > Advanced system settings > Control by mobile apps
ok    Dev web server (80)
ok    Dev password
ok    Debug console (8085)
ok    Developer console (8080)

Features on this OS
yes   Graphics frame rate (12.0+)
yes   Launch beacons (12.0+)
yes   App object counts (13.0+)
yes   Perfetto tracing (15.1+)
yes   chanperf proc-stat (15.2+)
```

It changes nothing on the device: it reads ECP `query/device-info` and `query/apps`, logs in to the
dev web server, and connects to each console without sending anything. `skip` means a check couldn't
run because one it depends on failed. It exits with an error if any check fails, but not for a
feature the OS is too old for. The feature list goes by OS version only, and includes features that
don't have a `rokubot` command yet. It's the one device command that runs without a dev password,
and reports it as a failed check.

`perf`, `fps`, `textures` and `monitor` use the same checks to explain a failed query.

## Developer console commands

Port 8080 is a separate console from the BrightScript one on 8085, with its own commands.
`rokubot devcmd` sends one and returns as soon as the console prompts again:

```bash
rokubot devcmd help                 # every command the device supports
rokubot devcmd sgnodes all          # every SceneGraph node in the running dev app
rokubot devcmd loaded_textures      # SceneGraph textures in the running dev app
rokubot devcmd "chanperf -r 0"      # quote commands that have their own flags
```

| Command | What it shows |
| --- | --- |
| `sgnodes all\|roots\|counts\|<node-id>` | SceneGraph nodes |
| `sgperf start\|report\|stop\|clear` | SceneGraph node operation metrics |
| `loaded_textures` | SceneGraph textures |
| `r2d2_bitmaps` | Bitmaps in texture memory (`rokubot textures` reports these in a structured form) |
| `free` | System memory |
| `plugins` | Installed apps |

This list is from a Roku Ultra on Roku OS 16.0; `help` shows what your device has. `sgnodes` needs
a running dev app, and `loaded_textures` needs one that's showing a SceneGraph screen.

- If the connection closes or `--timeout` (10 seconds by default) passes before the prompt comes
  back, you get what arrived so far with a warning, and `"complete": false` in `--json`.
- Each call is one connection and one reply. Repeating reports like `chanperf -r 1` keep running on
  the device after `devcmd` returns, and `devcmd` won't show them. Stop them with `chanperf -r 0`.
- Commands are sent as they are, with no confirmation. `genkey` replaces the device's developer key,
  `remove_plugin` removes an app from the device and account, and `clear_launch_caches` clears caches.

## Texture memory

`rokubot textures` reads ECP `query/r2d2-bitmaps`. The device needs developer mode and **Settings >
System > Advanced system settings > Control by mobile apps** enabled. Texture memory is
much smaller than system memory (some HD devices have only 64 MB), and a full pool usually shows up
as images that silently fail to load, not as a crash.

```bash
rokubot textures                 # used/free/max and the 10 largest bitmaps
rokubot textures --group         # totals by file path or font
rokubot textures --assert-min-free 20   # exits with an error under 20 MB free

# Find a texture leak: snapshot, go into a screen and back out, compare
rokubot textures --save before.json
rokubot press select --delay 2 && rokubot press back --delay 2
rokubot textures diff before.json
```

Bitmaps loaded from a file are named by their path (`pkg:/images/poster.png`) and fonts by their
face and size. Bitmaps the app created itself (`roBitmap`, offscreen buffers) only have an address
(`WL-0x...`), which `--group` puts together under `(unnamed)`. The report covers every bitmap in
texture memory, including some the OS created, not just the app's.

## Performance

`perf`, `fps` and `monitor` read ECP `query/chanperf`, `query/graphics-frame-rate` (Roku OS 12.0+)
and `query/r2d2-bitmaps`. Like `textures`, they need developer mode and **Control by mobile apps**
enabled.

```bash
rokubot perf                          # one CPU/memory reading of the foreground app
rokubot perf dev --duration 30 --out perf.csv --assert-max-mem 150
rokubot fps --duration 10 --assert-min-p5 50   # fail if the slowest 5% of readings drop under 50 fps

# Watch everything while a key script runs, then see which step cost what
rokubot monitor dev --keys "down down select" --delay 2 --html report.html
```

`monitor` prints one row per sample, tagged with the key-script step that was running, then a
summary per step. Without `--duration` it stops `--delay` seconds after the last key, or on Ctrl+C
when there's no key script. `--json` and `--csv` print one line per sample as it arrives, for
scripts. The queries for each sample run in parallel and the time they took is shown.

When queries fail, the table counts them and prints how to fix the cause once, if the device's
settings or OS version explain it. `--json` samples have the failures in `errors` and the fix in
`advice`; in CSV both are in the `errors` column.

The device measures CPU over a window (`--cpu-window`, 1 second by default) before `query/chanperf`
answers, so that's how long a sample's queries take, and samples can't be closer together than
that. The other queries answer in around 10 ms on a Roku Ultra, so polling barely loads the device.
A shorter window gives faster but noisier CPU readings. Drop a metric with `--metrics` to skip its
query.

Asserts compare against the whole run: `--assert-max-mem`/`--assert-max-cpu` against the peak
sample, `fps --assert-min` against the average and `--assert-min-p5` against the 5th percentile.
Memory is in decimal megabytes, the same as texture memory.

## Known limitations

- Depends on `roku-deploy` **v4**, currently a pre-release (`4.0.0-alpha.10`). Its API may still
  change before a stable v4 ships; this will be revisited when it does.
- `rokubot console` uses a plain TCP socket against the telnet debug console (port 8085 by default), the same
  approach as manually `telnet`-ing in. It can send commands and read text back, but it doesn't
  give structured breakpoint/variable data the way the binary BrightScript Debug Protocol (and
  [`roku-debug`](https://github.com/rokucommunity/roku-debug), which wraps it for IDEs) does. If
  you need reliable structured variable/stack inspection, `roku-debug` is worth layering in later.
- `rokubot screenshot` only works while a sideloaded/dev channel is in the foreground - that's a
  limitation of Roku's screenshot ECP endpoint, not of this tool.
- Taking a screenshot during video playback will likely capture a black frame - Roku's screenshot
  API doesn't read back the video plane (HDCP/DRM content in particular is never captured), so
  don't rely on it to see what's actually playing, only surrounding UI.
- `--scale` does not make `rokubot screenshot` faster - the device always sends the full-resolution
  image over the network regardless of this flag, and shrinking happens afterward, client-side, by
  decoding, resizing, and re-encoding the JPEG. That costs more time than it saves, so a scaled
  call is slightly *slower* than a full-size one, not faster. What you get in exchange is a smaller
  output file, though by how much depends heavily on the screen's content (a full quarter-pixel
  reduction rarely translates into a proportional file-size drop, since JPEG compression already
  squeezes out a lot of that). Use `--scale` when you want a cheaper file for an agent to
  transmit/process, not when you want a faster CLI call.

## Development

```
npm install
npm run build
npm test
npm run lint
```

## License

MIT
