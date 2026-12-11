import type {
	IAuthenticateGeneric,
	Icon,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class WhaleDocApi implements ICredentialType {
	name = 'whaleDocApi';

	displayName = 'WhaleDoc API';

	icon: Icon = { light: 'file:../icons/whaledoc.svg', dark: 'file:../icons/whaledoc.svg' };

	documentationUrl = 'https://docs.whaledoc.io/integrations/n8n/#connect-whaledoc';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			placeholder: 'wdk_...',
			description:
				'In WhaleDoc, open Settings, Integrations and choose Connect on n8n to create a key. Documents go to the workspace the key belongs to.',
		},
		{
			displayName: 'API Address',
			name: 'baseUrl',
			type: 'hidden',
			default: 'https://api.whaledoc.io',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '=Bearer {{$credentials.apiKey}}',
				'API-Version': '1',
			},
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: '={{$credentials.baseUrl}}',
			url: '/workspace',
			method: 'GET',
		},
		rules: [
			{
				type: 'responseCode',
				properties: {
					value: 401,
					message: "WhaleDoc doesn't accept this key. It is wrong or was revoked.",
				},
			},
		],
	};
}
