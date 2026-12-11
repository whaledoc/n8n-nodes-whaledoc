import type { IDataObject, IHookFunctions, IHttpRequestOptions } from 'n8n-workflow';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { subscribe, unsubscribe } from '../nodes/WhaleDocTrigger/subscription';
import type { Answer } from './whaledoc';

const ADDRESS = 'https://n8n.example.com/webhook/1';
const SUBSCRIBED: Answer = { status: 201, body: { id: 'subscription-1', secret: 'secret-1' } };
const DOWN: Answer = { status: 500, body: {} };

const asked = (event = 'job.completed') => ({
	subscriptionId: 'subscription-1',
	secret: 'secret-1',
	request: JSON.stringify({ url: ADDRESS, event }),
});

function trigger(answer: Answer | Error, memory: IDataObject = {}, activationMode = 'activate') {
	const requests: IHttpRequestOptions[] = [];
	const parameters: Record<string, unknown> = { event: 'job.completed', mode: 'every' };
	const context = {
		getMode: () => 'trigger',
		getActivationMode: () => activationMode,
		getCredentials: async () => ({ baseUrl: 'https://api.whaledoc.io' }),
		getNode: () => ({ id: 'node-1', name: 'WhaleDoc Trigger' }),
		getNodeParameter: (name: string) => parameters[name],
		getNodeWebhookUrl: () => ADDRESS,
		getWorkflowStaticData: () => memory,
		logger: { warn: vi.fn() },
		helpers: {
			httpRequestWithAuthentication: async (_: string, options: IHttpRequestOptions) => {
				requests.push(options);
				if (answer instanceof Error) throw answer;
				return { statusCode: answer.status, headers: answer.headers ?? {}, body: answer.body };
			},
		},
	} as unknown as IHookFunctions;

	return { context, memory, requests };
}

/** Lets the waits pass at once. */
async function settle(work: Promise<boolean>) {
	const result = work.catch((error: Error) => error);
	await vi.runAllTimersAsync();
	return await result;
}

beforeEach(() => {
	vi.useFakeTimers();
});

afterEach(() => {
	vi.useRealTimers();
});

describe('subscribe', () => {
	it('remembers the subscription and its secret', async () => {
		const { context, memory } = trigger(SUBSCRIBED);

		expect(await settle(subscribe(context))).toBe(true);
		expect(memory).toEqual(asked());
	});

	it.each([
		['WhaleDoc has a problem', DOWN],
		['WhaleDoc stays busy', { status: 503, body: {} }],
		['the connection fails', new Error('socket hang up')],
	])('keeps the subscription when n8n starts again and %s', async (_, answer) => {
		const { context, memory } = trigger(answer, asked(), 'init');

		expect(await settle(subscribe(context))).toBe(true);
		expect(memory).toEqual(asked());
	});

	it.each([
		['a person turns the workflow on', DOWN, asked(), 'activate'],
		['nothing is remembered', DOWN, {}, 'init'],
		['the subscription was for another event', DOWN, asked('job.failed'), 'init'],
		['the key is refused', { status: 401, body: {} }, asked(), 'init'],
	])('fails when %s', async (_, answer, memory, mode) => {
		const { context } = trigger(answer, memory, mode);

		expect(await settle(subscribe(context))).toBeInstanceOf(Error);
	});
});

describe('unsubscribe', () => {
	it.each([204, 401, 403, 404])('is done when the answer is %i', async (status) => {
		const { context, memory, requests } = trigger({ status }, asked());

		expect(await settle(unsubscribe(context))).toBe(true);
		expect(requests[0]).toMatchObject({
			method: 'DELETE',
			url: 'https://api.whaledoc.io/webhook-subscriptions/subscription-1',
		});
		expect(memory).toEqual({});
	});

	it('fails when WhaleDoc has a problem', async () => {
		expect(await settle(unsubscribe(trigger(DOWN, asked()).context))).toBeInstanceOf(Error);
	});
});
