// Resolve a git binary that keeps working inside the dual sandbox, where HOME
// is overridden: DUAL_GIT wins; otherwise the first of the system paths, the
// PATH-visible git, or the user-level extracted-toolchain layout
// (~/.local/opt/git-debian/usr/bin/git) that answers `git --version` under a
// scratch HOME. Wrapper scripts that re-derive their payload from $HOME fail
// the probe and are skipped.
import { spawnSync } from "node:child_process";
import { mkdtempSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

function worksUnderSandboxHome(candidate) {
	if (!candidate) return false;
	const scratch = mkdtempSync(join(tmpdir(), "dual-git-probe-"));
	try {
		const probe = spawnSync(candidate, ["--version"], { env: { ...process.env, HOME: scratch }, timeout: 15000, encoding: "utf8" });
		return probe.status === 0 && probe.stdout?.startsWith("git version");
	} finally {
		spawnSync("rm", ["-rf", scratch]);
	}
}

export function resolveGit() {
	const system = process.platform === "darwin"
		? ["/opt/homebrew/bin/git", "/usr/bin/git"]
		: ["/usr/bin/git", "/usr/local/bin/git"];
	const toolchain = join(homedir(), ".local", "opt", "git-debian", "usr", "bin", "git");
	for (const candidate of [process.env.DUAL_GIT, ...system, "git", toolchain]) {
		if (worksUnderSandboxHome(candidate)) return candidate;
	}
	throw new Error([
		"no git binary runs under an overridden HOME (the dual sandbox replaces it);",
		"export DUAL_GIT=<absolute git binary>",
	].join(" "));
}

/** Sandbox PATH segment for the resolved git: its own directory when the binary
 * lives outside the default system bin dirs, so nested `git` invocations from
 * hooks and the plot engine hit the same binary instead of a HOME-bound wrapper. */
export function gitPathEntry(gitBin) {
	if (gitBin === "git") return [];
	const dir = dirname(gitBin);
	return ["/usr/bin", "/bin", "/usr/local/bin"].includes(dir) ? [] : [dir];
}
