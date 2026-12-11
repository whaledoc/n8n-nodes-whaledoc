import { createHmac, timingSafeEqual } from 'node:crypto';

const SECRET_PREFIX = 'whsec_';
const VERSION = 'v1';
/** How old or how far ahead a request may be, in seconds: a copied one is refused after that. */
const TOLERANCE = 5 * 60;

export interface SignedRequest {
	id: string;
	timestamp: string;
	signatures: string;
	body: Buffer;
}

/** Whether WhaleDoc sent this request, as Standard Webhooks describes the check. */
export function isFromWhaleDoc(request: SignedRequest, secret: string, now = Date.now()): boolean {
	const age = Math.abs(now / 1_000 - Number(request.timestamp));

	if (!request.id || !request.timestamp || !(age <= TOLERANCE)) {
		return false;
	}

	const expected = Buffer.from(sign(request, secret));
	return request.signatures.split(' ').some((signature) => {
		const given = Buffer.from(signature);
		return given.length === expected.length && timingSafeEqual(given, expected);
	});
}

export function sign(
	{ id, timestamp, body }: Omit<SignedRequest, 'signatures'>,
	secret: string,
): string {
	const key = Buffer.from(secret.replace(SECRET_PREFIX, ''), 'base64');
	const signature = createHmac('sha256', key)
		.update(`${id}.${timestamp}.`)
		.update(body)
		.digest('base64');

	return `${VERSION},${signature}`;
}
