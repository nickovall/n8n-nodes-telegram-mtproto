#!/usr/bin/env node

/**
 * QR-code login for Telegram MTPROTO — bypasses phone-code delivery entirely.
 * Requires an existing logged-in Telegram app (phone/desktop) to scan the QR.
 * Run this to generate a session string without waiting on SMS/app codes.
 */

const { TelegramClient } = require('telegram');
const { StringSession } = require('telegram/sessions');
const qrcode = require('qrcode-terminal');
const readline = require('readline');

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});

function askQuestion(question) {
  return new Promise((resolve) => {
    rl.question(question, resolve);
  });
}

async function qrLogin() {
  try {
    console.log('🔧 Telegram MTPROTO QR Login\n');

    const apiIdRaw = await askQuestion('Enter your API ID: ');
    const apiId = parseInt(apiIdRaw, 10);
    if (isNaN(apiId) || apiId <= 0) {
      throw new Error('API ID must be a positive integer.');
    }
    const apiHash = await askQuestion('Enter your API Hash: ');
    if (!apiHash || !/^[a-f0-9]{32}$/.test(apiHash.trim())) {
      throw new Error('API Hash must be a 32-character hex string.');
    }

    const stringSession = new StringSession('');
    const client = new TelegramClient(stringSession, apiId, apiHash.trim(), {
      connectionRetries: 5,
    });

    await client.connect();
    console.log('\n📞 Connected. Requesting QR login token...\n');

    const user = await client.signInUserWithQrCode(
      { apiId, apiHash: apiHash.trim() },
      {
        qrCode: async (code) => {
          const url = `tg://login?token=${code.token.toString('base64url')}`;
          console.log('📱 Scan this QR with the account\'s Telegram app:');
          console.log('   Settings → Devices → Link Desktop Device\n');
          qrcode.generate(url, { small: true });
          console.log(`\n(raw link, valid ~${code.expires ? Math.round((code.expires * 1000 - Date.now()) / 1000) : 30}s): ${url}\n`);
        },
        password: async (hint) => {
          return await askQuestion(`Enter 2FA password${hint ? ` (hint: ${hint})` : ''}: `);
        },
        onError: async (err) => {
          console.error('❌ Auth error:', err.message);
          return false; // keep retrying (e.g. QR expired, generates a new one)
        },
      }
    );

    console.log('✅ Successfully logged in as', user.username || user.id.toString());
    console.log('📝 Session string (save this for n8n):');
    console.log(client.session.save());

    await client.disconnect();
    console.log('🔌 Disconnected from Telegram');
  } catch (error) {
    console.error('❌ QR login failed:', error.message);
  } finally {
    rl.close();
  }
}

qrLogin();
