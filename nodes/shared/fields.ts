import {
	tryToParseDateTime,
	type FieldType,
	type IDataObject,
	type ResourceMapperField,
} from 'n8n-workflow';

/** What a template's placeholder takes. Types WhaleDoc adds later are handled as TEXT. */
export interface TemplateField {
	name: string;
	type: string;
	required?: boolean;
	pairs?: boolean;
	fields?: TemplateField[];
}

/** A field as the step shows it: a group's values are fields of their own, named `customer.name`. */
interface StepField {
	path: string[];
	field: TemplateField;
}

export interface FilledIn {
	/** The values of this run, expressions worked out. */
	values: IDataObject;
	/** The same as written in the step: empty for a field nobody filled in. */
	written: IDataObject;
	/** The names of the fields the step was set up with. */
	known: string[];
}

/** A value that doesn't fit its field. */
export class FieldValueError extends Error {}

const FIELD_TYPES: Record<string, FieldType> = {
	NUMBER: 'number',
	DATE: 'dateTime',
	DATE_TIME: 'dateTime',
	YES_NO: 'boolean',
	LIST: 'array',
};

const NAME_SEPARATOR = '.';
const NUMBER = /^-?\d+(\.\d+)?$/;
const PLAIN_DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_FORMAT = 'yyyy-MM-dd';
const DATE_TIME_FORMAT = "yyyy-MM-dd'T'HH:mm:ss";

export function toStepInputs(fields: TemplateField[]): ResourceMapperField[] {
	return flatten(fields).map(({ path, field }) => ({
		id: path.join(NAME_SEPARATOR),
		displayName: path.join(NAME_SEPARATOR) + hintOf(field),
		type: field.pairs ? 'object' : (FIELD_TYPES[field.type] ?? 'string'),
		required: field.required ?? false,
		defaultMatch: false,
		display: true,
	}));
}

/**
 * The row to send for one document. Every field is sent, as empty when it holds nothing. Left out are a required field
 * nobody filled in and a list the template got after the step was set up: WhaleDoc refuses the document then, instead
 * of making it with a gap.
 */
export function toRow(
	fields: TemplateField[],
	{ values, written, known }: FilledIn,
	timezone: string,
): IDataObject {
	const row: IDataObject = {};

	for (const { path, field } of flatten(fields)) {
		const name = path.join(NAME_SEPARATOR);
		const leftOut =
			field.type === 'LIST' ? !known.includes(name) : field.required && isEmpty(written[name]);

		if (!leftOut) {
			put(row, path, toValue(name, field, values[name], timezone));
		}
	}

	return row;
}

function flatten(fields: TemplateField[], parents: string[] = []): StepField[] {
	return fields.flatMap((field) => {
		const path = [...parents, field.name];
		return field.type === 'GROUP' ? flatten(field.fields ?? [], path) : [{ path, field }];
	});
}

function hintOf({ type, pairs }: TemplateField): string {
	if (pairs) return ' (JSON object)';
	if (type === 'LIST') return ' (JSON list)';
	if (type === 'PICTURE') return ' (picture link)';
	return '';
}

function put(row: IDataObject, path: string[], value: unknown) {
	const parents = path.slice(0, -1);
	const group = parents.reduce<IDataObject>((parent, name) => {
		if (!Object.prototype.hasOwnProperty.call(parent, name)) define(parent, name, {});
		return parent[name] as IDataObject;
	}, row);
	define(group, path[path.length - 1], value);
}

/** Sets a field of the object itself whatever its name is, `__proto__` included. */
function define(target: IDataObject, name: string, value: unknown) {
	Object.defineProperty(target, name, {
		value,
		enumerable: true,
		configurable: true,
		writable: true,
	});
}

function toValue(name: string, field: TemplateField, value: unknown, timezone: string): unknown {
	if (field.type === 'LIST') {
		return field.pairs ? toPairs(name, value) : toList(name, value);
	}

	if (isEmpty(value)) return '';

	switch (field.type) {
		case 'NUMBER':
			return toNumber(name, value);
		case 'YES_NO':
			return toYesNo(name, value);
		case 'DATE':
			return toDate(name, value, timezone);
		case 'DATE_TIME':
			return parseDate(name, value, timezone).setZone(timezone).toFormat(DATE_TIME_FORMAT);
		default:
			return typeof value === 'string' ? value : toText(value);
	}
}

function isEmpty(value: unknown): boolean {
	return value === undefined || value === null || value === '';
}

function toText(value: unknown): string {
	const json = JSON.stringify(value);
	// A date becomes its ISO text, without the quotes
	return json.startsWith('"') ? (JSON.parse(json) as string) : json;
}

/** Text stays text, or a long number would lose digits. */
function toNumber(name: string, value: unknown): number | string {
	if (typeof value === 'number' && Number.isFinite(value)) return value;

	const text = String(value).trim();
	if (text === '') return '';
	if (NUMBER.test(text)) return text;

	throw new FieldValueError(`'${name}' takes a number such as 1234.50, not '${shorten(value)}'`);
}

function toYesNo(name: string, value: unknown): boolean {
	const text = String(value).trim().toLowerCase();
	if (text === 'true') return true;
	if (text === 'false') return false;

	throw new FieldValueError(`'${name}' takes true or false, not '${shorten(value)}'`);
}

function toDate(name: string, value: unknown, timezone: string): string {
	if (typeof value === 'string' && PLAIN_DATE.test(value.trim())) return value.trim();

	const date = parseDate(name, value, timezone);
	// Midnight is how a date without a time is stored: its day is meant as written, in any time zone
	const isDay = date.valueOf() === date.startOf('day').valueOf();
	return (isDay ? date : date.setZone(timezone)).toFormat(DATE_FORMAT);
}

function parseDate(name: string, value: unknown, timezone: string) {
	const date = tryOrNothing(() => tryToParseDateTime(value, timezone));
	if (date) return date;

	throw new FieldValueError(
		`'${name}' takes a date such as 2026-11-29 or 2026-11-29T14:30:00, not '${shorten(value)}'`,
	);
}

function toList(name: string, value: unknown): unknown[] {
	const list = isEmpty(value) ? [] : fromJson(value);
	if (Array.isArray(list)) return list;

	throw new FieldValueError(`'${name}' takes a list as JSON, such as [{"name": "Desk"}]`);
}

function toPairs(name: string, value: unknown): IDataObject {
	const pairs = isEmpty(value) ? {} : fromJson(value);
	if (typeof pairs === 'object' && pairs !== null && !Array.isArray(pairs)) {
		return pairs as IDataObject;
	}

	throw new FieldValueError(`'${name}' takes names and values as JSON, such as {"Color": "Blue"}`);
}

function fromJson(value: unknown): unknown {
	return typeof value === 'string' ? tryOrNothing(() => JSON.parse(value) as unknown) : value;
}

function tryOrNothing<T>(parse: () => T): T | undefined {
	try {
		return parse();
	} catch {
		return undefined;
	}
}

function shorten(value: unknown): string {
	const text = typeof value === 'string' ? value : toText(value);
	const most = 40;
	return text.length > most ? `${text.slice(0, most)}...` : text;
}
