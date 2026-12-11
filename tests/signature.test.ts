import { describe, expect, it } from 'vitest';
import { isFromWhaleDoc, sign } from '../nodes/WhaleDocTrigger/signature';

// The published example of the Standard Webhooks libraries
const EXAMPLE = 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw';
const REQUEST = {
	id: 'msg_p5jXN8AQM9LWM0D4loKWxJek',
	timestamp: '1614265330',
	signatures: 'v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=',
	body: Buffer.from('{"test": 2432232314}'),
};
const SENT_AT = 1_614_265_330_000;
const MINUTE = 60_000;

describe('isFromWhaleDoc', () => {
	it('accepts a genuine request', () => {
		expect(isFromWhaleDoc(REQUEST, EXAMPLE, SENT_AT)).toBe(true);
	});

	it('accepts a request when one of its signatures is right', () => {
		const signatures = `v1,bm90IHRoaXMgb25l ${REQUEST.signatures}`;

		expect(isFromWhaleDoc({ ...REQUEST, signatures }, EXAMPLE, SENT_AT)).toBe(true);
	});

	it.each([
		['another body', { body: Buffer.from('{"test": 1}') }],
		['another id', { id: 'msg_other' }],
		['another time', { timestamp: '1614265331' }],
		['no id', { id: '' }],
		['no time', { timestamp: '' }],
		['a time that is no number', { timestamp: 'now' }],
		['no signature', { signatures: '' }],
		['a signature of another version', { signatures: REQUEST.signatures.replace('v1', 'v2') }],
	])('refuses %s', (_, change) => {
		expect(isFromWhaleDoc({ ...REQUEST, ...change }, EXAMPLE, SENT_AT)).toBe(false);
	});

	it('refuses a signature made with another secret', () => {
		const signatures = sign(REQUEST, 'whsec_b3RoZXI=');

		expect(isFromWhaleDoc({ ...REQUEST, signatures }, EXAMPLE, SENT_AT)).toBe(false);
	});

	it.each([
		[4, true],
		[-4, true],
		[6, false],
		[-6, false],
	])('when the request is %i minutes old, the answer is %s', (minutes, accepted) => {
		expect(isFromWhaleDoc(REQUEST, EXAMPLE, SENT_AT + minutes * MINUTE)).toBe(accepted);
	});
});
