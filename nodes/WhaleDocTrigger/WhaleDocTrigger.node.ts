import {
	NodeConnectionTypes,
	type IDataObject,
	type IHookFunctions,
	type INodeType,
	type INodeTypeDescription,
	type IWebhookFunctions,
	type IWebhookResponseData,
} from 'n8n-workflow';
import { CREDENTIAL } from '../shared/api';
import { jobUrl } from '../shared/links';
import { searchTemplates, templateProperty } from '../shared/templates';
import { isFromWhaleDoc } from './signature';
import { subscribe, unsubscribe, type Remembered } from './subscription';

const UNAUTHORIZED = 401;

interface JobEvent extends IDataObject {
	data: { job: { id: string } & IDataObject } & IDataObject;
}

export class WhaleDocTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'WhaleDoc Trigger',
		name: 'whaleDocTrigger',
		icon: { light: 'file:../../icons/whaledoc.svg', dark: 'file:../../icons/whaledoc.svg' },
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["event"] === "job.failed" ? "Job failed" : "Documents ready"}}',
		description: 'Starts the workflow when documents are ready or a job fails in WhaleDoc',
		defaults: { name: 'WhaleDoc Trigger' },
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: CREDENTIAL, required: true }],
		webhooks: [
			{
				name: 'default',
				httpMethod: 'POST',
				responseMode: 'onReceived',
				path: 'webhook',
			},
		],
		properties: [
			{
				displayName: 'Event',
				name: 'event',
				type: 'options',
				noDataExpression: true,
				options: [
					{
						name: 'Documents Ready',
						value: 'job.completed',
						description:
							'A job is done and made at least one document. The documents come with the event when there are up to 25.',
					},
					{
						name: 'Job Failed',
						value: 'job.failed',
						description: 'A job made no documents. The reason comes with the event.',
					},
				],
				default: 'job.completed',
			},
			{
				displayName: 'Start For',
				name: 'mode',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'Every Template', value: 'every' },
					{ name: 'One Template', value: 'one' },
				],
				default: 'every',
				description:
					'Choose one template when this workflow also makes a document, and make that document from a different template. Otherwise the workflow starts itself again and again, and every document counts toward your plan.',
			},
			{
				...templateProperty,
				description: 'The workflow starts only for documents made from this template',
				displayOptions: { show: { mode: ['one'] } },
			},
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add option',
				default: {},
				options: [
					{
						displayName: 'Test With',
						name: 'testWith',
						type: 'options',
						options: [
							{
								name: 'Example Data',
								value: 'example',
								description:
									'The latest event of your workspace, or a made-up one when there is none',
							},
							{
								name: 'The Next Event',
								value: 'next',
								description: 'Wait for a job in WhaleDoc. Your n8n must be open to the internet.',
							},
						],
						default: 'example',
						description: 'What you get when you test this step',
					},
				],
			},
		],
	};

	methods = { listSearch: { searchTemplates } };

	webhookMethods = {
		default: {
			// Asking again gives the same subscription, and starts it over when it was failing
			async checkExists(this: IHookFunctions): Promise<boolean> {
				return false;
			},
			async create(this: IHookFunctions): Promise<boolean> {
				return await subscribe(this);
			},
			async delete(this: IHookFunctions): Promise<boolean> {
				return await unsubscribe(this);
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const headers = this.getHeaderData();
		const { secret } = this.getWorkflowStaticData('node') as Remembered;
		const body = this.getRequestObject().rawBody;

		const isGenuine =
			secret !== undefined &&
			body !== undefined &&
			isFromWhaleDoc(
				{
					id: String(headers['webhook-id'] ?? ''),
					timestamp: String(headers['webhook-timestamp'] ?? ''),
					signatures: String(headers['webhook-signature'] ?? ''),
					body,
				},
				secret,
			);

		if (!isGenuine) {
			this.getResponseObject().status(UNAUTHORIZED).json({ message: 'The signature is not valid' });
			return { noWebhookResponse: true };
		}

		const event = JSON.parse(body.toString('utf8')) as JobEvent;
		return {
			workflowData: [this.helpers.returnJsonArray({ ...event, jobUrl: jobUrl(event.data.job.id) })],
		};
	}
}
