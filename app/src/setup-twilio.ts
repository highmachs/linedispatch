import path from 'node:path';
import dotenv from 'dotenv';
import twilio from 'twilio';

dotenv.config({ path: path.resolve(process.cwd(), '../.env') });
dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const accountSid = process.env.TWILIO_ACCOUNT_SID ?? '';
const authToken = process.env.TWILIO_AUTH_TOKEN ?? '';
const phoneNumber = process.env.TWILIO_PHONE_NUMBER ?? '';
const publicBaseUrl = (process.env.PUBLIC_BASE_URL ?? '').replace(/\/+$/, '');
const budgetCapUsd = process.env.TWILIO_USAGE_ALERT_USD ?? '20';

if (!accountSid || !authToken || !phoneNumber || !publicBaseUrl) {
  console.error(
    'Missing required environment variables. Set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_PHONE_NUMBER, and PUBLIC_BASE_URL in .env.',
  );
  process.exit(1);
}

if (!publicBaseUrl.startsWith('https://')) {
  console.error('PUBLIC_BASE_URL must start with https:// (required by Twilio Voice webhooks).');
  process.exit(1);
}

const client = twilio(accountSid, authToken);

async function main() {
  console.log(`Looking up Twilio phone number ${phoneNumber}...`);
  const matches = await client.incomingPhoneNumbers.list({ phoneNumber, limit: 1 });
  const target = matches[0];
  if (!target) {
    throw new Error(`Phone number ${phoneNumber} not found in Twilio account ${accountSid}`);
  }

  const voiceUrl = `${publicBaseUrl}/twilio/voice`;
  const statusCallback = `${publicBaseUrl}/twilio/status`;

  await client.incomingPhoneNumbers(target.sid).update({
    voiceUrl,
    voiceMethod: 'POST',
    statusCallback,
    statusCallbackMethod: 'POST',
    friendlyName: 'LineDispatch Voice AI',
  });
  console.log(`Updated ${phoneNumber} (${target.sid}):`);
  console.log(`  Voice URL:       POST ${voiceUrl}`);
  console.log(`  Status Callback: POST ${statusCallback}`);

  const triggers = await client.usage.triggers.list({ limit: 20 });
  const exists = triggers.some((t) => t.friendlyName === 'LineDispatch Budget Guard');
  if (!exists) {
    const trigger = await client.usage.triggers.create({
      friendlyName: 'LineDispatch Budget Guard',
      triggerValue: budgetCapUsd,
      triggerBy: 'price',
      usageCategory: 'totalprice',
      recurring: 'monthly',
      callbackUrl: statusCallback,
      callbackMethod: 'POST',
    });
    console.log(`Created monthly usage alert trigger (${trigger.sid}) at $${budgetCapUsd}.`);
  } else {
    console.log('Usage alert trigger "LineDispatch Budget Guard" already exists.');
  }

  // Optionally update TwiML App for browser calling if configured
  const twimlAppSid = process.env.TWILIO_TWIML_APP_SID ?? '';
  if (twimlAppSid) {
    await client.applications(twimlAppSid).update({
      voiceUrl,
      voiceMethod: 'POST',
      statusCallback,
      statusCallbackMethod: 'POST',
      friendlyName: 'LineDispatch Browser Calling',
    });
    console.log(`Updated TwiML App ${twimlAppSid} voiceUrl -> POST ${voiceUrl}`);
  }

  console.log('Twilio configuration complete.');
}

main().catch((err) => {
  console.error('Twilio setup failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
