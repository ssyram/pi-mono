export function formatTimestamp(value: number): string {
	const date = new Date(value);
	return Number.isNaN(date.getTime())
		? `epoch-ms ${value}`
		: date.toISOString();
}

/** Local-clock rendering for human-facing surfaces; ISO stays model-facing. */
export function formatLocalClock(value: number): string {
	const date = new Date(value);
	if (Number.isNaN(date.getTime())) return `epoch-ms ${value}`;
	const now = new Date();
	const time = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
	const sameYear = date.getFullYear() === now.getFullYear();
	if (
		sameYear &&
		date.getMonth() === now.getMonth() &&
		date.getDate() === now.getDate()
	)
		return time;
	const monthDay = `${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
	return sameYear ? `${monthDay} ${time}` : `${date.getFullYear()}-${monthDay} ${time}`;
}

function pad2(value: number): string {
	return value < 10 ? `0${value}` : `${value}`;
}
