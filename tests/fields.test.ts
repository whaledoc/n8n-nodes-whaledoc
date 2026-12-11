import { describe, expect, it } from 'vitest';
import { toRow, toStepInputs, type TemplateField } from '../nodes/shared/fields';

const STOCKHOLM = 'Europe/Stockholm';

const rowOf = (field: TemplateField, value: unknown) =>
	toRow(
		[field],
		{
			values: { [field.name]: value as string },
			written: { [field.name]: '={{ $json.value }}' },
			known: [field.name],
		},
		STOCKHOLM,
	);

describe('toStepInputs', () => {
	it('shows the values of a group as fields of their own', () => {
		const inputs = toStepInputs([
			{ name: 'customer', type: 'GROUP', fields: [{ name: 'name', type: 'TEXT', required: true }] },
		]);

		expect(inputs).toEqual([
			expect.objectContaining({ id: 'customer.name', type: 'string', required: true }),
		]);
	});

	it.each([
		['TEXT', 'string'],
		['NUMBER', 'number'],
		['DATE', 'dateTime'],
		['DATE_TIME', 'dateTime'],
		['YES_NO', 'boolean'],
		['LIST', 'array'],
		['PICTURE', 'string'],
		['A_TYPE_ADDED_LATER', 'string'],
	])('shows %s as %s', (type, shown) => {
		expect(toStepInputs([{ name: 'field', type }])[0].type).toBe(shown);
	});

	it('shows names and values as an object', () => {
		const [input] = toStepInputs([{ name: 'details', type: 'LIST', pairs: true }]);

		expect(input).toMatchObject({ type: 'object', displayName: 'details (JSON object)' });
	});
});

describe('toRow', () => {
	it('puts the values of a group back in the group', () => {
		const fields = [
			{
				name: 'customer',
				type: 'GROUP',
				fields: [
					{ name: 'name', type: 'TEXT' },
					{ name: 'city', type: 'TEXT' },
				],
			},
		];
		const values = { 'customer.name': 'John Doe', 'customer.city': 'Stockholm' };

		expect(toRow(fields, { values, written: values, known: [] }, STOCKHOLM)).toEqual({
			customer: { name: 'John Doe', city: 'Stockholm' },
		});
	});

	it.each([
		['TEXT', 42, '42'],
		['NUMBER', 12.5, 12.5],
		['NUMBER', '12345678901234567890.10', '12345678901234567890.10'],
		['YES_NO', 'TRUE', true],
		['YES_NO', false, false],
		['LIST', '[{"name": "Desk"}]', [{ name: 'Desk' }]],
		['LIST', [1, 2], [1, 2]],
	])('sends %s %j as %j', (type, value, sent) => {
		expect(rowOf({ name: 'field', type }, value)).toEqual({ field: sent });
	});

	it.each([
		['a day', '2026-11-29', '2026-11-29'],
		['the day of midnight in UTC', '2026-11-29T00:00:00.000Z', '2026-11-29'],
		['the day of midnight elsewhere', '2026-11-29T00:00:00.000-08:00', '2026-11-29'],
		['the day a moment has in the time zone of the workflow', '2026-11-29T23:30:00Z', '2026-11-30'],
		['the day of a date object', new Date('2026-11-29T23:30:00Z'), '2026-11-30'],
	])('sends %s', (_, value, sent) => {
		expect(rowOf({ name: 'field', type: 'DATE' }, value)).toEqual({ field: sent });
	});

	it('sends a date with its time in the time zone of the workflow', () => {
		expect(rowOf({ name: 'field', type: 'DATE_TIME' }, '2026-11-29T13:30:00Z')).toEqual({
			field: '2026-11-29T14:30:00',
		});
	});

	it.each([
		['NUMBER', 'twelve', /takes a number/],
		['NUMBER', '1,234.50', /takes a number/],
		['YES_NO', 'maybe', /takes true or false/],
		['DATE', 'next week', /takes a date/],
		['LIST', '{"name": "Desk"}', /takes a list/],
		['LIST', 'Desk, chair', /takes a list/],
	])('refuses %s %j', (type, value, message) => {
		expect(() => rowOf({ name: 'field', type }, value)).toThrow(message);
	});

	it('sends what came out empty as empty', () => {
		const fields = [
			{ name: 'note', type: 'TEXT' },
			{ name: 'price', type: 'NUMBER', required: true },
			{ name: 'items', type: 'LIST', required: true },
			{ name: 'details', type: 'LIST', pairs: true },
		];
		const written = { price: '={{ $json.price }}' };
		const known = ['note', 'price', 'items', 'details'];

		expect(toRow(fields, { values: { price: null }, written, known }, STOCKHOLM)).toEqual({
			note: '',
			price: '',
			items: [],
			details: {},
		});
	});

	it('leaves out a required field nobody filled in and a list the step never had', () => {
		const fields = [
			{ name: 'name', type: 'TEXT', required: true },
			{ name: 'items', type: 'LIST' },
		];

		expect(toRow(fields, { values: {}, written: {}, known: ['name'] }, STOCKHOLM)).toEqual({});
	});

	it('keeps a field named like a part of every object', () => {
		const row = rowOf({ name: '__proto__', type: 'TEXT' }, 'text');

		expect(JSON.stringify(row)).toBe('{"__proto__":"text"}');
	});
});
