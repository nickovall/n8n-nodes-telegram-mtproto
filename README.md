# n8n-nodes-telegram-mtproto

n8n community nodes for a personal Telegram account over MTProto (not the Bot API), built on [GramJS](https://github.com/gram-js/gramjs).

Two nodes:

- **Telegram MTPROTO API Trigger** starts a workflow on every new message the account sees.
- **Telegram MTPROTO** (action) reads chats, searches, sends text and files, edits, deletes, forwards and downloads media.

Fork of [veezex/n8n-nodes-telegram-mtproto](https://github.com/veezex/n8n-nodes-telegram-mtproto) with the action node added. The npm package `n8n-nodes-telegram-mtproto` (0.1.x) is the original trigger-only version; install this repository from source (see below).

[n8n](https://n8n.io/) is a [fair-code licensed](https://docs.n8n.io/reference/license/) workflow automation platform.

[Installation](#installation)  
[Quick Start](#quick-start)  
[Operations](#operations)  
[Credentials](#credentials)  
[Build Instructions](#build-instructions)  
[Compatibility](#compatibility)  
[Resources](#resources)

## Installation

Build a package from this repository and install it into n8n's custom nodes folder:

```bash
git clone https://github.com/nickovall/n8n-nodes-telegram-mtproto.git
cd n8n-nodes-telegram-mtproto
npm install
npx rimraf dist && npx tsc && npx gulp build:icons   # or: bun run build
npm pack                                             # -> n8n-nodes-telegram-mtproto-<version>.tgz
```

Then, in the n8n container (self-hosted, Docker):

```bash
cd /home/node/.n8n/nodes
npm install /path/to/n8n-nodes-telegram-mtproto-<version>.tgz
```

Restart n8n. See the [community nodes installation guide](https://docs.n8n.io/integrations/community-nodes/installation/).

## Quick Start

1. Get your Telegram API credentials from https://my.telegram.org/apps
2. Generate a session string using `bun run test:connection` (see [Credentials](#credentials) section)
3. Create a "Personal Telegram MTPROTO API" credential in n8n with your API details and session string
4. Add the "Telegram MTPROTO API Trigger" node to react to new messages, or the "Telegram MTPROTO" node to read and send on demand

## Operations

### Telegram MTPROTO API Trigger

Starts the workflow on every new message in chats the account can see.

| Option | What it does |
|---|---|
| Only Private Chats | ignore groups and channels |
| Only Incoming | ignore messages sent by the account itself |

### Telegram MTPROTO (action)

The chat is a username (without @) or a numeric user or chat ID; expressions like `{{ $json.field }}` work.

| Group | Operation | Notes |
|---|---|---|
| Read | Get Chat History | `limit`, `minId` to read only newer messages; output simplified or full raw object |
| Read | Get Chat Info | title, type, members count |
| Read | Get Me | the connected account |
| Read | Get Participants | members of a group or channel |
| Read | Get Pinned Messages | pinned messages of a chat |
| Read | List My Dialogs | filter by channel, supergroup, group, user, bot |
| Read | Search Messages | text search inside a chat |
| Read | Download Media | media of a message as binary, up to 50 MB |
| Write | Send Message | text, parse mode None / Markdown / HTML, link preview on or off |
| Write | Send File | file from an input binary property, up to 200 MB |
| Write | Edit Message | |
| Write | Delete Message | |
| Write | Forward Message | |
| Write | Join Channel / Leave Channel | |
| Write | Mark As Read | |

Write operations act as the account owner. Give the workflow only the chats it needs.

## Credentials

You need to create Telegram API credentials to use this node:

### Prerequisites

1. A Telegram account
2. Access to https://my.telegram.org/apps
3. Node.js 18+ (or Bun) to generate the session string

### Setup Steps

1. Visit https://my.telegram.org/apps and log in
2. Click "API Development Tools"
3. Create a new application (any name is fine)
4. Save your `api_id` and `api_hash`

### Generating Session String

Due to Telegram's authentication requirements, you need to generate a session string manually:

1. Clone this repository or navigate to your n8n community nodes directory
2. Run the connection test script:
   ```bash
   bun run test:connection    # or: node scripts/test-connection.js
   ```
3. Follow the prompts to enter:

   - Your API ID
   - Your API Hash
   - Your phone number (with country code, e.g., +1234567890)
   - Verification code sent to Telegram
   - 2FA password (if enabled)

4. The script will output a session string - copy this for use in n8n

Without SMS or app codes: `node scripts/qr-login.js` prints a QR code; scan it in Telegram on the phone (Settings → Devices → Link Desktop Device). It needs `qrcode-terminal` (`npm install --no-save qrcode-terminal`).

### Creating n8n Credential

1. In n8n, create a "Personal Telegram MTPROTO API" credential
2. Enter your API ID, API Hash, phone number, and the session string from above

⚠️ **Important**: The session string is required for the node to work. It gives full access to the account: keep it only in n8n credentials, never in workflows, docs or commits.

## Build Instructions

This project uses Bun as the primary build tool and package manager.

### Development Setup

1. Install Bun if you haven't already:

   ```bash
   curl -fsSL https://bun.sh/install | bash
   ```

2. Install dependencies:

   ```bash
   bun install
   ```

3. Build the project:
   ```bash
   bun run build
   ```

### Available Scripts

- `bun run build` - Build the project for production
- `bun run dev` - Watch mode for development
- `bun run test:connection` - Test Telegram connection and generate session string
- `bun run lint` - Run ESLint
- `bun run format` - Format code with Prettier

## Compatibility

- **Minimum n8n version**: 1.82.0
- **Bun**: >=1.00
- **Node.js**: >=18.0.0 (if not using Bun)
- **Tested with**: n8n v1.82.0+

## Resources

- [n8n community nodes documentation](https://docs.n8n.io/integrations/#community-nodes)
- [Telegram API Documentation](https://core.telegram.org/api)
- [Telegram MTPROTO Library](https://github.com/gram-js/gramjs)
