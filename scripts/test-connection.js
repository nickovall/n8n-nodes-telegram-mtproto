#!/usr/bin/env node

/**
 * Simple test script to verify Telegram MTPROTO connection
 * Run this to test your credentials before using in n8n
 */

const { TelegramClient } = require('telegram');
const { StringSession } = require('telegram/sessions');
const readline = require('readline');

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});

async function askQuestion(question) {
  return new Promise((resolve) => {
    rl.question(question, resolve);
  });
}

async function testConnection() {
  try {
    console.log('🔧 Telegram MTPROTO Connection Test\n');

    const apiIdRaw = await askQuestion('Enter your API ID: ');
    const apiId = parseInt(apiIdRaw, 10);
    if (isNaN(apiId) || apiId <= 0) {
      throw new Error('API ID must be a positive integer. Get it from https://my.telegram.org/apps');
    }
    const apiHash = await askQuestion('Enter your API Hash: ');
    if (!apiHash || !/^[a-f0-9]{32}$/.test(apiHash.trim())) {
      throw new Error('API Hash must be a 32-character hex string. Get it from https://my.telegram.org/apps');
    }
    const phoneNumber = await askQuestion('Enter your phone number (with country code, e.g., +1234567890): ');
    if (!phoneNumber || !/^\+\d{7,15}$/.test(phoneNumber.trim())) {
      throw new Error('Phone number must be in international format, e.g. +1234567890');
    }

    console.log('\n📞 Attempting to connect to Telegram...');

    const stringSession = new StringSession('');
    const client = new TelegramClient(stringSession, apiId, apiHash, {
      connectionRetries: 5,
    });

    await client.start({
      phoneNumber: async () => phoneNumber,
      password: async () => {
        return await askQuestion('Enter your 2FA password (if enabled): ');
      },
      phoneCode: async () => {
        return await askQuestion('Enter the verification code you received: ');
      },
      onError: (err) => {
        console.error('❌ Authentication error:', err);
      },
    });

    console.log('✅ Successfully connected to Telegram!');
    console.log('📝 Session string (save this for n8n):');
    console.log(client.session.save());

    // Test sending a message to yourself
    try {
      await client.sendMessage('me', { message: 'Test from n8n-nodes-telegram-mtproto!' });
      console.log('📨 Test message sent to yourself successfully!');
    } catch (err) {
      console.log('⚠️  Could not send test message:', err.message);
    }

    await client.disconnect();
    console.log('🔌 Disconnected from Telegram');

  } catch (error) {
    console.error('❌ Connection failed:', error.message);
    console.log('\n🔍 Troubleshooting:');
    console.log('1. Verify your API ID and Hash are correct');
    console.log('2. Make sure your phone number includes country code');
    console.log('3. Check if 2FA is enabled and provide password');
    console.log('4. Ensure you have internet connection');
  } finally {
    rl.close();
  }
}

if (require.main === module) {
  testConnection();
}

module.exports = { testConnection };
