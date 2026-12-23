import {
	NodeOperationError,
	type IDataObject,
	type IExecuteFunctions,
	type INodeExecutionData,
	type ResourceMapperValue,
} from 'n8n-workflow';
import {
	apiError,
	isError,
	PATIENCE,
	problemOf,
	sendPatiently,
	type ApiResponse,
} from '../shared/api';
import { FieldValueError, toRow } from '../shared/fields';
import { templatePath, type Template } from '../shared/templates';
import { jobUrl } from '../shared/links';
import { idempotencyKey, keyAfter } from './idempotency';

const DOWNLOAD_TIMEOUT = 120_000;
const FILE_FIELD = 'data';
const STILL_BEING_MADE = 'SYNC_TIMEOUT';
/** Failures that may go away by themselves. */
const WORTH_ANOTHER_TRY = ['INTERNAL', 'IMAGE_FETCH_FAILED', 'TIMEOUT'];
const TRIES = 2;

const FILE_TYPES: Record<string, string> = {
	PDF: 'application/pdf',
	PDF_A_1B: 'application/pdf',
	PDF_A_2B: 'application/pdf',
	PDF_A_3B: 'application/pdf',
	PDF_A_4: 'application/pdf',
	DOCX: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
	ODT: 'application/vnd.oasis.opendocument.text',
	HTML: 'text/html',
};

interface GeneratedDocument {
	id: string;
	status: string;
	filename: string;
	downloadUrl?: string;
	expiresAt?: string;
	error?: { code: string; message: string };
}

interface Result {
	job: { id: string; createdAt: string };
	documents: GeneratedDocument[];
}

interface LoadedTemplate {
	template: Template;
	/** When this run read the template, by WhaleDoc's clock. Not a number when WhaleDoc didn't say. */
	readAt: number;
}

export type TemplateCache = Map<string, LoadedTemplate>;

interface Options {
	filename?: string;
	binaryPropertyName?: string;
}

export async function generateDocument(
	context: IExecuteFunctions,
	itemIndex: number,
	templates: TemplateCache,
): Promise<INodeExecutionData> {
	const deadline = Date.now() + PATIENCE;
	const { template, readAt } = await loadTemplate(context, itemIndex, templates, deadline);
	const format = context.getNodeParameter('outputFormat', itemIndex) as string;
	const options = context.getNodeParameter('options', itemIndex, {}) as Options;

	const request: IDataObject = {
		templateId: template.id,
		outputFormat: format,
		...(options.filename ? { filenamePattern: options.filename } : {}),
		data: [readRow(context, itemIndex, template)],
	};
	const { job, documents } = await makeDocument(context, itemIndex, request, readAt, deadline);
	const [document] = documents;
	const fileField = options.binaryPropertyName || FILE_FIELD;

	return {
		json: {
			documentId: document.id,
			jobId: job.id,
			filename: document.filename,
			downloadUrl: document.downloadUrl,
			expiresAt: document.expiresAt,
		},
		binary: { [fileField]: await download(context, itemIndex, document, FILE_TYPES[format]) },
		pairedItem: { item: itemIndex },
	};
}

/** The template as it is now, read once for all the items of a run. */
async function loadTemplate(
	context: IExecuteFunctions,
	itemIndex: number,
	templates: TemplateCache,
	deadline: number,
): Promise<LoadedTemplate> {
	const id = context.getNodeParameter('templateId', itemIndex, '', {
		extractValue: true,
	}) as string;
	const known = templates.get(id);

	if (known) {
		return known;
	}

	const response = await sendPatiently<Template>(
		context,
		{ method: 'GET', path: templatePath(id) },
		deadline,
		context.getExecutionCancelSignal(),
	);

	if (isError(response)) {
		throw apiError(context, response, itemIndex);
	}

	const loaded = {
		template: response.body,
		readAt: Date.parse(response.headers.date ?? ''),
	};
	templates.set(id, loaded);
	return loaded;
}

function readRow(context: IExecuteFunctions, itemIndex: number, template: Template): IDataObject {
	// Read as a whole: n8n would turn an empty number into 0, and refuse a required value that came out empty
	const filledIn = context.getNodeParameter('fields', itemIndex) as ResourceMapperValue;
	const asWritten = context.getNode().parameters.fields as ResourceMapperValue | undefined;

	try {
		return toRow(
			template.fields,
			{
				values: (filledIn.value ?? {}) as IDataObject,
				written: (asWritten?.value ?? {}) as IDataObject,
				known: (asWritten?.schema ?? []).map(({ id }) => id),
			},
			context.getTimezone(),
		);
	} catch (error) {
		if (error instanceof FieldValueError) {
			throw new NodeOperationError(context.getNode(), error.message, { itemIndex });
		}
		throw new NodeOperationError(context.getNode(), error as Error, { itemIndex });
	}
}

/**
 * Sends the request until its document is there. A failure from before this run started doesn't count as a try: the
 * cause may be fixed since.
 */
async function makeDocument(
	context: IExecuteFunctions,
	itemIndex: number,
	request: IDataObject,
	runStartedAt: number,
	deadline: number,
): Promise<Result> {
	const firstKey = idempotencyKey(context, itemIndex);
	let key = firstKey;
	let tries = 0;

	for (;;) {
		const result = await askForDocument(context, itemIndex, request, key, deadline);
		const [document] = result.documents;

		if (document.status === 'SUCCEEDED') {
			return result;
		}

		// Also when a time is missing, or the tries would have no end
		const madeInThisRun = !(Date.parse(result.job.createdAt) < runStartedAt);

		if (madeInThisRun) {
			tries++;
		}

		const giveUp =
			madeInThisRun && (tries >= TRIES || !WORTH_ANOTHER_TRY.includes(document.error?.code ?? ''));

		if (giveUp || isOver(context, deadline)) {
			throw new NodeOperationError(
				context.getNode(),
				document.error?.message ?? 'This document could not be made.',
				{ itemIndex, description: `See the job in WhaleDoc: ${jobUrl(result.job.id)}` },
			);
		}

		key = keyAfter(firstKey, result.job.id);
	}
}

/** One document, asked for with the same key until it is ready. */
async function askForDocument(
	context: IExecuteFunctions,
	itemIndex: number,
	request: IDataObject,
	key: string,
	deadline: number,
): Promise<Result> {
	let response: ApiResponse;

	do {
		response = await sendPatiently(
			context,
			{
				method: 'POST',
				path: '/documents/generate/sync',
				headers: { 'Idempotency-Key': key },
				body: request,
			},
			deadline,
			context.getExecutionCancelSignal(),
		);
	} while (isStillBeingMade(response) && !isOver(context, deadline));

	if (isError(response)) {
		throw apiError(context, response, itemIndex);
	}

	return response.body as unknown as Result;
}

/** Whether the time is up or a person stopped the execution. */
function isOver(context: IExecuteFunctions, deadline: number): boolean {
	return Date.now() >= deadline || context.getExecutionCancelSignal()?.aborted === true;
}

function isStillBeingMade(response: ApiResponse): boolean {
	return isError(response) && problemOf(response).code === STILL_BEING_MADE;
}

async function download(
	context: IExecuteFunctions,
	itemIndex: number,
	{ downloadUrl, filename }: GeneratedDocument,
	mimeType: string | undefined,
) {
	if (!downloadUrl) {
		throw new NodeOperationError(
			context.getNode(),
			'The document was made by an earlier try, and its file was deleted in WhaleDoc since',
			{ itemIndex, description: 'Start the workflow again to make a new document.' },
		);
	}

	// The link works without the API key, which is never sent along
	const response = await context.helpers.httpRequest({
		url: downloadUrl,
		encoding: 'arraybuffer',
		timeout: DOWNLOAD_TIMEOUT,
		returnFullResponse: true,
		ignoreHttpStatusErrors: true,
	});

	if (isError({ ...response, status: response.statusCode })) {
		throw new NodeOperationError(
			context.getNode(),
			`The document was made, but its file couldn't be downloaded (status ${response.statusCode})`,
			{ itemIndex, description: 'Retry this execution to get the same document again.' },
		);
	}

	return await context.helpers.prepareBinaryData(
		Buffer.from(response.body as ArrayBuffer),
		filename,
		mimeType,
	);
}
