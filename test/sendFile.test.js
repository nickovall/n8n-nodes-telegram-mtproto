// Unit tests for the sendFile operation. Run against the compiled dist/ with a fake
// gramjs client — no network, no real Telegram account.
const test = require('node:test')
const assert = require('node:assert/strict')

const { TelegramConnectionManager } = require('../dist/nodes/TelegramApiTrigger/TelegramConnectionManager')
const { TelegramApiAction } = require('../dist/nodes/TelegramApiAction/TelegramApiAction.node')
const { CustomFile } = require('telegram/client/uploads')

function fakeClient() {
  const calls = []
  return {
    calls,
    async getEntity(ref) {
      return { id: 42n, username: String(ref), firstName: 'Test', className: 'User' }
    },
    async sendFile(peer, opts) {
      calls.push({ peer, opts })
      return { id: 7, date: 1700000000 }
    },
  }
}

function run({ params, binary, continueOnFail = false }) {
  const client = fakeClient()
  TelegramConnectionManager.getInstance = () => ({ getClient: async () => client })
  const ctx = {
    getCredentials: async () => ({}),
    getInputData: () => [{ json: {}, binary: binary ? { [binary.prop]: binary.meta } : {} }],
    getNodeParameter: (name, _i, fallback) => (name in params ? params[name] : fallback),
    getNode: () => ({ name: 'Telegram MTPROTO', type: 'telegramApiAction', typeVersion: 1, position: [0, 0], parameters: {} }),
    continueOnFail: () => continueOnFail,
    helpers: {
      assertBinaryData: (_i, prop) => {
        if (!binary || prop !== binary.prop) throw new Error(`No binary data property "${prop}"`)
        return binary.meta
      },
      getBinaryDataBuffer: async () => binary.buffer,
    },
  }
  return { client, result: new TelegramApiAction().execute.call(ctx) }
}

const video = {
  prop: 'data',
  meta: { fileName: 'promo.mp4', mimeType: 'video/mp4', fileExtension: 'mp4' },
  buffer: Buffer.from('fake-mp4-bytes'),
}

test('sends a video from binary as streamable media with caption', async () => {
  const { client, result } = run({
    params: { operation: 'sendFile', chat: 'someone', caption: 'Hi *there*', parseMode: 'Markdown' },
    binary: video,
  })
  const [[item]] = await result
  assert.equal(client.calls.length, 1)
  const { opts } = client.calls[0]
  assert.ok(opts.file instanceof CustomFile)
  assert.equal(opts.file.name, 'promo.mp4')
  assert.equal(opts.file.size, video.buffer.length)
  assert.equal(opts.file.buffer, video.buffer)
  assert.equal(opts.caption, 'Hi *there*')
  assert.equal(opts.parseMode, 'markdown')
  assert.equal(opts.forceDocument, false)
  assert.equal(opts.supportsStreaming, true)
  assert.deepEqual(item.json, {
    ok: true,
    message_id: 7,
    chat: { id: '42', username: 'someone', title: 'Test', type: 'user' },
    file_name: 'promo.mp4',
    mime_type: 'video/mp4',
    size_bytes: video.buffer.length,
    date: 1700000000,
  })
})

test('video without dimensions leaves attributes to gramjs', async () => {
  const { client, result } = run({ params: { operation: 'sendFile', chat: 'someone' }, binary: video })
  await result
  assert.equal(client.calls[0].opts.attributes, undefined)
})

test('video dimensions and duration become a DocumentAttributeVideo', async () => {
  const { client, result } = run({
    params: { operation: 'sendFile', chat: 'someone', videoWidth: 1080, videoHeight: 1920, videoDuration: 46.73 },
    binary: video,
  })
  await result
  const attrs = client.calls[0].opts.attributes
  assert.equal(attrs.length, 1)
  assert.equal(attrs[0].className, 'DocumentAttributeVideo')
  assert.equal(attrs[0].w, 1080)
  assert.equal(attrs[0].h, 1920)
  assert.equal(attrs[0].duration, 46.73)
  assert.equal(attrs[0].supportsStreaming, true)
})

test('video dimensions are ignored for non-video files and documents', async () => {
  const dims = { videoWidth: 1080, videoHeight: 1920, videoDuration: 10 }
  const photo = run({
    params: { operation: 'sendFile', chat: 'someone', ...dims },
    binary: { prop: 'data', meta: { fileName: 'a.jpg', mimeType: 'image/jpeg' }, buffer: Buffer.from('x') },
  })
  await photo.result
  assert.equal(photo.client.calls[0].opts.attributes, undefined)
  const doc = run({ params: { operation: 'sendFile', chat: 'someone', forceDocument: true, ...dims }, binary: video })
  await doc.result
  assert.equal(doc.client.calls[0].opts.attributes, undefined)
})

test('send as document: no streaming flag, forceDocument passed through', async () => {
  const { client, result } = run({
    params: { operation: 'sendFile', chat: 'someone', forceDocument: true },
    binary: video,
  })
  await result
  const { opts } = client.calls[0]
  assert.equal(opts.forceDocument, true)
  assert.equal(opts.supportsStreaming, undefined)
  assert.equal(opts.caption, undefined)
  assert.equal(opts.parseMode, undefined)
})

test('falls back to an extension-based name when binary has no fileName', async () => {
  const { client, result } = run({
    params: { operation: 'sendFile', chat: 'someone' },
    binary: { prop: 'data', meta: { mimeType: 'image/jpeg', fileExtension: 'jpg' }, buffer: Buffer.from('x') },
  })
  await result
  assert.equal(client.calls[0].opts.file.name, 'file.jpg')
  assert.equal(client.calls[0].opts.supportsStreaming, undefined)
})

test('reads the binary property named in the parameter', async () => {
  const { client, result } = run({
    params: { operation: 'sendFile', chat: 'someone', binaryPropertyName: 'video' },
    binary: { ...video, prop: 'video' },
  })
  await result
  assert.equal(client.calls.length, 1)
})

test('rejects an unsafe binary property name before touching binary data', async () => {
  const { client, result } = run({
    params: { operation: 'sendFile', chat: 'someone', binaryPropertyName: '__proto__.x' },
    binary: video,
  })
  await assert.rejects(result, /only letters, numbers, and underscores/)
  assert.equal(client.calls.length, 0)
})

test('fails clearly when the binary property is missing', async () => {
  const { client, result } = run({ params: { operation: 'sendFile', chat: 'someone' } })
  await assert.rejects(result, /No binary data property "data"/)
  assert.equal(client.calls.length, 0)
})

test('rejects an empty file', async () => {
  const { client, result } = run({
    params: { operation: 'sendFile', chat: 'someone' },
    binary: { ...video, buffer: Buffer.alloc(0) },
  })
  await assert.rejects(result, /Binary file is empty/)
  assert.equal(client.calls.length, 0)
})

test('rejects files over the 200 MB upload limit', async () => {
  const { client, result } = run({
    params: { operation: 'sendFile', chat: 'someone' },
    binary: { ...video, buffer: { length: 200 * 1024 * 1024 + 1 } },
  })
  await assert.rejects(result, /File too large: 200 MB \(limit 200 MB\)/)
  assert.equal(client.calls.length, 0)
})

test('accepts a file exactly at the 200 MB limit', async () => {
  const { client, result } = run({
    params: { operation: 'sendFile', chat: 'someone' },
    binary: { ...video, buffer: { length: 200 * 1024 * 1024 } },
  })
  await result
  assert.equal(client.calls.length, 1)
})

test('package does not make npm install its own n8n-workflow', () => {
  const pkg = require('../package.json')
  assert.equal(pkg.dependencies['n8n-workflow'], undefined)
  assert.equal(pkg.peerDependenciesMeta?.['n8n-workflow']?.optional, true)
})

test('rejects a 2000 MB file that the previous limit let through', async () => {
  const { client, result } = run({
    params: { operation: 'sendFile', chat: 'someone' },
    binary: { ...video, buffer: { length: 2000 * 1024 * 1024 + 1 } },
  })
  await assert.rejects(result, /limit 200 MB/)
  assert.equal(client.calls.length, 0)
})

test('continueOnFail turns an error into an error item', async () => {
  const { result } = run({
    params: { operation: 'sendFile', chat: 'someone' },
    binary: { ...video, buffer: Buffer.alloc(0) },
    continueOnFail: true,
  })
  const [[item]] = await result
  assert.deepEqual(item.json, { error: 'Binary file is empty' })
})
