import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generateDocument } from '../nodes/WhaleDoc/generateDocument';
import { execution, failed, made, NOW, type Answer, type Execution } from './whaledoc';

const busy = (status: number, seconds?: number): Answer => ({
	status,
	headers: seconds === undefined ? {} : { 'retry-after': String(seconds) },
	body: { detail: 'WhaleDoc is busy' },
});

const stillBeingMade: Answer = { status: 504, body: { code: 'SYNC_TIMEOUT', detail: 'Not yet' } };

/** Runs the step for one item, and lets its waits pass at once. */
async function run(answers: Answer[], of: Execution = {}, itemIndex = 0) {
	const started = execution(answers, of);
	const result = generateDocument(started.context, itemIndex, new Map()).then(
		(item) => ({ item, error: undefined }),
		(error: Error & { description?: string }) => ({ item: undefined, error }),
	);

	await vi.runAllTimersAsync();
	return { ...started, ...(await result), waited: Date.now() - NOW };
}

beforeEach(() => {
	vi.useFakeTimers({ now: NOW });
});

afterEach(() => {
	vi.useRealTimers();
});

describe('generateDocument', () => {
	it('gives the document and its file', async () => {
		const { item, requests } = await run([made()]);

		expect(requests[0]).toMatchObject({
			url: 'https://api.whaledoc.io/documents/generate/sync',
			body: { templateId: 'template-1', outputFormat: 'PDF', data: [{ name: 'John Doe' }] },
		});
		expect(item).toEqual({
			json: {
				documentId: 'document-1',
				jobId: 'job-1',
				filename: 'Offer_1.pdf',
				downloadUrl: 'https://api.whaledoc.io/download',
				expiresAt: '2026-12-06T12:00:00Z',
			},
			binary: { data: { fileName: 'Offer_1.pdf', mimeType: 'application/pdf' } },
			pairedItem: { item: 0 },
		});
	});

	it.each(['PDF_A_1B', 'PDF_A_2B', 'PDF_A_3B', 'PDF_A_4'])(
		'gives a %s document as a PDF file',
		async (outputFormat) => {
			const { item, requests } = await run([made()], { outputFormat });

			expect(requests[0].body).toMatchObject({ outputFormat });
			expect(item?.binary?.data.mimeType).toBe('application/pdf');
		},
	);

	it('downloads the file without the API key', async () => {
		const { downloads } = await run([made()]);

		expect(downloads).toHaveLength(1);
		expect(downloads[0].headers).toBeUndefined();
	});

	it.each([
		['429 with a wait', busy(429, 7), 7_000],
		['503 with a wait', busy(503, 3), 3_000],
		['503 without one', busy(503), 5_000],
		['409 with a wait', busy(409, 2), 2_000],
		['429 with a wait of nothing', busy(429, 0), 1_000],
	])('waits after %s and asks again with the same key', async (_, answer, wait) => {
		const { item, keys, waited } = await run([answer, made()]);

		expect(item).toBeDefined();
		expect(keys()[1]).toBe(keys()[0]);
		expect(waited).toBe(wait);
	});

	it('asks again with the same key while the document is being made', async () => {
		const { item, keys } = await run([stillBeingMade, stillBeingMade, made()]);

		expect(item).toBeDefined();
		expect(new Set(keys()).size).toBe(1);
	});

	it('fails at once when the wait is longer than the step may take', async () => {
		const { error, keys, waited } = await run([busy(429, 600)]);

		expect(error?.message).toBe('WhaleDoc is busy');
		expect(keys()).toHaveLength(1);
		expect(waited).toBe(0);
	});

	it('stops waiting after two minutes in all', async () => {
		const { error, waited } = await run(Array.from({ length: 10 }, () => busy(429, 50)));

		expect(error?.message).toBe('WhaleDoc is busy');
		expect(waited).toBe(100_000);
	});

	it.each([
		['409 without a wait', { status: 409, body: { code: 'IDEMPOTENCY_KEY_REUSED' } }, /values/],
		['a wrong key', { status: 401, body: {} }, /doesn't accept this API key/],
		['a limit', { status: 402, body: { detail: 'You used all documents' } }, /used all documents/],
		['an answer that is no JSON', { status: 502, body: '<html>' }, /status 502/],
		[
			'a field that is missing',
			{ status: 400, body: { code: 'MISSING_COLUMNS', missingColumns: ['city'] } },
			/aren't filled in: city/,
		],
	])('fails at once on %s', async (_, answer, message) => {
		const { error, keys } = await run([answer]);

		expect(error?.message).toMatch(message);
		expect(keys()).toHaveLength(1);
	});

	it('tries a document that failed by chance once more, with the next key', async () => {
		const { item, keys } = await run([failed('job-1', 'INTERNAL'), made('job-2')]);

		expect(item?.json.jobId).toBe('job-2');
		expect(keys()[1]).toBe(`${keys()[0]}-job-1`);
	});

	it('gives up after the second failure', async () => {
		const { error, keys } = await run([failed('job-1', 'TIMEOUT'), failed('job-2', 'TIMEOUT')]);

		expect(error?.message).toBe('It failed with TIMEOUT');
		expect(error?.description).toContain('https://app.whaledoc.io/documents/job-2');
		expect(keys()).toHaveLength(2);
	});

	it("doesn't try a failure again that would come back", async () => {
		const { error, keys } = await run([failed('job-1', 'INVALID_DATA')]);

		expect(error?.message).toBe('It failed with INVALID_DATA');
		expect(keys()).toHaveLength(1);
	});

	it('makes no new tries without end when WhaleDoc gives no time', async () => {
		const longAgo = NOW - 60_000;
		const { error, keys } = await run(
			[failed('job-1', 'INTERNAL', longAgo), failed('job-2', 'INTERNAL', longAgo)],
			{ hasClock: false },
		);

		expect(error?.message).toBe('It failed with INTERNAL');
		expect(keys()).toHaveLength(2);
	});

	it.each([
		['a document that failed', failed('job-1', 'INTERNAL')],
		['a document still being made', stillBeingMade],
	])('asks nothing more after %s once a person stopped the execution', async (_, answer) => {
		const { error, keys } = await run([answer], { signal: AbortSignal.abort() });

		expect(error).toBeDefined();
		expect(keys()).toHaveLength(1);
	});

	it('passes the failures of an earlier run and makes tries of its own', async () => {
		const earlier = NOW - 60_000;
		const { item, keys } = await run([
			failed('job-1', 'INVALID_DATA', earlier),
			failed('job-2', 'INTERNAL', earlier),
			failed('job-3', 'INTERNAL'),
			made('job-4'),
		]);

		expect(item?.json.jobId).toBe('job-4');
		expect(keys().map((key) => key.replace(keys()[0], ''))).toEqual([
			'',
			'-job-1',
			'-job-2',
			'-job-3',
		]);
	});
});

describe('the idempotency key', () => {
	const keyOf = async (of: Execution = {}, itemIndex = 0) =>
		(await run([made()], of, itemIndex)).keys()[0];

	it('stays the same when a person retries the execution', async () => {
		const first = await run([made()], { id: '7' });
		const retry = await run([made()], { id: '8', nodeContext: { ...first.remembered } });
		const retryOfTheRetry = await run([made()], { id: '9', nodeContext: { ...retry.remembered } });

		expect(retry.keys()).toEqual(first.keys());
		expect(retryOfTheRetry.keys()).toEqual(first.keys());
	});

	it('differs per execution, item and round of a loop', async () => {
		const keys = [
			await keyOf({ id: '7' }),
			await keyOf({ id: '8' }),
			await keyOf({ id: '7' }, 1),
			await keyOf({ id: '7', runIndex: 1 }),
		];

		expect(new Set(keys).size).toBe(4);
	});

	it('holds nothing of the workflow in readable form', async () => {
		expect(await keyOf()).toMatch(/^n8n-[0-9a-f]{64}$/);
	});
});
