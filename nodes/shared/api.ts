import {
	NodeApiError,
	sleep,
	type IDataObject,
	type IExecuteFunctions,
	type IHookFunctions,
	type IHttpRequestMethods,
	type ILoadOptionsFunctions,
	type JsonObject,
} from 'n8n-workflow';

export const CREDENTIAL = 'whaleDocApi';

const SECOND = 1_000;
/** Longer than WhaleDoc takes to answer, also when it waits for a document. */
const REQUEST_TIMEOUT = 60 * SECOND;
/** How long one step waits and asks again, all its waits together. */
export const PATIENCE = 120 * SECOND;
const DEFAULT_WAIT = 5 * SECOND;
const SHORTEST_WAIT = SECOND;

const UNAUTHORIZED = 401;
const CONFLICT = 409;
const BUSY = [429, 503];
const FIRST_ERROR_STATUS = 400;
const FIRST_SERVER_ERROR_STATUS = 500;

export type ApiContext = IExecuteFunctions | ILoadOptionsFunctions | IHookFunctions;

export interface ApiRequest {
	method: IHttpRequestMethods;
	path: string;
	qs?: IDataObject;
	body?: IDataObject;
	headers?: Record<string, string>;
}

export interface ApiResponse<T = IDataObject> {
	status: number;
	headers: Record<string, string | undefined>;
	body: T;
}

/** An error answer of WhaleDoc. `detail` is a sentence written for people. */
export interface Problem {
	code?: string;
	detail?: string;
	missingColumns?: string[];
}

/** Sends one request and gives the answer back whatever its status is. */
export async function send<T = IDataObject>(
	context: ApiContext,
	request: ApiRequest,
): Promise<ApiResponse<T>> {
	const { baseUrl } = await context.getCredentials<{ baseUrl: string }>(CREDENTIAL);
	const response = await context.helpers.httpRequestWithAuthentication.call(context, CREDENTIAL, {
		method: request.method,
		url: `${baseUrl}${request.path}`,
		qs: request.qs,
		body: request.body,
		headers: request.headers,
		json: true,
		timeout: REQUEST_TIMEOUT,
		returnFullResponse: true,
		ignoreHttpStatusErrors: true,
	});

	return { status: response.statusCode, headers: response.headers, body: response.body };
}

/** Sends a request and asks again while WhaleDoc says it is busy, until the deadline. */
export async function sendPatiently<T = IDataObject>(
	context: ApiContext,
	request: ApiRequest,
	deadline: number,
	signal?: AbortSignal,
): Promise<ApiResponse<T>> {
	for (;;) {
		const response = await send<T>(context, request);
		const wait = waitBeforeRetry(response);

		if (wait === undefined || Date.now() + wait > deadline) {
			return response;
		}

		await pause(wait, signal);

		if (signal?.aborted) {
			return response;
		}
	}
}

/** Waits, or stops waiting within a second when the execution is stopped. */
async function pause(wait: number, signal?: AbortSignal): Promise<void> {
	const until = Date.now() + wait;

	while (Date.now() < until && !signal?.aborted) {
		await sleep(Math.min(SECOND, until - Date.now()));
	}
}

/** The answer's body, or the error a person can act on. */
export async function read<T>(context: ApiContext, request: ApiRequest): Promise<T> {
	const response = await sendPatiently<T>(context, request, Date.now() + PATIENCE);

	if (isError(response)) {
		throw apiError(context, response);
	}

	return response.body;
}

/** Whether the same request may work later: WhaleDoc was busy or had a problem of its own. */
export function isTemporary({ status }: ApiResponse<unknown>): boolean {
	return BUSY.includes(status) || status >= FIRST_SERVER_ERROR_STATUS;
}

export function isError(response: ApiResponse<unknown>): boolean {
	return response.status >= FIRST_ERROR_STATUS;
}

/** Milliseconds to wait before the same request is worth sending again, undefined when it isn't. */
export function waitBeforeRetry({ status, headers }: ApiResponse<unknown>): number | undefined {
	const retryAfter = headers['retry-after'];

	if (!BUSY.includes(status) && !(status === CONFLICT && retryAfter !== undefined)) {
		return undefined;
	}

	const seconds = Number(retryAfter);
	return Number.isFinite(seconds) ? Math.max(seconds * SECOND, SHORTEST_WAIT) : DEFAULT_WAIT;
}

export function apiError(
	context: ApiContext,
	response: ApiResponse<unknown>,
	itemIndex?: number,
): NodeApiError {
	const problem = problemOf(response);

	return new NodeApiError(context.getNode(), problem as JsonObject, {
		...explain(response.status, problem),
		httpCode: String(response.status),
		itemIndex,
	});
}

export function problemOf(response: ApiResponse<unknown>): Problem {
	const { body } = response;
	return typeof body === 'object' && body !== null ? (body as Problem) : {};
}

function explain(status: number, problem: Problem): { message: string; description?: string } {
	if (status === UNAUTHORIZED) {
		return {
			message: "WhaleDoc doesn't accept this API key",
			description:
				'The key is wrong or was revoked. Create a new one in WhaleDoc under Settings, Integrations, and paste it in the credential.',
		};
	}

	if (problem.code === 'MISSING_COLUMNS' && problem.missingColumns?.length) {
		return {
			message: `The template has fields that aren't filled in: ${problem.missingColumns.join(', ')}`,
			description:
				"Open this step, refresh the list under 'Fields' and fill them in. The template may have been published with new fields.",
		};
	}

	if (problem.code === 'IDEMPOTENCY_KEY_REUSED') {
		return {
			message: "The values of this step changed since this run's last try",
			description:
				'WhaleDoc already made a document for this run with other values. Start the workflow again to make a new document.',
		};
	}

	return { message: problem.detail ?? `WhaleDoc answered with status ${status}. Try again later.` };
}
