import {
	NodeApiError,
	NodeConnectionTypes,
	NodeOperationError,
	type IExecuteFunctions,
	type ILoadOptionsFunctions,
	type INodeExecutionData,
	type INodeType,
	type INodeTypeDescription,
	type ResourceMapperFields,
} from 'n8n-workflow';
import { CREDENTIAL, read } from '../shared/api';
import { toStepInputs } from '../shared/fields';
import {
	searchTemplates,
	templatePath,
	templateProperty,
	type Template,
} from '../shared/templates';
import { generateDocument, type TemplateCache } from './generateDocument';

export class WhaleDoc implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'WhaleDoc',
		name: 'whaleDoc',
		icon: { light: 'file:../../icons/whaledoc.svg', dark: 'file:../../icons/whaledoc.svg' },
		group: ['output'],
		version: 1,
		subtitle: 'Generate document',
		description: 'Generate a document from a WhaleDoc template',
		defaults: { name: 'WhaleDoc' },
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: CREDENTIAL, required: true }],
		properties: [
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				options: [
					{
						name: 'Generate Document',
						value: 'generate',
						description: 'Generate a document from a published template',
						action: 'Generate document',
					},
				],
				default: 'generate',
			},
			{
				...templateProperty,
				description: 'The published template to make the document from',
			},
			{
				displayName: 'Fields',
				name: 'fields',
				type: 'resourceMapper',
				noDataExpression: true,
				default: { mappingMode: 'defineBelow', value: null },
				required: true,
				description:
					"What goes in the template's placeholders. A date takes its day in the time zone of the workflow. A list takes JSON, such as the items of an earlier node.",
				typeOptions: {
					loadOptionsDependsOn: ['templateId.value'],
					resourceMapper: {
						resourceMapperMethod: 'getFields',
						mode: 'add',
						valuesLabel: 'Fields',
						fieldWords: { singular: 'field', plural: 'fields' },
						addAllFields: true,
						supportAutoMap: false,
						noFieldsError: 'This template has no placeholders to fill in.',
					},
				},
				displayOptions: { hide: { templateId: [''] } },
			},
			{
				displayName: 'File Format',
				name: 'outputFormat',
				type: 'options',
				required: true,
				options: [
					{ name: 'DOCX (Microsoft Word)', value: 'DOCX' },
					{ name: 'HTML', value: 'HTML' },
					{ name: 'ODT (OpenDocument Text)', value: 'ODT' },
					{ name: 'PDF', value: 'PDF' },
					{ name: 'PDF/A-1b', value: 'PDF_A_1B' },
					{ name: 'PDF/A-2b', value: 'PDF_A_2B' },
					{ name: 'PDF/A-3b', value: 'PDF_A_3B' },
					{ name: 'PDF/A-4', value: 'PDF_A_4' },
				],
				default: 'PDF',
				description:
					'The format of the document. PDF/A is a type of PDF made for long-term archiving.',
			},
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add option',
				default: {},
				options: [
					{
						displayName: 'File Name',
						name: 'filename',
						type: 'string',
						default: '',
						placeholder: 'e.g. Offer John Doe',
						description:
							"The document's name, without the ending. Leave it empty to use the template's name.",
					},
					{
						displayName: 'Put Output File in Field',
						name: 'binaryPropertyName',
						type: 'string',
						default: 'data',
						hint: 'The name of the output binary field to put the file in',
					},
				],
			},
		],
	};

	methods = {
		listSearch: { searchTemplates },
		resourceMapping: {
			async getFields(this: ILoadOptionsFunctions): Promise<ResourceMapperFields> {
				const templateId = this.getNodeParameter('templateId', '', {
					extractValue: true,
				}) as string;

				if (!templateId) {
					return { fields: [] };
				}

				const { fields } = await read<Template>(this, {
					method: 'GET',
					path: templatePath(templateId),
				});
				return { fields: toStepInputs(fields) };
			},
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const templates: TemplateCache = new Map();
		const documents: INodeExecutionData[] = [];

		for (let itemIndex = 0; itemIndex < this.getInputData().length; itemIndex++) {
			try {
				documents.push(await generateDocument(this, itemIndex, templates));
			} catch (error) {
				if (!this.continueOnFail()) {
					// Neither wraps an error of its own kind again
					throw error instanceof NodeOperationError
						? new NodeOperationError(this.getNode(), error, { itemIndex })
						: new NodeApiError(this.getNode(), error, { itemIndex });
				}
				documents.push({ json: { error: error.message }, pairedItem: { item: itemIndex } });
			}
		}

		return [documents];
	}
}
