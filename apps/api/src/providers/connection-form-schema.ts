import { Type } from 'typebox'

/** Kept apart from the forms: the provider bodies those read import the project models. */
export const connectionFormSchema = Type.Object(
    {
        method: Type.Union([Type.Literal('link'), Type.Literal('token')], {
            description:
                'link: create a connection link and let the account owner open it. token: send the fields to the provider’s connect route.',
        }),
        ready: Type.Boolean({
            description:
                'False when the installation still needs an application for this provider before anybody can connect.',
        }),
        fields: Type.Array(
            Type.Object({
                name: Type.String({ minLength: 1 }),
                required: Type.Boolean(),
                secret: Type.Boolean({ description: 'Never shown back once it is saved.' }),
                kind: Type.Union([
                    Type.Literal('text'),
                    Type.Literal('number'),
                    Type.Literal('list'),
                ]),
            })
        ),
    },
    {
        description:
            'How an account is connected to a channel with this preset; absent when it is published by hand or over plain HTTP.',
    }
)
