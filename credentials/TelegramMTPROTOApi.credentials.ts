import { ICredentialType, INodeProperties } from 'n8n-workflow'

export class TelegramMTPROTOApi implements ICredentialType {
  name = 'telegramMTPROTOApi'
  displayName = 'Personal Telegram MTPROTO API'
  documentationUrl = 'https://core.telegram.org/api/obtaining_api_id'
  properties: INodeProperties[] = [
    {
      displayName: 'App api_id',
      name: 'apiId',
      type: 'string',
      placeholder: '12348745646878',
      default: '',
      description: 'Your API ID from https://my.telegram.org/apps',
      required: true,
    },
    {
      displayName: 'App api_hash',
      name: 'apiHash',
      type: 'string',
      placeholder: '17d2f8ab587',
      default: '',
      description: 'Your API Hash from https://my.telegram.org/apps',
      required: true,
    },
    {
      displayName: 'Phone Number',
      name: 'phoneNumber',
      type: 'string',
      placeholder: '+1234567890',
      default: '',
      description:
        'Your phone number associated with the Telegram account (in international format)',
      required: true,
    },
    {
      displayName: 'Session String',
      name: 'sessionString',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      description:
        'Your session string. Run <code>bun run test:connection</code> in the repo to generate one.',
      required: true,
    },
  ]
  // Note: credential test is done via the "Get Me" operation in the action node.
  // No HTTP-based test here — Telegram authentication requires a live MTProto connection.
}
