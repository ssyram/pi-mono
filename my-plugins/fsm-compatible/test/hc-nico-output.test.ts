import assert from "node:assert/strict";
import test from "node:test";
import {
  formatAgentList,
  formatAgentSent,
  formatAgentStarted,
  formatAgentStatus,
  formatAgentStopped,
} from "../src/subagents/hc-agent-output.ts";
import type { HcAgentMember, HcAgentStarted } from "../src/subagents/hc-agent-types.ts";
import { formatHcInstant } from "../src/subagents/hc-run-text.ts";

const started: HcAgentStarted = {
  parentSessionId: "ses_parent",
  sessionId: "ses_child",
  agentType: "explore",
  description: "Read source contract",
  name: "Sol",
  workdir: { path: "/work/child", source: "provided_cwd", enforced: false, note: "Existing directory" },
  model: { providerID: "provider", modelID: "turn-model" },
};

test("formatAgentStarted returns the exact HC text and resolved model metadata", () => {
  assert.deepEqual(formatAgentStarted(started), {
    title: "Read source contract",
    metadata: {
      parentSessionId: "ses_parent",
      sessionId: "ses_child",
      model: { providerID: "provider", modelID: "turn-model" },
    },
    output: 'Started explore agent "Sol".\n' +
      "session_id: ses_child\nname: Sol\nworking directory: /work/child\nnote: Existing directory\n\n" +
      "It is running in the background. Its result will arrive as a message when it finishes.",
  });
});

test("formatAgentStarted does not invent a name or emit empty optional lines", () => {
  const { name: _startedName, ...unnamed } = started;
  for (const name of [undefined, ""] as const) {
    const result = formatAgentStarted({ ...unnamed, ...(name === undefined ? {} : { name }), workdir: { ...started.workdir, note: "" } });
    assert.equal(result.output,
      "Started explore agent.\nsession_id: ses_child\nworking directory: /work/child\n\n" +
      "It is running in the background. Its result will arrive as a message when it finishes.");
  }
});

test("formatAgentList sorts self first, running next, then latest activity; escapes TSV fields", () => {
  const members: HcAgentMember[] = [{
    session_id: "ses_child", parent_id: "ses_parent", name: "So\tl]", agent_type: "ex\nplore",
    title: "Read\r[code]\\", time_created: 2, depth: 1, relation: "child", status: "idle",
    workdir: { path: "/work/[raw]\\", source: "provided_cwd", enforced: false },
    run: { number: 3, started_at: 5000, ended_at: 9000, woken_by: { kind: "system" } }, lastStepAt: 8800,
  }, {
    session_id: "ses_parent", parent_id: undefined, name: undefined, agent_type: undefined,
    title: "Root", time_created: 1, depth: 0, relation: "self", status: "running", workdir: undefined,
    run: undefined, lastStepAt: undefined,
  }, {
    session_id: "ses_busy", parent_id: "ses_parent", name: "busy", agent_type: "general",
    title: "Busy child", time_created: 3, depth: 1, relation: "child", status: "running",
    workdir: undefined, run: { number: 1, started_at: 4200, woken_by: { kind: "user" } }, lastStepAt: 4300,
  }];
  assert.deepEqual(formatAgentList(members), {
    title: "agents",
    metadata: { count: 3 },
    output: "session_id\tname\tagent_type\trelation\tstatus\trun\tlast\ttitle\tworkdir\n" +
      "ses_parent\t\t\tself\trunning\t\t\tRoot\t\n" +
      "ses_busy\tbusy\tgeneral\tchild\trunning\t1\t" + formatHcInstant(4200) + "\tBusy child\t\n" +
      "ses_child\tSo\\tl\\]\tex\\nplore\tchild\tidle\t3\t" + formatHcInstant(9000) +
        "\tRead\\r\\[code\\]\\\\\t/work/\\[raw\\]\\\\\n\n" +
      "showing 3 of 3 (2 running, 1 idle)\n" +
      "session_id always works as a target. A name is shorter but is not guaranteed unique; " +
      "when two rows share one, use the session_id.",
  });
});

test("formatAgentSent describes the idle wake and is an acceptance receipt, not a reply", () => {
  const startedAt = Date.now() - 1000;
  const endedAt = Date.now() - 500;
  const result = formatAgentSent("Sol", "ses_child", { name: "Sol", child: true, status: "idle", run: { number: 1,
      started_at: startedAt, ended_at: endedAt, outcome: "completed", woken_by: { kind: "user" } } });
  assert.deepEqual(result.title, "Sol");
  assert.deepEqual(result.metadata, { target: "ses_child" });
  const lines = result.output.split("\n");
  assert.match(lines[0]!, /^ses_child \(Sol\) was idle; this message starts run 2 \(sent \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}\)\.$/);
  assert.equal(lines[1], `Its run 1 ended at ${formatHcInstant(endedAt)} (completed); that report reaches you as a separate message.`);
  assert.deepEqual(lines.slice(2), [
    "Accepted for ses_child.",
    "This is a one-way message: this call did not wait for it, and delivery is not guaranteed to have been processed.",
    "If the target is your own subagent, you will be told how it stopped; otherwise, if you need a response, wait for the target to send one back.",
  ]);
});

test("formatAgentSent omits the describe line when the target snapshot is unavailable", () => {
  assert.deepEqual(formatAgentSent("ses_far", "ses_far", undefined), {
    title: "ses_far",
    metadata: { target: "ses_far" },
    output: "Accepted for ses_far.\n" +
      "This is a one-way message: this call did not wait for it, and delivery is not guaranteed to have been processed.\n" +
      "If the target is your own subagent, you will be told how it stopped; otherwise, " +
      "if you need a response, wait for the target to send one back.",
  });
});

test("formatAgentStatus renders identity, state, run lines and workdir (fmv3 shape)", () => {
  const member: HcAgentMember = {
    session_id: "ses_child", parent_id: "ses_parent", name: "Sol", agent_type: "general",
    title: "Read source contract", time_created: 1, depth: 1, relation: "child", status: "idle",
    workdir: { path: "/work/child", source: "provided_cwd", enforced: false },
    run: { number: 2, started_at: 2000, ended_at: 3000, outcome: "completed", woken_by: { kind: "user" },
      previous: { number: 1, ended_at: 1500, outcome: "lost" } }, lastStepAt: undefined,
  };
  const result = formatAgentStatus("Sol", member, "ses_parent");
  assert.equal(result.title, "Sol");
  assert.deepEqual(result.metadata, { target: "ses_child" });
  const lines = result.output.split("\n");
  assert.deepEqual(lines.slice(0, 5), [
    "session_id: ses_child", "name: Sol", "agent_type: general", "relation: child", "status: idle",
  ]);
  assert.equal(lines[5], `run: 2, ended ${formatHcInstant(3000)} (completed)`);
  assert.equal(lines[6], `previous run: 1, ended ${formatHcInstant(1500)} (lost)`);
  assert.equal(lines[7], "workdir: /work/child");
});
