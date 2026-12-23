import type { IExecuteFunctions, IHttpRequestOptions } from 'n8n-workflow';
import { vi } from 'vitest';

export interface Answer {
	status: number;
	body?: unknown;
	headers?: Record<string, string>;
}

export const NOW = Date.parse('2026-11-29T12:00:00Z');
export const FIRST_EXECUTION = '7';

const template = {
	id: 'template-1',
	name: 'Offer',
	fields: [{ name: 'name', type: 'TEXT', required: true }],
};

export const made = (jobId = 'job-1'): Answer => ({
	status: 200,
	body: {
		job: { id: jobId, createdAt: new Date(NOW + 1_000).toISOString() },
		documents: [
			{
				id: 'document-1',
				status: 'SUCCEEDED',
				filename: 'Offer_1.pdf',
				downloadUrl: 'https://api.whaledoc.io/download',
				expiresAt: '2026-12-06T12:00:00Z',
			},
		],
	},
});

export const failed = (jobId: string, code: string, createdAt = NOW + 1_000): Answer => ({
	status: 200,
	body: {
		job: { id: jobId, createdAt: new Date(createdAt).toISOString() },
		documents: [
			{
				id: 'document-1',
				status: 'FAILED',
				filename: 'Offer_1.pdf',
				error: { code, message: `It failed with ${code}` },
			},
		],
	},
});

export interface Execution {
	id?: string;
	/** What n8n copies to the retry of an execution. */
	nodeContext?: Record<string, unknown>;
	runIndex?: number;
	outputFormat?: string;
	signal?: AbortSignal;
	/** Without it, the answers don't say what time it is at WhaleDoc. */
	hasClock?: boolean;
}

/** An n8n execution whose requests to WhaleDoc get the given answers, one after the other. */
export function execution(
	answers: Answer[],
	{ id, nodeContext, runIndex, signal, outputFormat = 'PDF', hasClock = true }: Execution = {},
) {
	const left = [...answers];
	const requests: IHttpRequestOptions[] = [];
	const downloads: IHttpRequestOptions[] = [];
	const remembered = nodeContext ?? {};

	const answer = async (options: IHttpRequestOptions) => {
		if (options.method === 'GET') {
			return {
				statusCode: 200,
				headers: hasClock ? { date: new Date(NOW).toUTCString() } : {},
				body: template,
			};
		}
		requests.push(options);
		const next = left.shift();
		if (!next) throw new Error('One request more than expected');
		return { statusCode: next.status, headers: next.headers ?? {}, body: next.body };
	};
	const fields = { value: { name: 'John Doe' }, schema: [{ id: 'name' }] };
	const parameters: Record<string, unknown> = {
		templateId: 'template-1',
		outputFormat,
		options: {},
		fields,
	};

	const context = {
		getCredentials: async () => ({ baseUrl: 'https://api.whaledoc.io' }),
		getNode: () => ({ id: 'node-1', name: 'WhaleDoc', parameters: { fields } }),
		getNodeParameter: (name: string) => parameters[name],
		getTimezone: () => 'UTC',
		getContext: () => remembered,
		getExecutionId: () => id ?? FIRST_EXECUTION,
		getInstanceId: () => 'instance-1',
		getWorkflow: () => ({ id: 'workflow-1' }),
		getWorkflowDataProxy: () => ({ $runIndex: runIndex ?? 0 }),
		getExecutionCancelSignal: () => signal,
		helpers: {
			httpRequestWithAuthentication: vi.fn(async (_: string, options: IHttpRequestOptions) =>
				answer(options),
			),
			httpRequest: async (options: IHttpRequestOptions) => {
				downloads.push(options);
				return { statusCode: 200, headers: {}, body: Buffer.from('file') };
			},
			prepareBinaryData: async (_: Buffer, fileName: string, mimeType: string) => ({
				fileName,
				mimeType,
			}),
		},
	} as unknown as IExecuteFunctions;

	const keys = () => requests.map(({ headers }) => headers?.['Idempotency-Key'] as string);
	return { context, requests, downloads, keys, remembered, unused: left };
}
