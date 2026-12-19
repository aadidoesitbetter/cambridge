# Dependency review — 2026-12-17

Package manager: pnpm 11.22.0, pinned in package.json. Direct dependencies are
exact versions; pnpm-lock.yaml records transitive resolution and integrity.
Node >=22.14 is required. A fresh `pnpm install --frozen-lockfile` and the full
check command passed in an isolated copy using the local package store.

Updated Electron 34.5.8 -> 45.8.1, electron-builder 25.1.8 -> 26.18.0,
node-forge 1.4.3 -> 1.4.5 and ws 8.22.1 -> 8.23.3 after registry advisory review.
Pinned cross-spawn 7.1.1 and semver 7.8.6 via workspace overrides for transitive
security fixes within their existing major version.

Build approval configuration now contains booleans. esbuild is allowed;
electron-winstaller is explicitly denied because this project's installer target
is NSIS, not Squirrel. Electron 45 provides an explicit installer command rather
than the old postinstall behavior: run `npm.cmd run setup:electron` after install.
pnpm recorded release-age exceptions for the explicitly selected Electron and ws
versions. No global package-manager configuration was changed.

## Remaining packaging advisories

The initial audit reported 84 advisories (2 critical). The final report contains
25 advisories: 21 high, 4 moderate, 0 critical. Every remaining dependency path
is under electron-builder. Run `pnpm audit --json` for a current report.

| Dependency | Remaining concern | Disposition |
| --- | --- | --- |
| tar | Archive extraction, paths and denial of service | Patched major 8 requires packaging compatibility testing |
| minimatch | Pattern handling and denial of service | Patched major 11 requires matching behavior/API review |
| glob | Ignore-pattern handling | Patched major 14 requires API review across multiple old consumers |

These findings are **unresolved release blockers**, not suppressed or accepted
as safe. A major-version override solely to clear audit output could break
installer dependencies. Phase 8 must upgrade/replace the affected packaging paths
and test archives, package output and install/uninstall before distribution.
There are no reported advisories in the current direct runtime dependencies;
an advisory scan is not a guarantee that the application is secure.

## Runtime validation limitation

The pinned Electron binary downloaded successfully. Windows Application Control
blocks its execution on this machine. `npm.cmd run smoke` could not start Electron;
direct invocation confirmed the policy error. No policy was changed or bypassed.
Electron main/preload bundles typecheck and build, but GUI behavior after the major
runtime upgrade remains unverified until an authorized environment permits launch.
