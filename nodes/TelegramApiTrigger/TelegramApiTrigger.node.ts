import {
  ApplicationError,
  IDataObject,
  INodeType,
  INodeTypeDescription,
  ITriggerFunctions,
  ITriggerResponse,
} from 'n8n-workflow'
import { TelegramConnectionManager, TelegramCredentials } from './TelegramConnectionManager'
import { NewMessage, NewMessageEvent } from 'telegram/events'

// https://docs.n8n.io/integrations/creating-nodes/build/
export class TelegramApiTrigger implements INodeType {
  description: INodeTypeDescription = {
    displayName: 'Telegram MTPROTO API Trigger',
    // eslint-disable-next-line n8n-nodes-base/node-class-description-name-miscased
    name: 'telegramApiTrigger',
    icon: { light: 'file:TelegramApiTrigger.svg', dark: 'file:TelegramApiTrigger.svg' },
    group: ['trigger'],
    version: 1,
    description: 'Listens for new messages from Telegram using MTPROTO API',
    defaults: {
      name: 'Telegram MTPROTO API Trigger',
    },
    inputs: [],
    outputs: ['main'],
    credentials: [
      {
        name: 'telegramMTPROTOApi',
        required: true,
      },
    ],
    properties: [
      // {
      //   displayName: 'Events',
      //   name: 'events',
      //   type: 'multiOptions',
      //   options: [
      //     {
      //       name: '*',
      //       value: '*',
      //     },
      //     ...events,
      //   ],
      //   // eslint-disable-next-line n8n-nodes-base/node-param-default-wrong-for-multi-options
      //   default: defaultEvents,
      // },
      {
        displayName: 'Only Private Chats',
        name: 'privateOnly',
        type: 'boolean',
        default: false,
        description:
          'Whether to emit only direct messages. Group and channel messages are dropped before the workflow runs.',
      },
      {
        displayName: 'Only Incoming',
        name: 'incomingOnly',
        type: 'boolean',
        default: false,
        description: 'Whether to ignore messages sent by the authenticated account itself',
      },
    ],
  }

  async trigger(this: ITriggerFunctions): Promise<ITriggerResponse> {
    const credentials = (await this.getCredentials('telegramMTPROTOApi')) as TelegramCredentials
    // const selectedEvents = this.getNodeParameter('events', []) as string[]

    const connectionManager = TelegramConnectionManager.getInstance()
    let client

    try {
      client = await connectionManager.getClient(credentials)
    } catch (error) {
      throw new ApplicationError(
        `Failed to connect to Telegram: ${error}. Please ensure your credentials are correct and you have authorized this application.`
      )
    }

    // Safe serializer: converts BigInt → string, strips gramjs class methods/symbols
    const safeJson = (obj: unknown): unknown =>
      JSON.parse(JSON.stringify(obj, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)))

    const emit = (data: IDataObject) => {
      this.emit([this.helpers.returnJsonArray([data])])
    }

    const privateOnly = this.getNodeParameter('privateOnly', false) as boolean
    const incomingOnly = this.getNodeParameter('incomingOnly', false) as boolean

    // Event handler for new messages
    const handleNewMessage = async (event: NewMessageEvent) => {
      // Filter before getEntity: busy groups would otherwise cost an API call per message
      if (privateOnly && !event.isPrivate) return
      if (incomingOnly && (event.message as any).out) return
      try {
        const msg = event.message as any
        const peer = await client.getEntity(event.message.peerId)

        const messageData: IDataObject = {
          // Serialize all gramjs objects — they contain BigInt IDs and class methods
          peer: safeJson(peer) as IDataObject,
          message_id: msg.id ?? null,
          text: msg.message ?? '',
          date: msg.date ?? null,
          date_iso: msg.date ? new Date(msg.date * 1000).toISOString() : null,
          has_media: !!msg.media,
          is_group: event.isGroup ?? false,
          is_channel: event.isChannel ?? false,
          is_private: event.isPrivate ?? false,
          // Raw message for advanced use — safely serialized
          raw_message: safeJson(msg) as IDataObject,
        }

        emit(messageData)
      } catch (error) {
        console.error('Error processing new message:', error)
      }
    }

    let eventHandlerAdded = false
    let newMessageEvent: NewMessage | null = null

    // Start listening for updates
    if (this.getMode() !== 'manual') {
      try {
        newMessageEvent = new NewMessage({})
        client.addEventHandler(handleNewMessage, newMessageEvent)
        eventHandlerAdded = true
      } catch (error) {
        console.error('Error adding event handler:', error)
      }
    }

    // Cleanup function
    const closeFunction = async () => {
      try {
        if (eventHandlerAdded && newMessageEvent) {
          client.removeEventHandler(handleNewMessage, newMessageEvent)
        }
      } catch (error) {
        console.error('Error removing event handler:', error)
      }
    }

    // Manual trigger function (for testing)
    const manualTriggerFunction = async () => {
      return new Promise<void>((resolve, reject) => {
        const timeoutHandler = setTimeout(() => {
          try {
            if (manualEvent) {
              client.removeEventHandler(manualTestHandler, manualEvent)
            }
          } catch (error) {
            console.error('Error removing manual handler:', error)
          }
          reject(new Error('Timeout: No message received within 30 seconds'))
        }, 30000)

        const manualTestHandler = async (event: NewMessageEvent) => {
          try {
            handleNewMessage(event)
            clearTimeout(timeoutHandler)
            try {
              if (manualEvent) {
                client.removeEventHandler(manualTestHandler, manualEvent)
              }
            } catch (error) {
              console.error('Error removing manual handler:', error)
            }
            resolve()
          } catch (error) {
            clearTimeout(timeoutHandler)
            reject(error)
          }
        }

        const manualEvent = new NewMessage({})
        client.addEventHandler(manualTestHandler, manualEvent)
      })
    }

    return {
      closeFunction,
      manualTriggerFunction,
    }
  }
}
