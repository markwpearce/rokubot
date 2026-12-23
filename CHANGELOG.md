# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.6.0] - 2026-12-23

### Added

- `rokubot doctor` command to check that ECP, the dev web server and both consoles are reachable,
  that developer mode and "Control by mobile apps" are on, that the dev password works, and which
  perf features the device's Roku OS has. Also `runDoctor()` in the programmatic API, with
  `resolveHostConfig()` for a config without a password. The `skill init` template mentions it too.
- `rokubot devcmd <cmd..>` command to send a command to the developer console on port 8080 (e.g.
  `sgnodes all`, `loaded_textures`) and return its output, with `--devcmd-port`
  (`ROKU_DEVCMD_PORT`, or `devcmdPort` in `rokubot.config.json`) to change the port.
- `--package-port`, `--ecp-port` and `--console-port` options (also `ROKU_PACKAGE_PORT`,
  `ROKU_ECP_PORT`, `ROKU_CONSOLE_PORT`, or `rokubot.config.json`) for devices that don't use the
  standard ports, e.g. simulators. The `skill init` template mentions them too.

### Changed

- When a query fails, `perf`, `fps`, `textures` and `monitor` now say which device setting to change,
  or that the Roku OS is too old, if that's the cause. `monitor --json` samples have this in `advice`,
  and CSV has it in the `errors` column.
- `EcpClient` queries throw the new `EcpQueryError` when the device answers with a failure.

### Fixed

- Commands no longer exit silently with success when the device drops the connection part way through
  an ECP reply.

## [0.5.0] - 2026-11-27

### Added

- `rokubot perf [appId]` command showing the foreground (or a given) app's CPU and memory use
  (ECP `query/chanperf`), with `--watch`/`--duration` to sample over time and summarize,
  `--out` to save every sample as CSV or JSON, and `--assert-max-mem`/`--assert-max-cpu` to fail
  past a limit.
- `rokubot fps` command showing the rendered graphics frame rate (ECP
  `query/graphics-frame-rate`), with the same sampling and `--out` options plus
  `--assert-min`/`--assert-min-p5` for perf gates.
- `rokubot monitor [appId]` command combining CPU, memory, texture memory and fps on one live
  timeline, optionally while pressing a `--keys` script, with a per-step summary, JSON/CSV lines,
  `--out` and an `--html` chart report.
- `EcpClient.getChanperf()`/`getGraphicsFrameRate()` and the perf, fps and monitor helpers in the
  programmatic API.

### Changed

- Updated `roku-deploy` to `4.0.0-alpha.10` (from `4.0.0-alpha.2`), which drops the deprecated
  `postman-request` dependency tree.

## [0.4.0] - 2026-10-25

### Added

- `rokubot textures` command showing texture memory used/free/max and the largest bitmaps (ECP
  `query/r2d2-bitmaps`), with `--group` to total by file, `--watch` to sample over time,
  `--assert-max-used`/`--assert-min-free` to fail past a limit, and `--save` plus
  `rokubot textures diff` to find bitmaps that were never freed.
- `EcpClient.getTextureReport()` and the texture report helpers in the programmatic API.

## [0.3.0] - 2026-07-22

### Added

- `press` key names are now case-insensitive and accept common aliases (`ok`=`select`,
  `ff`/`forward`/`fastforward`=`fwd`, `rw`/`rewind`=`rev`, `options`/`*`=`info`,
  `replay`=`instantreplay`, and more).
- `press` now throws a clear error listing valid keys/aliases when given an unrecognized key name.
- `rokubot debugger-state` command to check whether the app is currently paused at a BrightScript
  Micro Debugger prompt (crashed or hit a breakpoint), distinguishing that from a merely idle/
  unchanged screen without a manual console detour.

## [0.2.0] - 2026-07-17

### Added

- Multi-key `press` support with a `--delay` option between presses.
- Interactive keyboard mode for `press`.

### Changed

- README now links to the published npm package.

## [0.1.1] - 2026-07-17

### Added

- `--scale` option for `screenshot`, `press`, and `text` to trade a slightly slower call for a
  smaller file.
- A direct-invocation fast path.

### Changed

- Use `prepare` instead of `prepublishOnly` so git-URL installs also build.

## [0.1.0] - 2026-07-17

### Added

- Initial `rokubot` CLI: ECP/roku-deploy driven Roku control for developers and AI agents.

[Unreleased]: https://github.com/markwpearce/rokubot/compare/v0.6.0...HEAD
[0.6.0]: https://github.com/markwpearce/rokubot/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/markwpearce/rokubot/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/markwpearce/rokubot/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/markwpearce/rokubot/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/markwpearce/rokubot/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/markwpearce/rokubot/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/markwpearce/rokubot/releases/tag/v0.1.0
