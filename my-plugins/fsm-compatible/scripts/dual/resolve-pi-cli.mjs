// Resolve the Pi CLI for dual runs: DUAL_PI wins; otherwise the installed pi
// launcher (`readlink -f $(command -v pi)`) or the newest
// ~/.pi/agent/install/releases/<ver>/…/dist/cli.js. The candidate must actually
// run, because a stale release directory or a wrapper script would fail an
// entire replay long after this resolution point.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const CLI_RELATIVE = join("node_modules", "@earendil-works", "pi-coding-agent", "dist", "cli.js");

function runsPi(candidate) {
	if (!candidate || !existsSync(candidate)) return false;
	const probe = spawnSync(process.execPath, [candidate, "--version"], { timeout: 30000, encoding: "utf8" });
	return probe.status === 0 && /^\d+\.\d+/.test((probe.stdout ?? "").trim());
}

export function resolvePiCli() {
	const candidates = [];
	if (process.env.DUAL_PI) candidates.push(process.env.DUAL_PI);
	else {
		const which = spawnSync("/bin/sh", ["-c", "command -v pi"], { encoding: "utf8" }).stdout?.trim();
		if (which) {
			const real = spawnSync("readlink", ["-f", which], { encoding: "utf8" }).stdout?.trim();
			if (real?.endsWith("cli.js")) candidates.push(real);
		}
		const releases = join(homedir(), ".pi", "agent", "install", "releases");
		if (existsSync(releases)) {
			for (const version of readdirSync(releases).sort().reverse()) candidates.push(join(releases, version, CLI_RELATIVE));
		}
	}
	for (const candidate of candidates) if (runsPi(candidate)) return candidate;
	throw new Error([
		"no runnable Pi CLI found for the dual runner;",
		"export DUAL_PI=<pi-coding-agent cli.js> (e.g. ~/.pi/agent/install/releases/<ver>/"
			+ CLI_RELATIVE.split("/").slice(-6).join("/") + ")",
		`probed: ${candidates.length ? candidates.join(", ") : "(nothing)"}`,
	].join(" "));
}
