// Unified SMS gateway for Edge Functions — Moolre SMS API only.
// Legacy mNotify integration has been completely removed.

import {
  isMoolreSmsConfigured,
  registerMoolreSenderId,
  sendMoolreSms,
  getMoolreSmsBalance,
  getMoolreSenderIdStatus,
  type MoolreSmsDispatchResult,
  type MoolreSmsApiResult,
} from './moolre-sms.ts';

export type AdminSmsResult = MoolreSmsDispatchResult;
export type MnotifyResult = MoolreSmsApiResult;

export function getActiveSmsProvider(): 'moolre' | 'unconfigured' {
  return isMoolreSmsConfigured() ? 'moolre' : 'unconfigured';
}

export async function registerMnotifySenderId(
  senderName: string,
  _purpose?: string,
): Promise<MnotifyResult> {
  return registerMoolreSenderId(senderName);
}

export async function getMnotifySenderIdStatus(senderName: string): Promise<MnotifyResult> {
  return getMoolreSenderIdStatus(senderName);
}

export async function getMnotifySmsBalance(): Promise<MnotifyResult> {
  return getMoolreSmsBalance();
}

export async function getMnotifyCampaignReport(_campaignId: string): Promise<MnotifyResult> {
  if (!isMoolreSmsConfigured()) {
    return {
      ok: false,
      payload: null,
      error: 'MOOLRE_SMS_API_KEY is not configured in Supabase Edge Function Secrets.',
    };
  }
  return {
    ok: true,
    payload: {
      status: 'success',
      provider: 'moolre',
      report: [],
      message: 'Moolre SMS delivery reports are viewable in your Moolre SMS dashboard.',
    },
    error: null,
  };
}

export async function sendMnotifySms(
  recipients: string[],
  sender: string,
  message: string,
): Promise<AdminSmsResult> {
  return sendMoolreSms(recipients, sender, message);
}

export async function sendMnotifyMessage(
  recipients: string[],
  sender: string,
  message: string,
): Promise<AdminSmsResult> {
  return sendMoolreSms(recipients, sender, message);
}
