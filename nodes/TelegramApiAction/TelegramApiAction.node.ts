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
import { CustomFile } from 'telegram/client/uploads'

// TL functions via telegram.Api — the correct path for gramjs v2.x
// (telegram/tl/functions/* sub-paths do not exist in the published build)
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { Api: TelegramApi } = require('telegram')

const DOWNLOAD_MAX_BYTES = 50 * 1024 * 1024 // 50 MB hard limit
// The whole file sits in n8n's memory while uploading; keep well below Telegram's 2000 MB cap
const UPLOAD_MAX_BYTES = 200 * 1024 * 1024

// Safe serializer: handles BigInt and strips gramjs class methods
const safeJson = (obj: unknown): unknown =>
  JSON.parse(JSON.stringify(obj, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)))

export class TelegramApiAction implements INodeType {
  description: INodeTypeDescription = {
    displayName: 'Telegram MTPROTO API',
    // eslint-disable-next-line n8n-nodes-base/node-class-description-name-miscased
    name: 'telegramApiAction',
    icon: { light: 'file:TelegramApiAction.svg', dark: 'file:TelegramApiAction.svg' },
    group: ['transform'],
    version: 1,
    description:
      'Read, send, and manage messages in Telegram channels/chats using MTPROTO API',
    defaults: {
      name: 'Telegram MTPROTO',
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
          // ── Read ──────────────────────────────────────────────────────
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
            name: 'Get Me',
            value: 'getMe',
            description: 'Return info about the authenticated Telegram account',
            action: 'Get me',
          },
          {
            name: 'Get Participants',
            value: 'getParticipants',
            description: 'List members of a group or channel',
            action: 'Get participants',
          },
          {
            name: 'Get Pinned Messages',
            value: 'getPinned',
            description: 'Fetch pinned messages of a chat/channel (rules, prices, announcements)',
            action: 'Get pinned messages',
          },
          {
            name: 'List My Dialogs',
            value: 'getDialogs',
            description: 'List all chats/channels the account is subscribed to',
            action: 'List dialogs',
          },
          {
            name: 'Search Messages',
            value: 'searchMessages',
            description: 'Search for messages by text within a chat',
            action: 'Search messages',
          },
          // ── Send / Modify ─────────────────────────────────────────────
          {
            name: 'Delete Message',
            value: 'deleteMessage',
            description: 'Delete one or more messages (revoke from both sides if possible)',
            action: 'Delete message',
          },
          {
            name: 'Download Media',
            value: 'downloadMedia',
            description: 'Download photo/file/video from a message by message ID',
            action: 'Download media',
          },
          {
            name: 'Edit Message',
            value: 'editMessage',
            description: 'Edit the text of a previously sent message',
            action: 'Edit message',
          },
          {
            name: 'Forward Message',
            value: 'forwardMessage',
            description: 'Forward one or more messages from one chat to another',
            action: 'Forward message',
          },
          {
            name: 'Join Channel',
            value: 'joinChannel',
            description: 'Join a public channel or supergroup',
            action: 'Join channel',
          },
          {
            name: 'Leave Channel',
            value: 'leaveChannel',
            description: 'Leave a channel or supergroup',
            action: 'Leave channel',
          },
          {
            name: 'Mark As Read',
            value: 'markAsRead',
            description: 'Mark all messages in a chat as read up to a given message ID',
            action: 'Mark as read',
          },
          {
            name: 'Send File',
            value: 'sendFile',
            description: 'Send a file (video, photo, document) from an input binary property',
            action: 'Send file',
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

      // ── Shared: chat ─────────────────────────────────────────────────
      {
        displayName: 'Chat',
        name: 'chat',
        type: 'string',
        default: '',
        required: true,
        displayOptions: {
          show: {
            operation: [
              'getHistory', 'getChat', 'getPinned', 'sendMessage', 'searchMessages',
              'markAsRead', 'getParticipants', 'editMessage', 'deleteMessage',
              'forwardMessage', 'joinChannel', 'leaveChannel', 'downloadMedia', 'sendFile',
            ],
          },
        },
        placeholder: 'username  or  1974691956  or  -1001234567890',
        description:
          'Username (without @) or numeric user/chat ID. Supports {{ $json.field }} expressions.',
      },

      // ── sendMessage ───────────────────────────────────────────────────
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
        displayOptions: { show: { operation: ['sendMessage', 'editMessage', 'sendFile'] } },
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

      // ── getHistory ───────────────────────────────────────────────────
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
        displayOptions: { show: { operation: ['getHistory', 'searchMessages', 'getPinned'] } },
      },

      // ── getPinned ────────────────────────────────────────────────────
      {
        displayName: 'Pinned Limit',
        name: 'pinnedLimit',
        type: 'number',
        default: 20,
        typeOptions: { minValue: 1, maxValue: 100 },
        displayOptions: { show: { operation: ['getPinned'] } },
        description: 'Maximum pinned messages to fetch (newest first)',
      },

      // ── getDialogs ───────────────────────────────────────────────────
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

      // ── searchMessages ───────────────────────────────────────────────
      {
        displayName: 'Search Query',
        name: 'searchQuery',
        type: 'string',
        default: '',
        required: true,
        displayOptions: { show: { operation: ['searchMessages'] } },
        description: 'Text to search for',
      },
      {
        displayName: 'Search Limit',
        name: 'searchLimit',
        type: 'number',
        default: 20,
        typeOptions: { minValue: 1, maxValue: 100 },
        displayOptions: { show: { operation: ['searchMessages'] } },
      },

      // ── editMessage ──────────────────────────────────────────────────
      {
        displayName: 'Message ID',
        name: 'messageId',
        type: 'number',
        default: 0,
        required: true,
        displayOptions: {
          show: { operation: ['editMessage', 'deleteMessage', 'downloadMedia'] },
        },
        description: 'ID of the message to act on',
      },
      {
        displayName: 'New Text',
        name: 'newText',
        type: 'string',
        default: '',
        required: true,
        typeOptions: { rows: 4 },
        displayOptions: { show: { operation: ['editMessage'] } },
        description: 'Replacement text for the message',
      },

      // ── deleteMessage ────────────────────────────────────────────────
      {
        displayName: 'Message IDs',
        name: 'messageIds',
        type: 'string',
        default: '',
        required: true,
        displayOptions: { show: { operation: ['deleteMessage'] } },
        placeholder: '123  or  123,456,789',
        description: 'Comma-separated list of message IDs to delete',
      },
      {
        displayName: 'Revoke',
        name: 'revoke',
        type: 'boolean',
        default: true,
        displayOptions: { show: { operation: ['deleteMessage'] } },
        description:
          'Whether to delete for everyone (revoke). If false, only deletes from your side.',
      },

      // ── forwardMessage ───────────────────────────────────────────────
      {
        displayName: 'From Chat',
        name: 'fromChat',
        type: 'string',
        default: '',
        required: true,
        displayOptions: { show: { operation: ['forwardMessage'] } },
        placeholder: 'channel_username  or  -1001234567890',
        description: 'Source chat to forward from',
      },
      {
        displayName: 'Message IDs to Forward',
        name: 'forwardMessageIds',
        type: 'string',
        default: '',
        required: true,
        displayOptions: { show: { operation: ['forwardMessage'] } },
        placeholder: '123  or  123,456,789',
        description: 'Comma-separated list of message IDs to forward',
      },
      {
        displayName: 'Drop Author',
        name: 'dropAuthor',
        type: 'boolean',
        default: false,
        displayOptions: { show: { operation: ['forwardMessage'] } },
        description: 'Whether to forward without showing the original author',
      },

      // ── getParticipants ──────────────────────────────────────────────
      {
        displayName: 'Participants Limit',
        name: 'participantsLimit',
        type: 'number',
        default: 100,
        typeOptions: { minValue: 1, maxValue: 1000 },
        displayOptions: { show: { operation: ['getParticipants'] } },
        description: 'Maximum number of participants to return',
      },

      // ── markAsRead ───────────────────────────────────────────────────
      {
        displayName: 'Up To Message ID',
        name: 'upToMessageId',
        type: 'number',
        default: 0,
        required: true,
        displayOptions: { show: { operation: ['markAsRead'] } },
        description: 'Mark all messages as read up to and including this message ID (0 = all)',
      },

      // ── downloadMedia ────────────────────────────────────────────────
      {
        displayName: 'Binary Property Name',
        name: 'binaryPropertyName',
        type: 'string',
        default: 'data',
        displayOptions: { show: { operation: ['downloadMedia'] } },
        description: 'Name of the binary property to write the downloaded file into',
      },

      // ── sendFile ─────────────────────────────────────────────────────
      {
        displayName: 'Binary Property Name',
        name: 'binaryPropertyName',
        type: 'string',
        default: 'data',
        displayOptions: { show: { operation: ['sendFile'] } },
        description: 'Name of the input binary property that holds the file to send',
      },
      {
        displayName: 'Caption',
        name: 'caption',
        type: 'string',
        default: '',
        typeOptions: { rows: 3 },
        displayOptions: { show: { operation: ['sendFile'] } },
        description: 'Optional text shown under the file',
      },
      {
        displayName: 'Send As Document',
        name: 'forceDocument',
        type: 'boolean',
        default: false,
        displayOptions: { show: { operation: ['sendFile'] } },
        description:
          'Whether to send as a document without Telegram recompression. Off: videos and photos are sent as media.',
      },
      {
        displayName: 'Video Width',
        name: 'videoWidth',
        type: 'number',
        default: 0,
        displayOptions: { show: { operation: ['sendFile'], forceDocument: [false] } },
        description:
          'Video frame width in pixels. Gramjs does not read video metadata, so without width, height and duration Telegram shows the video as 1×1 with 0:00. 0 = not set.',
      },
      {
        displayName: 'Video Height',
        name: 'videoHeight',
        type: 'number',
        default: 0,
        displayOptions: { show: { operation: ['sendFile'], forceDocument: [false] } },
        description: 'Video frame height in pixels. 0 = not set.',
      },
      {
        displayName: 'Video Duration (Seconds)',
        name: 'videoDuration',
        type: 'number',
        default: 0,
        typeOptions: { numberPrecision: 2 },
        displayOptions: { show: { operation: ['sendFile'], forceDocument: [false] } },
        description: 'Video duration in seconds. 0 = not set.',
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
        `Failed to connect to Telegram: ${(error as Error).message}. Make sure the credential has a valid session string.`
      )
    }

    const items = this.getInputData()
    const returnData: INodeExecutionData[] = []
    const iterations = items.length === 0 ? 1 : items.length

    for (let i = 0; i < iterations; i++) {
      try {
        const operation = this.getNodeParameter('operation', i) as string

        // ── getMe ────────────────────────────────────────────────────
        // Run once regardless of how many input items there are
        if (operation === 'getMe') {
          const me = await client.getMe()
          const m = me as any
          returnData.push({
            json: {
              id: m.id?.toString() ?? null,
              username: m.username ?? null,
              first_name: m.firstName ?? null,
              last_name: m.lastName ?? null,
              phone: m.phone ?? null,
              is_bot: m.bot ?? false,
              verified: m.verified ?? false,
              premium: m.premium ?? false,
            } as IDataObject,
            pairedItem: items.length ? { item: i } : undefined,
          })
          break // result is always identical — no need to repeat per item
        }

        // ── getDialogs ───────────────────────────────────────────────
        // Run once regardless of how many input items there are
        if (operation === 'getDialogs') {
          const dialogFilter = this.getNodeParameter('dialogFilter', i, ['channel']) as string[]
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
                last_message_text: (d.message as any)?.message?.slice(0, 200) ?? null,
                link: entity.username ? `https://t.me/${entity.username}` : null,
                for_whitelist: entity.username
                  ? `'${entity.username}'`
                  : `${entity.id?.toString()}`,
              } as IDataObject,
              pairedItem: items.length ? { item: i } : undefined,
            })
          }
          break // dialogs don't depend on input items — run once
        }

        // ── Resolve peer (all remaining operations need a chat) ───────
        const chatRaw = String(this.getNodeParameter('chat', i) ?? '').trim()
        if (!chatRaw) {
          throw new NodeOperationError(this.getNode(), 'Chat parameter is required', { itemIndex: i })
        }

        let peer: any
        try {
          // Use BigInt for numeric IDs — Telegram IDs can exceed Number.MAX_SAFE_INTEGER
          peer = /^-?\d+$/.test(chatRaw)
            ? await client.getEntity(BigInt(chatRaw) as unknown as any)
            : await client.getEntity(chatRaw.replace(/^@/, ''))
        } catch (error) {
          // Don't echo chatRaw to avoid leaking IDs into logs
          throw new NodeOperationError(
            this.getNode(),
            `Cannot resolve chat: ${(error as Error).message}`,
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

        // ── getChat ──────────────────────────────────────────────────
        if (operation === 'getChat') {
          returnData.push({
            json: {
              chat: chatMeta,
              // safeJson: converts BigInt → string, strips class methods
              raw: safeJson(peer) as IDataObject,
            } as IDataObject,
            pairedItem: items.length ? { item: i } : undefined,
          })
          continue
        }

        // ── sendMessage ──────────────────────────────────────────────
        if (operation === 'sendMessage') {
          const text = this.getNodeParameter('messageText', i) as string
          const parseMode = this.getNodeParameter('parseMode', i, 'none') as string
          const disablePreview = this.getNodeParameter('disableWebPreview', i, true) as boolean

          const sendOpts: IDataObject = { message: text, linkPreview: !disablePreview }
          if (parseMode && parseMode !== 'none') sendOpts.parseMode = parseMode.toLowerCase()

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

        // ── sendFile ─────────────────────────────────────────────────
        if (operation === 'sendFile') {
          const binaryPropName = this.getNodeParameter('binaryPropertyName', i, 'data') as string

          // Validate binary property name to prevent prototype pollution
          if (!/^[a-zA-Z0-9_]+$/.test(binaryPropName)) {
            throw new NodeOperationError(
              this.getNode(),
              'Binary Property Name must contain only letters, numbers, and underscores',
              { itemIndex: i }
            )
          }

          const binaryMeta = this.helpers.assertBinaryData(i, binaryPropName)
          const buffer = await this.helpers.getBinaryDataBuffer(i, binaryPropName)

          if (!buffer || buffer.length === 0) {
            throw new NodeOperationError(this.getNode(), 'Binary file is empty', { itemIndex: i })
          }
          if (buffer.length > UPLOAD_MAX_BYTES) {
            throw new NodeOperationError(
              this.getNode(),
              `File too large: ${Math.round(buffer.length / 1024 / 1024)} MB (limit ${UPLOAD_MAX_BYTES / 1024 / 1024} MB)`,
              { itemIndex: i }
            )
          }

          // gramjs infers photo/video/document from the file name extension
          const fileName =
            binaryMeta.fileName ||
            (binaryMeta.fileExtension ? `file.${binaryMeta.fileExtension}` : 'file')
          const mimeType = binaryMeta.mimeType || 'application/octet-stream'
          const caption = this.getNodeParameter('caption', i, '') as string
          const parseMode = this.getNodeParameter('parseMode', i, 'none') as string
          const forceDocument = this.getNodeParameter('forceDocument', i, false) as boolean

          const sendOpts: IDataObject = {
            file: new CustomFile(fileName, buffer.length, '', buffer),
            forceDocument,
          }
          if (caption) sendOpts.caption = caption
          if (caption && parseMode && parseMode !== 'none') sendOpts.parseMode = parseMode.toLowerCase()
          if (!forceDocument && mimeType.startsWith('video/')) {
            sendOpts.supportsStreaming = true
            const w = this.getNodeParameter('videoWidth', i, 0) as number
            const h = this.getNodeParameter('videoHeight', i, 0) as number
            const duration = this.getNodeParameter('videoDuration', i, 0) as number
            if (w > 0 || h > 0 || duration > 0) {
              // Overrides gramjs' inferred 1×1, 0:00 video attribute
              sendOpts.attributes = [
                new TelegramApi.DocumentAttributeVideo({
                  w: w > 0 ? Math.round(w) : 1,
                  h: h > 0 ? Math.round(h) : 1,
                  duration: duration > 0 ? duration : 0,
                  supportsStreaming: true,
                }),
              ]
            }
          }

          const sent = await client.sendFile(peer, sendOpts as any)
          returnData.push({
            json: {
              ok: true,
              message_id: sent.id,
              chat: chatMeta,
              file_name: fileName,
              mime_type: mimeType,
              size_bytes: buffer.length,
              date: sent.date,
            } as IDataObject,
            pairedItem: items.length ? { item: i } : undefined,
          })
          continue
        }

        // ── editMessage ──────────────────────────────────────────────
        if (operation === 'editMessage') {
          const messageId = this.getNodeParameter('messageId', i) as number
          const newText = this.getNodeParameter('newText', i) as string
          const parseMode = this.getNodeParameter('parseMode', i, 'none') as string

          const editOpts: IDataObject = { message: messageId, text: newText }
          if (parseMode && parseMode !== 'none') editOpts.parseMode = parseMode.toLowerCase()

          await client.editMessage(peer, editOpts as any)
          returnData.push({
            json: {
              ok: true,
              message_id: messageId,
              chat: chatMeta,
              new_text: newText,
            } as IDataObject,
            pairedItem: items.length ? { item: i } : undefined,
          })
          continue
        }

        // ── deleteMessage ────────────────────────────────────────────
        if (operation === 'deleteMessage') {
          const idsRaw = this.getNodeParameter('messageIds', i) as string
          const revoke = this.getNodeParameter('revoke', i, true) as boolean
          const ids = idsRaw
            .split(',')
            .map((s) => parseInt(s.trim(), 10))
            .filter((n) => !isNaN(n) && n > 0)

          if (ids.length === 0) {
            throw new NodeOperationError(this.getNode(), 'No valid message IDs provided', { itemIndex: i })
          }

          await client.deleteMessages(peer, ids, { revoke })
          returnData.push({
            json: {
              ok: true,
              deleted_ids: ids,
              revoke,
              chat: chatMeta,
            } as IDataObject,
            pairedItem: items.length ? { item: i } : undefined,
          })
          continue
        }

        // ── forwardMessage ───────────────────────────────────────────
        if (operation === 'forwardMessage') {
          const fromChatRaw = String(this.getNodeParameter('fromChat', i) ?? '').trim()
          const idsRaw = this.getNodeParameter('forwardMessageIds', i) as string
          const dropAuthor = this.getNodeParameter('dropAuthor', i, false) as boolean
          const ids = idsRaw
            .split(',')
            .map((s) => parseInt(s.trim(), 10))
            .filter((n) => !isNaN(n) && n > 0)

          if (ids.length === 0) {
            throw new NodeOperationError(this.getNode(), 'No valid message IDs provided', { itemIndex: i })
          }

          let fromPeer: any
          try {
            fromPeer = /^-?\d+$/.test(fromChatRaw)
              ? await client.getEntity(BigInt(fromChatRaw) as unknown as any)
              : await client.getEntity(fromChatRaw.replace(/^@/, ''))
          } catch (error) {
            throw new NodeOperationError(
              this.getNode(),
              `Cannot resolve source chat: ${(error as Error).message}`,
              { itemIndex: i }
            )
          }

          const forwarded = await client.forwardMessages(peer, {
            messages: ids,
            fromPeer,
            dropAuthor,
          } as any)

          returnData.push({
            json: {
              ok: true,
              forwarded_count: Array.isArray(forwarded) ? forwarded.length : 1,
              source_ids: ids,
              to_chat: chatMeta,
            } as IDataObject,
            pairedItem: items.length ? { item: i } : undefined,
          })
          continue
        }

        // ── joinChannel ──────────────────────────────────────────────
        if (operation === 'joinChannel') {
          await client.invoke(new TelegramApi.channels.JoinChannel({ channel: peer }))
          returnData.push({
            json: { ok: true, action: 'joined', chat: chatMeta } as IDataObject,
            pairedItem: items.length ? { item: i } : undefined,
          })
          continue
        }

        // ── leaveChannel ─────────────────────────────────────────────
        if (operation === 'leaveChannel') {
          await client.invoke(new TelegramApi.channels.LeaveChannel({ channel: peer }))
          returnData.push({
            json: { ok: true, action: 'left', chat: chatMeta } as IDataObject,
            pairedItem: items.length ? { item: i } : undefined,
          })
          continue
        }

        // ── markAsRead ───────────────────────────────────────────────
        if (operation === 'markAsRead') {
          const maxId = this.getNodeParameter('upToMessageId', i, 0) as number
          await client.invoke(new TelegramApi.messages.ReadHistory({ peer, maxId }))
          returnData.push({
            json: { ok: true, marked_up_to: maxId, chat: chatMeta } as IDataObject,
            pairedItem: items.length ? { item: i } : undefined,
          })
          continue
        }

        // ── getParticipants ──────────────────────────────────────────
        if (operation === 'getParticipants') {
          const participantsLimit = this.getNodeParameter('participantsLimit', i, 100) as number
          const participants = await client.getParticipants(peer, { limit: participantsLimit })

          for (const p of participants) {
            const u = p as any
            returnData.push({
              json: {
                id: u.id?.toString() ?? null,
                username: u.username ?? null,
                first_name: u.firstName ?? null,
                last_name: u.lastName ?? null,
                // phone intentionally omitted — privacy
                is_bot: u.bot ?? false,
                verified: u.verified ?? false,
                scam: u.scam ?? false,
                deleted: u.deleted ?? false,
              } as IDataObject,
              pairedItem: items.length ? { item: i } : undefined,
            })
          }
          continue
        }

        // ── searchMessages ───────────────────────────────────────────
        if (operation === 'searchMessages') {
          const query = this.getNodeParameter('searchQuery', i) as string
          if (!query.trim()) {
            throw new NodeOperationError(
              this.getNode(),
              'Search Query cannot be empty',
              { itemIndex: i }
            )
          }
          const searchLimit = this.getNodeParameter('searchLimit', i, 20) as number
          const outputFormat = this.getNodeParameter('outputFormat', i, 'simple') as string

          const messages = await client.getMessages(peer, {
            search: query,
            limit: searchLimit,
          } as any)

          for (const msg of messages) {
            if (outputFormat === 'raw') {
              returnData.push({
                json: {
                  chat: chatMeta,
                  message: safeJson(msg) as IDataObject,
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
                  text: (msg as any).message ?? '',
                  date: (msg as any).date,
                  date_iso: (msg as any).date
                    ? new Date((msg as any).date * 1000).toISOString()
                    : null,
                  has_media: !!(msg as any).media,
                  views: (msg as any).views ?? null,
                  link: chatMeta.username
                    ? `https://t.me/${chatMeta.username}/${msg.id}`
                    : null,
                } as IDataObject,
                pairedItem: items.length ? { item: i } : undefined,
              })
            }
          }
          continue
        }

        // ── getPinned ────────────────────────────────────────────────
        if (operation === 'getPinned') {
          const pinnedLimit = this.getNodeParameter('pinnedLimit', i, 20) as number
          const outputFormat = this.getNodeParameter('outputFormat', i, 'simple') as string

          const messages = await client.getMessages(peer, {
            filter: new TelegramApi.InputMessagesFilterPinned(),
            limit: pinnedLimit,
          } as any)

          for (const msg of messages) {
            returnData.push({
              json: (outputFormat === 'raw'
                ? { chat: chatMeta, message: safeJson(msg) }
                : {
                    id: msg.id,
                    chat_id: chatMeta.id,
                    chat_username: chatMeta.username,
                    chat_title: chatMeta.title,
                    text: (msg as any).message ?? '',
                    date: (msg as any).date,
                    date_iso: (msg as any).date
                      ? new Date((msg as any).date * 1000).toISOString()
                      : null,
                    has_media: !!(msg as any).media,
                    link: chatMeta.username
                      ? `https://t.me/${chatMeta.username}/${msg.id}`
                      : null,
                  }) as IDataObject,
              pairedItem: items.length ? { item: i } : undefined,
            })
          }
          continue
        }

        // ── downloadMedia ────────────────────────────────────────────
        if (operation === 'downloadMedia') {
          const messageId = this.getNodeParameter('messageId', i) as number
          const binaryPropName = this.getNodeParameter('binaryPropertyName', i, 'data') as string

          // Validate binary property name to prevent prototype pollution
          if (!/^[a-zA-Z0-9_]+$/.test(binaryPropName)) {
            throw new NodeOperationError(
              this.getNode(),
              'Binary Property Name must contain only letters, numbers, and underscores',
              { itemIndex: i }
            )
          }

          const msgs = await client.getMessages(peer, { ids: [messageId] } as any)
          if (!msgs || msgs.length === 0 || !(msgs[0] as any).media) {
            returnData.push({
              json: {
                ok: false,
                message_id: messageId,
                chat: chatMeta,
                error: 'Message not found or has no media',
              } as IDataObject,
              pairedItem: items.length ? { item: i } : undefined,
            })
            continue
          }

          const msg = msgs[0] as any

          // Check file size before downloading (document has size, photo does not)
          const docSize = msg.media?.document?.size
          if (docSize && Number(docSize) > DOWNLOAD_MAX_BYTES) {
            throw new NodeOperationError(
              this.getNode(),
              `File too large: ${Math.round(Number(docSize) / 1024 / 1024)} MB (limit ${DOWNLOAD_MAX_BYTES / 1024 / 1024} MB)`,
              { itemIndex: i }
            )
          }

          const buffer = (await client.downloadMedia(msg, {})) as Buffer | undefined

          if (!buffer) {
            returnData.push({
              json: {
                ok: false,
                message_id: messageId,
                chat: chatMeta,
                error: 'Media download returned empty',
              } as IDataObject,
              pairedItem: items.length ? { item: i } : undefined,
            })
            continue
          }

          if (buffer.length > DOWNLOAD_MAX_BYTES) {
            throw new NodeOperationError(
              this.getNode(),
              `Downloaded file exceeds size limit of ${DOWNLOAD_MAX_BYTES / 1024 / 1024} MB`,
              { itemIndex: i }
            )
          }

          const media = msg.media
          let mimeType = 'application/octet-stream'
          let fileName = `telegram_media_${messageId}`

          if (media?.photo) {
            mimeType = 'image/jpeg'
            fileName = `photo_${messageId}.jpg`
          } else if (media?.document) {
            const doc = media.document
            mimeType = doc.mimeType ?? mimeType
            const nameAttr = doc.attributes?.find((a: any) => a.fileName)
            fileName = nameAttr?.fileName ?? `document_${messageId}`
          }

          const binaryData = await this.helpers.prepareBinaryData(
            Buffer.from(buffer),
            fileName,
            mimeType
          )

          returnData.push({
            json: {
              ok: true,
              message_id: messageId,
              chat: chatMeta,
              file_name: fileName,
              mime_type: mimeType,
              size_bytes: buffer.length,
            } as IDataObject,
            binary: { [binaryPropName]: binaryData },
            pairedItem: items.length ? { item: i } : undefined,
          })
          continue
        }

        // ── getHistory (default) ─────────────────────────────────────
        if (operation === 'getHistory') {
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
                  message: safeJson(msg) as IDataObject,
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
                  text: (msg as any).message ?? '',
                  date: (msg as any).date,
                  date_iso: (msg as any).date
                    ? new Date((msg as any).date * 1000).toISOString()
                    : null,
                  has_media: !!(msg as any).media,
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
          continue
        }

        // ── Unknown operation — explicit error, no silent fallthrough ─
        throw new NodeOperationError(
          this.getNode(),
          `Unknown operation: "${operation}"`,
          { itemIndex: i }
        )

      } catch (error) {
        if (this.continueOnFail()) {
          returnData.push({
            json: { error: (error as Error).message },
            pairedItem: { item: i },
          })
          continue
        }
        throw error
      }
    }

    return [returnData]
  }
}
