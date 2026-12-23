/** A channel Postdot publishes on over HTTP: connecting it needs no account elsewhere. */
export const webhookProfile = {
    id: 'launch-webhook',
    version: 1,
    origin: 'custom',
    contentSchema: {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        properties: { body: { type: 'string', minLength: 1, maxLength: 4000 } },
        required: ['body'],
        additionalProperties: false,
    },
    fieldBindings: [{ id: 'body', semantic: 'primary_text', path: '/body' }],
    capabilities: {
        revision: 'launch-webhook-v1',
        textFields: [
            {
                bindingId: 'body',
                acceptedSourceFormats: ['plain_text', 'markdown'],
                maxLength: 4000,
            },
        ],
        mediaFields: [],
        relations: [],
    },
    execution: {
        kind: 'declarative_http',
        contractId: 'launch-webhook',
        revision: 'v1',
        mode: 'postdot_webhook',
    },
}
