import { type Static, Type } from "@earendil-works/pi-ai";

const Anchor = Type.String({
	pattern: "^[1-9][0-9]*:[0-9A-Za-z]{2}$",
	description: "Absolute 1-based line:HH anchor; HH is two Base62 characters.",
});
const End = Type.Optional(
	Type.String({
		pattern: "^[1-9][0-9]*:[0-9A-Za-z]{2}$",
		description: "INCLUSIVE last line. start=30/end=32 edits lines 30, 31 AND 32. Omit for one line.",
	}),
);
const Text = Type.String({
	description: "New complete lines, not old text. LF separates lines; no extra boundary newline needed.",
});

export const EditSchema = Type.Union([
	Type.Object({ op: Type.Literal("replace"), start: Anchor, end: End, text: Text }, { additionalProperties: false }),
	Type.Object({ op: Type.Literal("delete"), start: Anchor, end: End }, { additionalProperties: false }),
	Type.Object({ op: Type.Literal("insert_before"), anchor: Anchor, text: Text }, { additionalProperties: false }),
	Type.Object({ op: Type.Literal("insert_after"), anchor: Anchor, text: Text }, { additionalProperties: false }),
]);

export type Edit = Static<typeof EditSchema>;

export const EditParameters = Type.Object(
	{
		"file-path": Type.String({ minLength: 1, description: "Target file, relative to cwd or absolute." }),
		"file-hash": Type.String({
			pattern: "^[0-9A-Za-z]{6}$",
			description:
				"Six-character Base62 hash of the ENTIRE file bytes, from hash-read or the latest hash-edits result.",
		}),
		edits: Type.Array(EditSchema, {
			minItems: 1,
			maxItems: 128,
			description:
				"Batch changes in pre-edit coordinates. end is included. Boundary insertions allowed; no actual overlaps, interior insertions, or duplicate insertion points.",
		}),
	},
	{ additionalProperties: false },
);

export const ReadParameters = Type.Object(
	{
		path: Type.String({ minLength: 1 }),
		offset: Type.Optional(Type.Integer({ minimum: 1, description: "Absolute starting line, 1-based. Default 1." })),
		limit: Type.Optional(
			Type.Integer({ minimum: 1, maximum: 2000, description: "Maximum complete lines. Default 200." }),
		),
	},
	{ additionalProperties: false },
);
