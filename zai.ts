// Z.AI's GLM Coding Plan usage endpoint: GET https://api.z.ai/api/monitor/usage/quota/limit (or
// https://open.bigmodel.cn/api/monitor/usage/quota/limit for the China provider), read with the API key of the Z.AI
// model provider signed in at Pi. The answer carries the model-budget windows (5-hour and weekly token limits) and the
// monthly MCP tool-call allowance; errors become safe, person-facing messages here, never including the key.

import type { UsageMeter } from "./contract.ts";
import { UsageFetchError } from "./fetch-error.ts";
import { USAGE_USER_AGENT } from "./http.ts";

/** Z.AI's (international) usage endpoint. */
export const ZAI_USAGE_URL = "https://api.z.ai/api/monitor/usage/quota/limit";

/** BigModel's (Z.AI Coding CN) usage endpoint. */
export const ZAI_CODING_CN_USAGE_URL = "https://open.bigmodel.cn/api/monitor/usage/quota/limit";

/** The request's deadline, from its start. */
const TIMEOUT_MS = 15_000;

/** The greatest length of a provider's error detail kept in a safe message. */
const DETAIL_LIMIT = 300;

/** The order the meters show in, matching OpenCode Go's panel: rolling, weekly, monthly, then extras. */
const ORDER = ["rolling", "weekly", "monthly", "daily", "mcp"] as const;

/** Unit codes in Z.AI's quota limits: 1 day, 3 hour, 5 month (the MCP allowance), 6 week. */
const UNIT_DAYS = 1;
const UNIT_HOURS = 3;
const UNIT_MONTHS = 5;
const UNIT_WEEKS = 6;

/** One raw quota limit row as Z.AI sends it; every field is checked before use. */
type Row = Record<string, unknown>;

/** A finite number from an untrusted value. */
function num(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** A non-empty string from an untrusted value, trimmed. */
function text(value: unknown): string | undefined {
	if (typeof value !== "string") return undefined;
	const trimmed = value.trim();
	return trimmed === "" ? undefined : trimmed;
}

/** An object from an untrusted value. */
function record(value: unknown): Row | undefined {
	return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Row) : undefined;
}

/** Uses of a limit, rounded and held between 0 and 100. */
function clampPercent(value: number): number {
	return Math.min(100, Math.max(0, Math.round(value)));
}

/** The used percentage of a row: its reported percentage, else its counts (usage is the total, currentValue the used). */
function percentOf(row: Row): number | undefined {
	const reported = num(row.percentage);
	if (reported !== undefined) return clampPercent(reported);
	const used = num(row.currentValue);
	const total = num(row.usage);
	if (used !== undefined && total !== undefined && total > 0) return clampPercent((used / total) * 100);
	const remaining = num(row.remaining);
	if (used !== undefined && remaining !== undefined && used + remaining > 0) {
		return clampPercent((used / (used + remaining)) * 100);
	}
	if (total !== undefined && remaining !== undefined && total > 0) {
		return clampPercent(((total - remaining) / total) * 100);
	}
	return undefined;
}

/** An ISO 8601 reset time from epoch milliseconds, or "" when missing or unusable. */
function resetsAtOf(value: unknown): string {
	const ms = num(value);
	if (ms === undefined || ms <= 0) return "";
	const date = new Date(ms);
	return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

/** One meter from a row, or undefined when the row carries no usable percentage. */
function meterOf(row: Row, id: string, label: string): UsageMeter | undefined {
	const percent = percentOf(row);
	if (percent === undefined) return undefined;
	return {
		id,
		label,
		status: percent >= 100 ? "rate-limited" : "ok",
		percent,
		resetsAt: resetsAtOf(row.nextResetTime),
	};
}

/** The meter slot of a token-budget row, from its (unit, number) window. */
function tokenSlot(row: Row): { readonly id: string; readonly label: string } | undefined {
	const unit = num(row.unit);
	const count = num(row.number) ?? 1;
	if (unit === UNIT_HOURS) {
		return count === 5
			? { id: "rolling", label: "5-hour limit" }
			: { id: `hours-${count}`, label: `${count}-hour limit` };
	}
	if (unit === UNIT_WEEKS) {
		return { id: "weekly", label: count === 1 ? "Weekly limit" : `${count}-week limit` };
	}
	if (unit === UNIT_MONTHS) {
		return { id: "monthly", label: count === 1 ? "Monthly limit" : `${count}-month limit` };
	}
	if (unit === UNIT_DAYS) {
		return { id: "daily", label: count === 1 ? "Daily limit" : `${count}-day limit` };
	}
	return undefined;
}

/** Cleans a provider's detail for a person: bounded, single-line, and with the key scrubbed if it appeared. */
function cleanDetail(detail: string | undefined, key?: string): string | undefined {
	if (detail === undefined) return undefined;
	let cleaned = detail.replace(/\s+/g, " ").trim().slice(0, DETAIL_LIMIT);
	if (key !== undefined && key.length >= 4) cleaned = cleaned.replaceAll(key, "[redacted]");
	return cleaned === "" ? undefined : cleaned;
}

/** The detail text an API error body carries, if any. */
function detailOf(body: unknown): string | undefined {
	const outer = record(body);
	if (outer === undefined) return undefined;
	const error = outer.error;
	const nested = record(error);
	return text(nested?.message) ?? text(error) ?? text(outer.msg) ?? text(outer.message) ?? text(outer.detail);
}

/** A safe failure for an API error code, mapping auth, rate-limit and server failures to fixed words. */
function apiFailure(name: string, code: number | undefined, detail: string | undefined, key?: string): UsageFetchError {
	if (code === 401) return new UsageFetchError(`${name} rejected your key. Check your sign-in in Settings.`);
	if (code === 403) {
		const cleaned = cleanDetail(detail, key);
		return new UsageFetchError(
			cleaned === undefined
				? "This key doesn't include a Coding Plan subscription."
				: `This key can't read ${name} usage: ${cleaned}`,
		);
	}
	if (code === 429) return new UsageFetchError(`${name} is limiting usage checks. Try again in a moment.`);
	if (code !== undefined && code >= 500)
		return new UsageFetchError(`${name} is having trouble right now. Try again in a moment.`);
	const cleaned = cleanDetail(detail, key);
	if (cleaned !== undefined) return new UsageFetchError(`${name}: ${cleaned}`);
	return new UsageFetchError(
		code === undefined ? `${name} returned an unexpected usage response.` : `${name} returned an error (${code}).`,
	);
}

/** Parses Z.AI's quota answer into the meters the usage source shows; throws `UsageFetchError` when it has none. */
export function parseZaiUsage(body: unknown, name = "Z.AI", key?: string): UsageMeter[] {
	const envelope = record(body);
	if (envelope === undefined) throw new UsageFetchError(`${name} returned an unexpected usage response.`);
	const code = num(envelope.code);
	if (envelope.success === false || (code !== undefined && code !== 200)) {
		throw apiFailure(name, code, detailOf(envelope), key);
	}
	const data = record(envelope.data);
	if (data === undefined) throw new UsageFetchError(`${name} returned an unexpected usage response.`);
	const rawLimits = data.limits;
	if (!Array.isArray(rawLimits)) throw new UsageFetchError(`${name} returned an unexpected usage response.`);
	if (rawLimits.length === 0) throw new UsageFetchError("This key's account has no Coding Plan usage to read.");

	const meters = new Map<string, UsageMeter>();
	const fallback: Row[] = [];
	let mcp: UsageMeter | undefined;
	for (const raw of rawLimits) {
		const row = record(raw);
		if (row === undefined) continue;
		const type = text(row.type);
		if (type === "TIME_LIMIT") {
			mcp ??= meterOf(row, "mcp", "MCP calls");
			continue;
		}
		if (type !== "TOKENS_LIMIT" && type !== "CREDIT_LIMIT") continue;
		const slot = tokenSlot(row);
		if (slot === undefined) {
			fallback.push(row);
			continue;
		}
		const meter = meterOf(row, slot.id, slot.label);
		if (meter !== undefined && !meters.has(meter.id)) meters.set(meter.id, meter);
	}
	// Rows with no known (unit, number): nearest reset first reads as the 5-hour window, the next as the weekly one.
	fallback.sort(
		(a, b) => (num(a.nextResetTime) ?? Number.POSITIVE_INFINITY) - (num(b.nextResetTime) ?? Number.POSITIVE_INFINITY),
	);
	let extra = 0;
	for (const row of fallback) {
		const id = !meters.has("rolling") ? "rolling" : !meters.has("weekly") ? "weekly" : undefined;
		const label = id === "rolling" ? "5-hour limit" : id === "weekly" ? "Weekly limit" : "Token limit";
		const meter = meterOf(row, id ?? `token-${++extra}`, label);
		if (meter !== undefined && !meters.has(meter.id)) meters.set(meter.id, meter);
	}
	if (mcp !== undefined) meters.set("mcp", mcp);
	if (meters.size === 0) throw new UsageFetchError(`${name} returned an unexpected usage response.`);
	const rank = (id: string): number => {
		const at = (ORDER as readonly string[]).indexOf(id);
		return at === -1 ? ORDER.length : at;
	};
	return [...meters.values()].sort((a, b) => rank(a.id) - rank(b.id));
}

/** One request with one authorization form. */
function requestZai(endpoint: string, key: string, bearer: boolean, signal: AbortSignal): Promise<Response> {
	return fetch(endpoint, {
		headers: {
			accept: "application/json",
			authorization: bearer ? `Bearer ${key}` : key,
			"user-agent": USAGE_USER_AGENT,
		},
		signal,
	});
}

/** Maps a thrown fetch or body-read failure to the words a person sees; a caller's own abort is rethrown. */
function transportFailure(error: unknown, name: string, caller?: AbortSignal): unknown {
	if (caller?.aborted === true) return error;
	if (error instanceof Error && error.name === "TimeoutError") {
		return new UsageFetchError(`${name} didn't answer in time. Try again.`);
	}
	return new UsageFetchError(`Couldn't reach ${name}. Check your connection and try again.`);
}

/** The code a failed HTTP answer is handled as: auth, rate-limit and server failures win over other envelope codes. */
function failureCode(status: number, envelopeCode: number | undefined): number {
	if (status === 401 || envelopeCode === 401) return 401;
	if (status === 403 || envelopeCode === 403) return 403;
	if (status === 429 || envelopeCode === 429) return 429;
	if (status >= 500 || (envelopeCode !== undefined && envelopeCode >= 500)) return 500;
	return status >= 400 ? status : (envelopeCode ?? status);
}

/**
 * Fetches Z.AI's quota meters with `key` from `endpoint` (`name` is the provider's name in safe messages). The
 * monitor API takes the raw key in `Authorization`; a deployment that answers 401 is tried once more with `Bearer`,
 * which some gateways expect. `signal` is the caller's; the request also has its own deadline.
 */
export async function fetchZaiUsage(
	key: string,
	endpoint: string,
	name = "Z.AI",
	signal?: AbortSignal,
): Promise<UsageMeter[]> {
	const deadline = AbortSignal.timeout(TIMEOUT_MS);
	const requestSignal = signal === undefined ? deadline : AbortSignal.any([signal, deadline]);
	let response: Response;
	try {
		response = await requestZai(endpoint, key, false, requestSignal);
		if (response.status === 401) {
			// Release the rejected answer's body before retrying, so no connection stays held.
			await response.body?.cancel().catch(() => {});
			response = await requestZai(endpoint, key, true, requestSignal);
		}
	} catch (error) {
		throw transportFailure(error, name, signal);
	}
	let body: unknown;
	try {
		body = await response.json();
	} catch (error) {
		if (signal?.aborted === true) throw error;
		if (error instanceof Error && error.name === "TimeoutError") {
			throw new UsageFetchError(`${name} didn't answer in time. Try again.`);
		}
		if (!response.ok) throw apiFailure(name, response.status, undefined, key);
		throw new UsageFetchError(`${name} returned an unexpected usage response.`);
	}
	if (!response.ok) {
		throw apiFailure(name, failureCode(response.status, num(record(body)?.code)), detailOf(body), key);
	}
	return parseZaiUsage(body, name, key);
}
