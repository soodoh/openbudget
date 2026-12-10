// Vitest setup file for both projects: a test fails when code under it calls
// `console.error` or `console.warn` and the test did not opt in. To opt in, the
// test installs its own spy (`vi.spyOn(console, "error")`) and asserts on the
// calls. See "Console output" in apps/web/TESTING.md.
//
// The guard is a plain function assigned to `console[method]`, not a spy, so
// `vi.restoreAllMocks()` and `vi.resetModules()` cannot remove it. A test's
// spy wraps the guard and, once restored, puts it back. While a spy is
// installed, `console[method]` is no longer the guard, so a call that reaches
// the guard through the spy (a spy without `mockImplementation` calls through)
// is the test's business and goes to the real console.
import { afterEach } from "vitest";

const GUARDED_METHODS = ["error", "warn"] as const;
type GuardedMethod = (typeof GUARDED_METHODS)[number];
type ConsoleMethod = (...args: unknown[]) => void;

const ORIGINAL = Symbol.for("openbudget.console-guard.original");
type Guard = ConsoleMethod & { [ORIGINAL]?: ConsoleMethod };

type Violation = { method: GuardedMethod; message: string; stack: string };

function formatArg(arg: unknown): string {
	if (typeof arg === "string") {
		return arg;
	}
	if (arg instanceof Error) {
		return arg.stack ?? `${arg.name}: ${arg.message}`;
	}
	try {
		return JSON.stringify(arg) ?? String(arg);
	} catch {
		return String(arg);
	}
}

function callerStack(): string {
	const lines = (new Error().stack ?? "").split("\n").slice(1);
	return lines
		.filter(
			(line) =>
				!(line.includes("console-guard") || line.includes("node_modules")),
		)
		.slice(0, 5)
		.join("\n");
}

const violations: Violation[] = [];

for (const method of GUARDED_METHODS) {
	const current = console[method] as Guard;
	// A worker that reuses its globals across test files already holds a guard
	// from an earlier evaluation of this module. Wrap the real method instead.
	const original: ConsoleMethod = current[ORIGINAL] ?? current;

	const guard: Guard = (...args) => {
		if (console[method] !== guard) {
			// Reached through a test's own spy, which calls through.
			original.apply(console, args);
			return;
		}
		violations.push({
			method,
			message: args.map(formatArg).join(" "),
			stack: callerStack(),
		});
		// Not forwarded: the failure message carries the arguments.
	};
	guard[ORIGINAL] = original;
	console[method] = guard;
}

// Setup-file hooks are registered first, so afterEach runs this one last and
// it also sees output from the test file's own afterEach hooks. Calls made
// before the first test (import time, `beforeAll`) fail the first test.
afterEach(() => {
	if (violations.length === 0) {
		return;
	}
	const logged = violations.splice(0);
	const detail = logged
		.map(
			({ method, message, stack }) => `console.${method}: ${message}\n${stack}`,
		)
		.join("\n\n");
	throw new Error(
		`Unexpected console output during the test:\n\n${detail}\n\n` +
			"Fix the cause, or opt in by spying on the method " +
			'(`vi.spyOn(console, "error")`) and asserting on the calls. ' +
			"See apps/web/TESTING.md.",
	);
});
