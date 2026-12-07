import assert from "node:assert/strict";
import test from "node:test";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { prepareBrokerChannel } from "../src/broker/broker-channel.ts";
import type { DaemonRequester } from "../src/broker/daemon-request.ts";
import { NativeFsmPool } from "../src/children/native-fsm-pool.ts";
import { ROOT_SID, child, root } from "./admission-fixtures.ts";
import { fakeDaemon, fakeTransport, protocolDirectory } from "./broker-fixtures.ts";

const capabilityBody = { server_version: "0.12.0", skill_schema_version: 2, wire_contract_version: 2,
	features: ["dispatch_state_admission_v1", "typed_input_exact_v1"] };

async function poolFor(t: { after(callback: () => Promise<void> | void): void }) {
	const directory = await protocolDirectory(t);
	const { transport, catalog } = await fakeTransport(t);
	const daemon = fakeDaemon();
	const request: DaemonRequester = async (input) => input.path === "/capabilities"
		? { status: 200, body: capabilityBody } : daemon.request(input);
	const config = { rootSessionId: ROOT_SID, cwd: "/work-root", serverUrl: "http://127.0.0.1:9001", dataDir: directory,
		clientCommand: process.execPath, clientArgs: [fileURLToPath(new URL("./fixtures/fake-mcp.mjs", import.meta.url))],
		env: { ...process.env }, capacity: 2, scope: join(directory, "coord") };
	const channel = await prepareBrokerChannel(config, Date.now() + 10000, undefined, request);
	t.after(() => channel.close(Date.now() + 1000));
	// Stand-in primary broker with the same catalog the fake MCP server offers.
	const primary = { ...channel, broker: { invoke: async () => ({ content: [] }) } } as unknown as typeof channel;
	const pool = new NativeFsmPool(primary, config, new AbortController().signal, request, 10000);
	t.after(() => pool.close(Date.now() + 1000).catch(() => undefined));
	return { pool, daemon, catalog, transport, config };
}

test("child channel registers the shared root session with the root cwd, not a child worktree", async (t) => {
	const { pool, daemon } = await poolFor(t);
	const options = { deadline: Date.now() + 10000 };
	await pool.invoke(child(), "fsm_get_state", {}, options);
	const registrations = daemon.seen.filter((input) => input.path === "/session/register")
		.map((input) => input.body as { cwd?: unknown; session_id?: unknown });
	assert.ok(registrations.length >= 1, "child channel did not register");
	for (const registration of registrations) {
		assert.equal(registration.cwd, "/work-root");
		assert.equal(registration.session_id, ROOT_SID);
	}
	// The root channel's own confirmation still succeeds after the child
	// registered: the read-back must not see a foreign cwd.
	await pool.invoke(root(), "fsm_get_state", {}, options);
	assert.equal(registrations.at(-1)?.cwd, "/work-root");
});

test("pool caches one channel per child agent and every registration uses the root cwd", async (t) => {
	const { pool, daemon } = await poolFor(t);
	const options = { deadline: Date.now() + 10000 };
	const registers = () => daemon.seen.filter((input) => input.path === "/session/register");
	const before = registers().length;
	await pool.invoke(child("r", "c1"), "fsm_get_state", {}, options);
	const firstInvoke = registers().length - before; // channel prep + per-call confirm
	await pool.invoke(child("r", "c1"), "fsm_get_state", {}, options);
	const secondInvoke = registers().length - before - firstInvoke; // per-call confirm only
	assert.equal(secondInvoke, 1, "second invoke must reuse the cached child channel");
	assert.equal(firstInvoke, 2);
	for (const input of registers()) {
		assert.equal((input.body as { cwd?: unknown }).cwd, "/work-root");
		assert.equal((input.body as { session_id?: unknown }).session_id, ROOT_SID);
	}
});
