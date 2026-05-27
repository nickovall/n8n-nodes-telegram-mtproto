import {
  IDataObject,
  IExecuteFunctions,
  INodeExecutionData,
  INodeType,
  INodeTypeDescription,
  NodeOperationError,
} from 'n8n-workflow'
import {
  TelegramConnectionManager,
  TelegramCredentials,
} from '../TelegramApiTrigger/TelegramConnectionManager'

// Action node that reuses the same MTProto credential and singleton connection
// manager as the trigger node, so the session string is shared.
export class TelegramApiAction implements INodeType {
  description: INodeTypeDescription = {
    displayName: 'Telegram MTPROTO API',
    // eslint-disable-next-line n8n-nodes-base/node-class-description-name-miscased
    name: 'telegramApiAction',
    icon: { light: 'file:TelegramApiAction.svg', dark: 'file:TelegramApiAction.svg' },
    group: ['transform'],
    version: 1,
    description:
      'Read messages and chat metadata from Telegram channels/chats using MTPROTO API',
    defaults: {
      name: 'Telegram MTPROTO Read',
    },
    inputs: ['main'],
    outputs: ['main'],
    credentials: [
      {
        name: 'telegramMTPROTOApi',
        required: true,
      },
    ],
    properties: [
      {
        displayName: 'Operation',
        name: 'operation',
        type: 'options',
        noDataExpression: true,
        options: [
          {
            name: 'Get Chat History',
            value: 'getHistory',
            description: 'Fetch the latest N messages from a chat/channel',
            action: 'Get chat history',
          },
          {
            name: 'Get Chat Info',
            value: 'getChat',
            description: 'Resolve chat metadata (id, title, type)',
            action: 'Get chat info',
          },
          {
            name: 'List My Dialogs',
            value: 'getDialogs',
            description: 'List all chats/channels the account is subscribed to',
            action: 'List dialogs',
          },
          {
            name: 'Send Message',
            value: 'sendMessage',
            description: 'Send a text message to a chat (or "me" for Saved Messages)',
            action: 'Send message',
          },
        ],
        default: 'getHistory',
      },
      {
        displayName: 'Chat',
        name: 'chat',
        type: 'string',
        default: '',
        required: true,
        displayOptions: { show: { operation: ['getHistory', 'getChat', 'sendMessage'] } },
        placeholder: 'username  or  1974691956  or  -1001234567890',
        description:
          'Username (without @) or numeric user/chat ID. Supports {{ $json.field }} expressions.',
      },
      {
        displayName: 'Message Text',
        name: 'messageText',
        type: 'string',
        default: '',
        required: true,
        typeOptions: { rows: 4 },
        displayOptions: { show: { operation: ['sendMessage'] } },
        description: 'Text to send. Plain text or Markdown.',
      },
      {
        displayName: 'Parse Mode',
        name: 'parseMode',
        type: 'options',
        displayOptions: { show: { operation: ['sendMessage'] } },
        options: [
          { name: 'None', value: 'none' },
          { name: 'Markdown', value: 'Markdown' },
          { name: 'HTML', value: 'HTML' },
        ],
        default: 'none',
      },
      {
        displayName: 'Disable Web Preview',
        name: 'disableWebPreview',
        type: 'boolean',
        default: true,
        displayOptions: { show: { operation: ['sendMessage'] } },
      },
      {
        displayName: 'Dialog Type Filter',
        name: 'dialogFilter',
        type: 'multiOptions',
        displayOptions: { show: { operation: ['getDialogs'] } },
        options: [
          { name: 'Channel (broadcast)', value: 'channel' },
          { name: 'Supergroup', value: 'supergroup' },
          { name: 'Group', value: 'group' },
          { name: 'User (DM)', value: 'user' },
          { name: 'Bot', value: 'bot' },
        ],
        default: ['channel'],
        description: 'Only return dialogs of these types',
      },
      {
        displayName: 'Dialog Limit',
        name: 'dialogLimit',
        type: 'number',
        default: 200,
        typeOptions: { minValue: 1, maxValue: 500 },
        displayOptions: { show: { operation: ['getDialogs'] } },
        description: 'Maximum dialogs to fetch (most recent first)',
      },
      {
        displayName: 'Limit',
        name: 'limit',
        type: 'number',
        default: 20,
        typeOptions: { minValue: 1, maxValue: 100 },
        displayOptions: { show: { operation: ['getHistory'] } },
        description: 'Number of most recent messages to fetch (max 100)',
      },
      {
        displayName: 'Min Message ID',
        name: 'minId',
        type: 'number',
        default: 0,
        displayOptions: { show: { operation: ['getHistory'] } },
        description:
          'Only return messages with id greater than this value (0 = no filter). Useful for incremental fetches.',
      },
      {
        displayName: 'Output Format',
        name: 'outputFormat',
        type: 'options',
        options: [
          {
            name: 'Simplified',
            value: 'simple',
            description: 'Flat fields ready for downstream filtering',
          },
          { name: 'Full Raw', value: 'raw', description: 'Full gramjs message object' },
        ],
        default: 'simple',
        displayOptions: { show: { operation: ['getHistory'] } },
      },
    ],
  }

  async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
    const credentials = (await this.getCredentials(
      'telegramMTPROTOApi'
    )) as TelegramCredentials

    const connectionManager = TelegramConnectionManager.getInstance()
    let client
    try {
      client = await connectionManager.getClient(credentials)
    } catch (error) {
      throw new NodeOperationError(
        this.getNode(),
        `Failed to connect to Telegram: ${
          (error as Error).message
        }. Make sure the credential has a valid session string.`
      )
    }

    const items = this.getInputData()
    const returnData: INodeExecutionData[] = []

    // If no input items, still run once with default parameters
    const iterations = items.length === 0 ? 1 : items.length

    for (let i = 0; i < iterations; i++) {
      const operation = this.getNodeParameter('operation', i) as string

      // getDialogs - no chat param needed
      if (operation === 'getDialogs') {
        const dialogFilter = this.getNodeParameter('dialogFilter', i, [
          'channel',
        ]) as string[]
        const dialogLimit = this.getNodeParameter('dialogLimit', i, 200) as number

        const dialogs = await client.getDialogs({ limit: dialogLimit })

        for (const d of dialogs) {
          const entity = d.entity as any
          if (!entity) continue

          let dialogType: string
          if (entity.bot === true) dialogType = 'bot'
          else if (entity.className === 'User') dialogType = 'user'
          else if (entity.broadcast === true) dialogType = 'channel'
          else if (entity.megagroup === true) dialogType = 'supergroup'
          else if (entity.className === 'Chat') dialogType = 'group'
          else dialogType = (entity.className || 'unknown').toLowerCase()

          if (dialogFilter.length && !dialogFilter.includes(dialogType)) continue

          returnData.push({
            json: {
              id: entity.id?.toString() ?? null,
              type: dialogType,
              username: entity.username ?? null,
              title: entity.title ?? entity.firstName ?? null,
              first_name: entity.firstName ?? null,
              last_name: entity.lastName ?? null,
              participants_count: entity.participantsCount ?? null,
              verified: entity.verified ?? false,
              scam: entity.scam ?? false,
              unread_count: d.unreadCount ?? 0,
              last_message_date: d.message?.date
                ? new Date(d.message.date * 1000).toISOString()
                : null,
              last_message_text:
                (d.message as any)?.message?.slice(0, 200) ?? null,
              link: entity.username ? `https://t.me/${entity.username}` : null,
              for_whitelist: entity.username
                ? `'${entity.username}'`
                : `${entity.id?.toString()}`,
            } as IDataObject,
            pairedItem: items.length ? { item: i } : undefined,
          })
        }
        continue
      }

      const chatRaw = String(this.getNodeParameter('chat', i) ?? '').trim()

      if (!chatRaw) {
        throw new NodeOperationError(this.getNode(), 'Chat parameter is required', { itemIndex: i })
      }

      // Resolve chat - numeric id vs username
      let peer
      try {
        if (/^-?\d+$/.test(chatRaw)) {
          peer = await client.getEntity(parseInt(chatRaw, 10) as unknown as any)
        } else {
          peer = await client.getEntity(chatRaw.replace(/^@/, ''))
        }
      } catch (error) {
        throw new NodeOperationError(
          this.getNode(),
          `Cannot resolve chat "${chatRaw}": ${(error as Error).message}`,
          { itemIndex: i }
        )
      }

      const chatMeta = {
        id: (peer as any).id?.toString() ?? null,
        username: (peer as any).username ?? null,
        title: (peer as any).title ?? (peer as any).firstName ?? null,
        type:
          (peer as any).broadcast === true
            ? 'channel'
            : (peer as any).megagroup === true
              ? 'supergroup'
              : (peer as any).className?.toLowerCase() ?? 'unknown',
      }

      if (operation === 'getChat') {
        returnData.push({
          json: { chat: chatMeta, raw: peer as unknown as IDataObject } as IDataObject,
          pairedItem: items.length ? { item: i } : undefined,
        })
        continue
      }

      if (operation === 'sendMessage') {
        const text = this.getNodeParameter('messageText', i) as string
        const parseMode = this.getNodeParameter('parseMode', i, 'none') as string
        const disablePreview = this.getNodeParameter('disableWebPreview', i, true) as boolean

        const sendOpts: IDataObject = {
          message: text,
          linkPreview: !disablePreview,
        }
        if (parseMode && parseMode !== 'none') {
          sendOpts.parseMode = parseMode.toLowerCase()
        }

        const sent = await client.sendMessage(peer, sendOpts as any)

        returnData.push({
          json: {
            ok: true,
            message_id: sent.id,
            chat: chatMeta,
            sent_text: text,
            date: sent.date,
          } as IDataObject,
          pairedItem: items.length ? { item: i } : undefined,
        })
        continue
      }

      // getHistory
      const limit = this.getNodeParameter('limit', i) as number
      const minId = this.getNodeParameter('minId', i) as number
      const outputFormat = this.getNodeParameter('outputFormat', i) as string

      const opts: IDataObject = { limit }
      if (minId > 0) opts.minId = minId

      const messages = await client.getMessages(peer, opts as any)

      for (const msg of messages) {
        if (outputFormat === 'raw') {
          returnData.push({
            json: {
              chat: chatMeta,
              message: JSON.parse(JSON.stringify(msg)) as IDataObject,
            },
            pairedItem: items.length ? { item: i } : undefined,
          })
        } else {
          returnData.push({
            json: {
              id: msg.id,
              chat_id: chatMeta.id,
              chat_username: chatMeta.username,
              chat_title: chatMeta.title,
              chat_type: chatMeta.type,
              text: msg.message ?? '',
              date: msg.date,
              date_iso: msg.date ? new Date(msg.date * 1000).toISOString() : null,
              has_media: !!msg.media,
              views: (msg as any).views ?? null,
              forwards: (msg as any).forwards ?? null,
              link: chatMeta.username
                ? `https://t.me/${chatMeta.username}/${msg.id}`
                : null,
            } as IDataObject,
            pairedItem: items.length ? { item: i } : undefined,
          })
        }
      }
    }

    return [returnData]
  }
}
