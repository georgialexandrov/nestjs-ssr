# Release checks

What we promise a user: run `nest new`, run `npx @nestjs-ssr/react`, and
get an app that builds, renders React on the server, hydrates in the browser,
and hot-reloads while you work, whichever supported setup you picked.

Unit tests cannot keep that promise. 0.4.5 passed all of them and still
gave every new user an app that did not compile, because `@nestjs/cli`
changed its template. So every release is checked the way a user meets it:
a fresh app, a real browser, the real commands. This file lists what is
checked, and where. If a user reports a setup that broke, add it here and to
the scenario list before fixing it, so it is never missed again.

## The scenarios

One list, [`packages/react/test/cli-init/scenarios.json`](packages/react/test/cli-init/scenarios.json),
read by all three places that run them. Each entry is a setup a person can
choose; its `run` field says where it runs.

| Where                        | When                                                            | What it installs                                    | Scenarios                  |
| ---------------------------- | --------------------------------------------------------------- | --------------------------------------------------- | -------------------------- |
| `pnpm verify`                | before every push (lefthook), and by hand                       | this checkout, packed                               | `run` includes `verify`    |
| CI `browser / fresh-project` | every PR and the release build                                  | this checkout, packed                               | `run` includes `ci`        |
| `verify-published`           | right after Release publishes, and nightly (Canary) on `latest` | the version from npm, with the newest `@nestjs/cli` | `run` includes `published` |

Supported setups covered today:

| Dimension                 | Covered                                                                                                                                                                                      |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Nest                      | 12 and 11, from our pinned CLI and from the newest `@nestjs/cli`                                                                                                                             |
| `nest new` Observe prompt | on (pressing Enter) and off                                                                                                                                                                  |
| Package manager           | pnpm, npm, Yarn classic (1.x), bun                                                                                                                                                           |
| Builder                   | tsc, SWC, webpack (Nest 11)                                                                                                                                                                  |
| HTTP adapter              | Express, Fastify                                                                                                                                                                             |
| Render mode               | string, stream (`--mode stream` and the interactive prompt)                                                                                                                                  |
| Starter pages             | with, and `--no-examples`                                                                                                                                                                    |
| How init is started       | `<pm> exec nestjs-ssr` after adding the package; the documented `npx @nestjs-ssr/react` with nothing installed (published only: init installs its own version from npm); typed in a terminal |

Not covered, so not promised: Yarn Berry with Plug'n'Play, Windows, bun as
the runtime (bun installs, Node runs the app), Deno, monorepos.

## The checks in every scenario

[`packages/react/test/cli-init/smoke.ts`](packages/react/test/cli-init/smoke.ts)
runs all of these for each scenario and stops at the first that fails.

**Setup**

1. `nest new` with the scenario's CLI, package manager and Observe answer, in
   a fresh private directory outside the repo (as on a user's machine).
2. The package manager's own install, and the builder or Fastify switch the
   scenario asks for.
3. init, as the scenario starts it. It must exit 0, including on pnpm 11+
   where a dependency in Nest's own template has an unapproved build script.
4. The installed `@nestjs-ssr/react` is exactly the version under test.
5. On pnpm, init leaves no blocked build script beyond Nest's own
   (`@parcel/watcher`), so none of our dependencies needs one.
6. init's output: `RenderModule.forRoot` registered with the Vite port,
   shutdown hooks, the HTML template, TSX config, build and dev scripts, the
   chosen render mode, starter pages present or absent as asked, and no hole
   in an array in `app.module.ts`.
7. In a terminal, init asks for the render mode and writes the answer, or,
   where keystrokes cannot reach it (pnpm 12 `exec` in some Linux setups),
   does not ask and says how to choose.
8. Running init a second time exits 0 and changes nothing.
9. `tsc --noEmit` passes and the app's own `test` script passes.

**Production** (`<pm> run build`, `<pm> run start:prod`)

10. The page's server HTML contains the controller's data, the hydration
    state and the `<head>` metadata.
11. In Chromium the page hydrates (the counter counts).
12. With starter pages: `/welcome` is server-rendered, its button counts
    after hydration, the theme toggle sets the `theme` cookie, and after a
    reload the server renders that theme.
13. No console error, hydration warning, uncaught page error or failed
    request (no asset 404s).

**Development** (`<pm> run start:dev`, after a production build)

14. The dev server starts from a fresh compile, not the build in `dist/`.
15. A view edit reaches the open tab within 15 s without a reload (webpack:
    with a reload, by design), and the next server render.
16. A service edit restarts Nest, and the server answers again.
17. After that restart a view edit still hot-updates the open tab.
18. Five more service edits in a row: each restart finishes and serves;
    no `EADDRINUSE`.
19. No uncaught page error in the tab.
20. Ctrl-C stops the session within 10 s and frees both the Nest and the
    Vite port.

## Around the scenarios

`pnpm verify` also runs the build, typecheck, lint, format, knip, depcruise,
security, size and API checks, unit tests, the example app (prod and dev) and
the integration and E2E suites on Nest 12 and 11. It refuses to start while a
test port is taken.

Release ([CONTRIBUTING.md](CONTRIBUTING.md#releasing)) publishes a release
candidate to `next`, runs `verify-published` on it and tags it verified only
if every published scenario passes. A stable version is published only from
a verified RC with identical code.
