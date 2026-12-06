# Contributing to NestJS SSR

Thank you for your interest in contributing to NestJS SSR! This guide will help you get started.

## Development Setup

### Prerequisites

- Node.js 18+
- pnpm (recommended package manager)

### Getting Started

1. **Fork and clone the repository**

   ```bash
   git clone https://github.com/georgialexandrov/nestjs-ssr.git
   cd nestjs-ssr
   ```

2. **Install dependencies**

   ```bash
   pnpm install
   ```

3. **Build the package**

   ```bash
   pnpm build:package
   ```

4. **Run examples**

   ```bash
   # Minimal example with HMR
   cd examples/minimal
   pnpm dev

   # Full-featured example
   cd examples/full-featured
   pnpm dev
   ```

5. **Run tests**

   ```bash
   # Unit tests for the package
   cd packages/react
   pnpm test

   # Run with coverage
   pnpm test:coverage
   ```

## Project Structure

```
nestjs-ssr/
├── packages/
│   └── react/           # Main npm package
│       ├── src/         # Source code
│       ├── dist/        # Built output
│       └── tests/       # Unit tests
├── examples/            # Example applications
│   ├── minimal/         # Minimal setup
│   ├── minimal-simple/  # Simple mode (no HMR)
│   └── full-featured/   # Advanced features
├── performance-test/    # Performance benchmarks
└── docs/               # Documentation
```

## Making Changes

### Commit Message Convention

We use [Conventional Commits](https://www.conventionalcommits.org/) for semantic versioning and automated changelog generation.

**Format:**

```
<type>(<scope>): <description>

[optional body]

[optional footer]
```

**Types:**

- `feat`: New feature
- `fix`: Bug fix
- `docs`: Documentation changes
- `style`: Code style changes (formatting, missing semicolons, etc.)
- `refactor`: Code refactoring without feature changes
- `perf`: Performance improvements
- `test`: Adding or updating tests
- `chore`: Maintenance tasks, dependency updates
- `ci`: CI/CD configuration changes

**Examples:**

```bash
feat(render): add support for custom error boundaries
fix(vite): resolve HMR issue with nested components
docs(readme): update installation instructions
test(render): add unit tests for RenderService
chore(deps): upgrade @nestjs/common to 10.3.0
```

**Scope (optional):**

- `render`: RenderModule and RenderService
- `vite`: Vite plugin
- `hooks`: React hooks
- `examples`: Example applications
- `docs`: Documentation

### Pull Request Process

1. **Create a feature branch**

   ```bash
   git checkout -b feat/your-feature-name
   ```

2. **Make your changes**
   - Write clean, readable code
   - Add tests for new features
   - Update documentation as needed
   - Follow the existing code style

3. **Test your changes**

   ```bash
   pnpm verify          # every case a release must pass (~5 min)
   pnpm verify --list   # what it runs
   ```

   `pnpm verify` runs against real apps, not just unit tests: the example app
   in production and dev mode (hot reload), fresh `nest new` + `init` apps on
   Nest 12 (Observe on and off), Nest 11 and the latest Nest CLI from npm, each
   built, served, hydrated and hot-reloaded in a browser, plus the integration
   and e2e suites and all static checks. The `pre-push` hook runs it, so a push
   that would break users does not leave your machine.

4. **Commit with semantic commit messages**

   ```bash
   git add .
   git commit -m "feat(render): add your feature description"
   ```

5. **Push and create a pull request**

   ```bash
   git push origin feat/your-feature-name
   ```

6. **PR Guidelines**
   - Provide a clear description of the changes
   - Reference any related issues
   - Ensure CI checks pass
   - Be responsive to code review feedback

## Releasing

Users install what we publish, so nothing reaches `latest` that has not
worked _as published_. What is checked, for which setups, is written down in
[RELEASE-CHECKS.md](RELEASE-CHECKS.md); the setups themselves are one list,
`packages/react/test/cli-init/scenarios.json`.

1. Merge to `main` with CI green (the browser matrix, including fresh apps
   from the latest Nest CLI, gates every PR and the release job).
2. Run the **Release** workflow with `explicit-version: X.Y.Z-rc.N`. It
   publishes to the `next` dist-tag, then installs that version from npm into
   fresh apps from the latest Nest CLI and runs every `published` scenario. On success it
   tags `vX.Y.Z-rc.N-verified`; on failure it opens an issue.
3. Run **Release** with `explicit-version: X.Y.Z`. It refuses unless the
   latest `X.Y.Z-rc.*` is verified and the code is identical to it. There is
   no override: if something changed, cut a new RC.

The nightly **Canary** workflow installs `latest` from npm into a fresh app
from the latest Nest CLI. Upstream changes (a new `nest new` template) can
break a published version without any change here; Canary opens an issue
when they do.

## Development Guidelines

### Code Style

- Use TypeScript for all source code
- Follow existing code formatting (Prettier config)
- Use meaningful variable and function names
- Add JSDoc comments for public APIs
- Keep functions small and focused

### Testing

- Write unit tests for new features
- Maintain or improve test coverage
- Test edge cases and error conditions
- Use descriptive test names

### Documentation

- Update README if adding user-facing features
- Add JSDoc comments for public APIs
- Update docs/ if changing architecture
- Include code examples for new features

## Reporting Issues

When reporting bugs, please include:

- Clear description of the issue
- Steps to reproduce
- Expected vs actual behavior
- Environment details (Node version, OS, etc.)
- Code examples or repository links if possible

## Questions?

- Open a [GitHub Discussion](https://github.com/georgialexandrov/nestjs-ssr/discussions)
- Check existing [Issues](https://github.com/georgialexandrov/nestjs-ssr/issues)
- Review the [Documentation](https://github.com/georgialexandrov/nestjs-ssr/tree/main/docs)

## License

By contributing, you agree that your contributions will be licensed under the MIT License.
