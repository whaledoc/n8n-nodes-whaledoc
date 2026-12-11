import { createHash } from 'node:crypto';
import type { IExecuteFunctions } from 'n8n-workflow';

const RUN = 'runId';

/**
 * The key that makes WhaleDoc answer a repeated request with the document it already made. It stays the same when n8n
 * tries the step again, and when a person retries the failed execution. n8n gives that retry an id of its own but
 * copies the node's context into it, so the first execution's id is kept there.
 */
export function idempotencyKey(context: IExecuteFunctions, itemIndex: number): string {
	const remembered = context.getContext('node');
	remembered[RUN] ??= context.getExecutionId();

	const parts = [
		context.getInstanceId(),
		context.getWorkflow().id,
		remembered[RUN],
		context.getNode().id,
		context.getWorkflowDataProxy(itemIndex).$runIndex,
		itemIndex,
	];

	return `n8n-${createHash('sha256').update(JSON.stringify(parts)).digest('hex')}`;
}

/** The key to use after a document failed: every try that meets the same failure goes on to the same key. */
export function keyAfter(firstKey: string, failedJobId: string): string {
	return `${firstKey}-${failedJobId}`;
}
