# Testing

Install workspace dependencies from the repository root with `bun install`.
Then install the browser used by component tests:

```sh
cd apps/web
bun x playwright install chromium
```

In Linux CI, use `bun x playwright install --with-deps chromium` to install
Chromium's system dependencies too.

## Run tests

From the repository root:

```sh
bun run test:run # All unit and browser component tests
bun run test     # Watch mode
```

Fresh checkouts and git worktrees do not contain the gitignored `apps/web/src/routeTree.gen.ts` until the first `bun run build` or `bun run typecheck` runs.

From `apps/web`, select a Vitest project:

```sh
bun run test:run --project unit
bun run test:run --project browser
bun run test --project browser --browser.headless=false
```

To run a targeted file from the repository root, switch to `apps/web` first.
The root Turbo script does not forward positional test file paths to Vitest.

```sh
cd apps/web && bun run test:run src/__tests__/components/register/transaction-register.test.tsx
```

Run Vitest through these scripts. Starting it another way (`bunx vitest`,
`npx vitest`) runs it under Node, so the config throws an error naming
`bun run test:run`. `bun test` (Bun's own runner) is refused too:
`apps/web/bunfig.toml` preloads `scripts/refuse-bun-test.ts`, which prints
the same pointer and exits 1 before any test runs. This applies when `bun test`
is run from `apps/web`; the root `smoke:container` script is unaffected.

When Vitest detects an agent (built-in behavior, not set in
`vitest.config.ts`), it uses the `minimal` reporter with
`silent: "passed-only"`, which hides console output from passing tests,
including `console.log`. Add `--silent=false` to see it:

```sh
cd apps/web && bun run test:run <file> --silent=false
```

## Test suites

- **Unit/service tests:** `src/**/*.test.{ts,tsx}`, excluding
  `src/__tests__/components/`. These run outside the browser using the existing
  Bun-powered Vitest command; database tests use disposable in-memory SQLite.
- **Component tests:** `src/__tests__/components/**/*.test.{ts,tsx}`. These use
  Vitest Browser Mode with Playwright and headless Chromium, `vitest-browser-react`
  for rendering and automatic cleanup, and `vitest/browser` locators for real
  browser interactions. The browser setup loads the application's styles.
  Await interactions and `expect.element(...)` assertions; use
  `toMatchTextContent` for substring matching (`toHaveTextContent` matches exactly).
- **Production smoke check:** `bun run test:smoke` builds the application and
  checks SSR, APIs, and health probes against a disposable database and
  generated secret files, starting it through `scripts/start.ts`. It is
  separate from Vitest. The build logs at `warn` level, and
  `bun run check:agent` runs this check last.
  Use this seam for behavior that depends on real sessions, persisted user
  settings after reload, or authenticated SSR. Sign in and assert through HTTP;
  use two independent sessions for member-isolation cases. Route tests that
  invoke handlers with mocked auth can cover handler behavior, but do not verify
  session wiring or what a reload renders.
- **Container smoke check:** `bun run smoke:container` (repository root, needs
  Docker) builds the image, or uses `OPENBUDGET_SMOKE_IMAGE`, and runs it
  through `deploy/compose.yaml` to check probes, UID 1000, read-only secrets,
  and fail-closed startup.
- **Playwright E2E:** `playwright.config.ts` and `test:e2e` scripts are reserved
  for general full-application tests in `e2e/`; Vitest's component tests do not
  use this config or start the application server.
- **Visual regression suites:** Deterministic screenshot comparison runs inside a
  SHA-256 digest-pinned `linux/amd64` container (`apps/web/scripts/Dockerfile.visual`)
  via `apps/web/scripts/visual-test.sh` so font rasterization and pixel output
  match across local Docker, remote `DOCKER_HOST` / `t3code-dind`, and GitHub Actions:
  - **Component visual specs (`components`):** `visual/**/*.visual.test.{ts,tsx}`
    run under Bun with `vitest.visual.config.ts` (zero-pixel `pixelmatch` diff,
    bundled styles, `console-guard.ts`, and pointer/theme/focus reset between
    tests). This suite is intentionally separate from `bun run test:run` so
    unit/component runs remain fast and host-OS independent.
  - **Full-app E2E visual specs (`app`):** `e2e/visual/**/*.visual.spec.ts` run
    with `playwright.visual.config.ts` across `chromium-desktop-1280` (`1280x800`)
    and `chromium-phone-390` (`390x844`) against the built production server
    (`scripts/start-visual-server.ts` -> `bun scripts/start.ts` with a disposable
    `OPENBUDGET_DATA_DIR`, a mode-`0400` `OPENBUDGET_BETTER_AUTH_SECRET_FILE`,
    loopback `OPENBUDGET_ORIGIN`, and `0` tick/sweep intervals).
  - Shared browser options live in `visual-browser-options.mjs`, component render
    helpers in `visual/helpers.tsx`, and Playwright clock/theme/seeding helpers
    in `e2e/helpers/visual.ts`. Downstream specs placed under `visual/` or
    `e2e/visual/` are discovered automatically with zero config edits.
  - Run compare-only locally or in CI:

    ```sh
    bash apps/web/scripts/visual-test.sh components
    bash apps/web/scripts/visual-test.sh app
    bash apps/web/scripts/visual-test.sh app --repeat 2
    ```
  - Regenerate committed reference PNGs (`__screenshots__/`) for a targeted spec
    (requires an explicit filter argument; refused only when `GITHUB_ACTIONS` is
    non-empty so self-hosted T3 agents can update baselines directly):

    ```sh
    bash apps/web/scripts/visual-test.sh components --update ready-to-assign
    bash apps/web/scripts/visual-test.sh app --update login
    ```
  - Failure diff artifacts (`expected` / `actual` / `diff`) are copied to the
    gitignored `apps/web/visual-results/<suite>/` directory (and uploaded as CI
    artifacts on failure).
- **Page API stubs:** Component tests for one page share one fake API and render
  helper beside them (for example, `settings/payees-settings-harness.tsx`). When
  the page starts a new request, answer it in that helper once.

Vitest failure screenshots and other generated artifacts are written under
`.vitest/` and are ignored by Git.

## Console output

Both Vitest projects load `src/__tests__/console-guard.ts`. A test fails if code
under test calls `console.error` or `console.warn` and the test did not opt in;
the failure shows the logged arguments and where they were logged. Calls from
a test file's `afterAll` fail the file; calls after the file's last hook can't
fail anything and go to the real console.
`console.log`, `info` and `debug` are not guarded.

To opt in, spy on the method in the test and assert on the calls:

```ts
const error = vi.spyOn(console, "error").mockImplementation(() => {});
// ...exercise the code...
expect(error).toHaveBeenCalledWith(expect.stringContaining("expected message"));
```

While your spy is installed, calls are yours, with or without
`mockImplementation`. The guard is not a spy, so `vi.restoreAllMocks()` and
`vi.resetModules()` don't remove it. Don't opt in only to silence noise: a
stray `InstanceConfigError` or config warning means the test needs injected
config (`mockConfig` / `testConfig`).

To see console output from passing tests, see
[Run tests](#run-tests) (`--silent=false`).

## Behavior coverage

- **Worked examples:** For each case that includes a preview and an apply step,
  assert both the preview and the observable result after applying.
- **Stale previews:** For Register mutations that preview linked or reconciled
  rows, test what happens when an affected row changes before apply. If the
  change invalidates the preview or confirmation, assert through the public API
  that the entire batch is rejected and all selected rows and their counterparts
  remain unchanged.
- **Shared selections:** When a mutation refreshes the Register, use the real
  mutation hook with stubbed API responses. Assert which rows appear after the
  refresh and what happens to the selection, including when a selected row is
  no longer visible.
- **Linked Register rows:** When an edit should affect only selected rows, select
  one side of a linked pair and verify the unselected counterpart stays unchanged.
- **Invariants:** When a requirement says _lossless_, _never alters_, or _without
  changing prior months_, assert it after every later operation that can touch
  the target, including layout and scope switches added by sibling tickets.
