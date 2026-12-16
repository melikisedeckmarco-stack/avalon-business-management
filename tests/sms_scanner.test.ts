import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isPersonalPhoneSenderLabel,
  parseAgentSmsText,
} from '../src/utils/smsParser.ts';

test('SMS parser extracts M-Pesa cash-out from Wakala received SMS', () => {
  const sample =
    'M-PESA\nBI94XK812P Imethibitishwa. Umepokea TZS 250,000.00 kutoka kwa 0754123456 - JONI MWAISAKA mnamo 16/12/26 saa 10:15 AM.';
  const parsed = parseAgentSmsText(sample);
  assert.equal(parsed.provider, 'M_PESA');
  assert.equal(parsed.txType, 'CASH_OUT');
  assert.equal(parsed.amountTzs, 250000);
  assert.equal(parsed.reference, 'BI94XK812P');
  assert.equal(parsed.customerIdentifier, '0754123456');
  assert.equal(parsed.isSuspiciousPersonalSender, false);
});

test('SMS parser extracts Mixx by Yas / Tigo Pesa and Airtel Money deposit formats', () => {
  const yasSample =
    'Mixx by Yas\nKumbukumbu: YAS8829103. Umeweka Tsh 120,000 kwenda +255655112233. Salio jipya ni Tsh 880,000.';
  const yasParsed = parseAgentSmsText(yasSample);
  assert.equal(yasParsed.provider, 'YAS_TIGO_PESA');
  assert.equal(yasParsed.txType, 'CASH_IN');
  assert.equal(yasParsed.amountTzs, 120000);
  assert.equal(yasParsed.reference, 'YAS8829103');
  assert.equal(yasParsed.customerIdentifier, '0655112233');
  assert.equal(yasParsed.isSuspiciousPersonalSender, false);

  const crdbSample =
    'CRDB\nCRDB Wakala: Muamala wa Kutoa Fedha (Withdraw) TZS 450,000 Ref: CRDB9920114 umefanikiwa.';
  const crdbParsed = parseAgentSmsText(crdbSample);
  assert.equal(crdbParsed.provider, 'CRDB');
  assert.equal(crdbParsed.txType, 'BANK_WITHDRAWAL');
  assert.equal(crdbParsed.amountTzs, 450000);
  assert.equal(crdbParsed.reference, 'CRDB9920114');
});

test('SMS fraud detector flags 07/06/+2557/+2556 personal sender numbers while allowing official Sender IDs', () => {
  assert.equal(isPersonalPhoneSenderLabel('0712345678'), true);
  assert.equal(isPersonalPhoneSenderLabel('0655123456'), true);
  assert.equal(isPersonalPhoneSenderLabel('+255754123456'), true);
  assert.equal(isPersonalPhoneSenderLabel('+255682123456'), true);
  assert.equal(isPersonalPhoneSenderLabel('M-PESA'), false);
  assert.equal(isPersonalPhoneSenderLabel('Mixx by Yas'), false);
  assert.equal(isPersonalPhoneSenderLabel('AirtelMoney'), false);
  assert.equal(isPersonalPhoneSenderLabel('HaloPesa'), false);
  assert.equal(isPersonalPhoneSenderLabel('CRDB'), false);
  assert.equal(isPersonalPhoneSenderLabel('NMB'), false);

  const spoofedSms =
    'From: +255712345678\nBI99FAKEA1 Imethibitishwa. Umepokea TZS 300,000 kutoka kwa 0712345678';
  const parsed = parseAgentSmsText(spoofedSms);
  assert.equal(parsed.isSuspiciousPersonalSender, true);
  assert.ok(parsed.suspiciousReason.includes('+255712345678'));
});
