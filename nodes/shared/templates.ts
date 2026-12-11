import type {
	IDataObject,
	ILoadOptionsFunctions,
	INodeListSearchItems,
	INodeListSearchResult,
	INodeProperties,
} from 'n8n-workflow';
import { read } from './api';
import type { TemplateField } from './fields';

const PAGE_SIZE = 100;
/** Enough names to fill the list before the next page is asked for. */
const ENOUGH = 50;

interface TemplateSummary {
	id: string;
	name: string;
	status: string;
}

interface TemplatePage extends IDataObject {
	data: Array<TemplateSummary & IDataObject>;
	totalPages: number;
}

export interface Template {
	id: string;
	name: string;
	fields: TemplateField[];
}

export const templatePath = (templateId: string) => `/templates/${encodeURIComponent(templateId)}`;

/** The picker for a template, by name or by its id. */
export const templateProperty: INodeProperties = {
	displayName: 'Template',
	name: 'templateId',
	type: 'resourceLocator',
	default: { mode: 'list', value: '' },
	required: true,
	modes: [
		{
			displayName: 'From List',
			name: 'list',
			type: 'list',
			placeholder: 'Choose a template...',
			typeOptions: { searchListMethod: 'searchTemplates', searchable: true },
		},
		{
			displayName: 'ID',
			name: 'id',
			type: 'string',
			placeholder: 'e.g. 01a17faf-df4e-7364-9c1e-5b2a8d0f4e21',
			validation: [
				{
					type: 'regex',
					properties: {
						regex: '[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}',
						errorMessage: 'A template ID looks like 01a17faf-df4e-7364-9c1e-5b2a8d0f4e21',
					},
				},
			],
		},
	],
};

/** The published templates whose name holds the filter, newest first. */
export async function searchTemplates(
	this: ILoadOptionsFunctions,
	filter?: string,
	paginationToken?: string,
): Promise<INodeListSearchResult> {
	const wanted = filter?.trim().toLowerCase() ?? '';
	const results: INodeListSearchItems[] = [];
	let page = Number(paginationToken ?? 0);
	let totalPages = 0;

	do {
		const answer = await read<TemplatePage>(this, {
			method: 'GET',
			path: '/templates',
			qs: { page, size: PAGE_SIZE },
		});
		results.push(
			...answer.data
				.filter(({ status, name }) => status === 'PUBLISHED' && name.toLowerCase().includes(wanted))
				.map(({ id, name }) => ({ name, value: id })),
		);
		totalPages = answer.totalPages;
		page++;
	} while (page < totalPages && results.length < ENOUGH);

	return { results, paginationToken: page < totalPages ? String(page) : undefined };
}
