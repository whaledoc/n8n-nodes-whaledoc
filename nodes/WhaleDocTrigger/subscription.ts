import { randomBytes } from 'node:crypto';
import { sleep, type IDataObject, type IHookFunctions } from 'n8n-workflow';
import {
	apiError,
	isError,
	isTemporary,
	PATIENCE,
	read,
	sendPatiently,
	type ApiResponse,
} from '../shared/api';
import { sign } from './signature';

/** WhaleDoc no longer knows the key or the subscription, or the workspace is closed: nothing is left to stop. */
const ALREADY_GONE = [401, 403, 404];
const ONE_TEMPLATE = 'one';
const EXAMPLE = 'example';
/** n8n itself started again, with workflows that were on already. */
const RESTARTS = ['init', 'leadershipChange'];
/** n8n listens for a test event only once the node is done setting up. */
const SETTLE = 1_000;

interface Subscription {
	id: string;
	secret: string;
}

/** What the node remembers between the workflow being turned on and off. */
export interface Remembered extends IDataObject {
	subscriptionId?: string;
	secret?: string;
	/** What the subscription was asked for, as JSON. */
	request?: string;
}

export async function subscribe(context: IHookFunctions): Promise<boolean> {
	if (context.getMode() === 'manual' && optionOf(context) === EXAMPLE) {
		await sendExample(context);
		return true;
	}

	const body = {
		url: context.getNodeWebhookUrl('default'),
		event: eventOf(context),
		...templateFilter(context),
	};
	const remembered = memoryOf(context);
	const request = JSON.stringify(body);
	const stillSubscribed =
		RESTARTS.includes(context.getActivationMode()) &&
		remembered.subscriptionId !== undefined &&
		remembered.request === request;

	const response = await ask(context, body).catch((error: Error) => {
		if (stillSubscribed) return undefined;
		throw error;
	});

	// n8n would unsubscribe after an error, and the events waiting for n8n to come back would be lost
	if (response === undefined || (stillSubscribed && isTemporary(response))) {
		context.logger.warn("WhaleDoc couldn't be reached. The trigger goes on with its subscription.");
		return true;
	}

	if (isError(response)) {
		throw apiError(context, response);
	}

	remembered.subscriptionId = response.body.id;
	remembered.secret = response.body.secret;
	remembered.request = request;
	return true;
}

async function ask(context: IHookFunctions, body: IDataObject): Promise<ApiResponse<Subscription>> {
	return await sendPatiently<Subscription>(
		context,
		{ method: 'POST', path: '/webhook-subscriptions', body },
		Date.now() + PATIENCE,
	);
}

export async function unsubscribe(context: IHookFunctions): Promise<boolean> {
	const remembered = memoryOf(context);
	const { subscriptionId } = remembered;
	delete remembered.subscriptionId;
	delete remembered.secret;
	delete remembered.request;

	if (subscriptionId === undefined) {
		return true;
	}

	const response = await sendPatiently(
		context,
		{ method: 'DELETE', path: `/webhook-subscriptions/${encodeURIComponent(subscriptionId)}` },
		Date.now() + PATIENCE,
	);

	if (isError(response) && !ALREADY_GONE.includes(response.status)) {
		throw apiError(context, response);
	}

	return true;
}

/** The workspace's latest event of this kind, or a made-up one, sent to the test address as WhaleDoc would. */
async function sendExample(context: IHookFunctions): Promise<void> {
	const [event] = await read<IDataObject[]>(context, {
		method: 'GET',
		path: '/webhook-subscriptions/sample-events',
		qs: { event: eventOf(context), ...templateFilter(context) },
	});
	const secret = randomBytes(32).toString('base64');
	memoryOf(context).secret = secret;

	const body = Buffer.from(JSON.stringify(event));
	const id = String(event.id);
	const timestamp = String(Math.floor(Date.now() / 1_000));

	void sleep(SETTLE)
		.then(
			async () =>
				await context.helpers.httpRequest({
					method: 'POST',
					url: context.getNodeWebhookUrl('default') as string,
					headers: {
						'Content-Type': 'application/json',
						'webhook-id': id,
						'webhook-timestamp': timestamp,
						'webhook-signature': sign({ id, timestamp, body }, secret),
					},
					body,
				}),
		)
		.catch((error: Error) =>
			context.logger.warn(
				`The example event didn't reach n8n's own test address: ${error.message}`,
			),
		);
}

const memoryOf = (context: IHookFunctions) => context.getWorkflowStaticData('node') as Remembered;

const eventOf = (context: IHookFunctions) => context.getNodeParameter('event') as string;

const optionOf = (context: IHookFunctions) =>
	context.getNodeParameter('options.testWith', EXAMPLE) as string;

function templateFilter(context: IHookFunctions): IDataObject {
	return context.getNodeParameter('mode') === ONE_TEMPLATE
		? { templateId: context.getNodeParameter('templateId', '', { extractValue: true }) as string }
		: {};
}
