import crypto from 'node:crypto';

export interface WebAuthnRequestContext {
  rpId: string;
  expectedOrigins: string[];
}

export function resolveWebAuthnContext(params: {
  originHeader?: unknown;
  hostHeader?: unknown;
  forwardedHostHeader?: unknown;
  trustProxy: boolean | number;
  isHttps: boolean;
}): WebAuthnRequestContext {
  const trustProxyActive = params.trustProxy !== false && params.trustProxy !== 0;
  const rawForwardedHost =
    trustProxyActive && typeof params.forwardedHostHeader === 'string'
      ? params.forwardedHostHeader.split(',')[0].trim()
      : '';
  const rawHost =
    rawForwardedHost ||
    (typeof params.hostHeader === 'string' ? params.hostHeader.trim() : '');

  let hostWithPort = 'localhost';
  if (rawHost && /^[a-z0-9.-]+(?::\d{1,5})?$/i.test(rawHost)) {
    hostWithPort = rawHost.toLowerCase();
  }
  const rpId = hostWithPort.split(':')[0] || 'localhost';

  const origins = new Set<string>();
  const proto = params.isHttps ? 'https' : 'http';
  origins.add(`${proto}://${hostWithPort}`);
  if (params.isHttps) {
    origins.add(`https://${hostWithPort}`);
  }
  if (typeof params.originHeader === 'string') {
    try {
      const parsed = new URL(params.originHeader.trim());
      if (parsed.hostname.toLowerCase() === rpId && (parsed.protocol === 'https:' || parsed.protocol === 'http:')) {
        origins.add(parsed.origin);
      }
    } catch {
      // Ignore malformed origin header
    }
  }

  return {
    rpId,
    expectedOrigins: Array.from(origins),
  };
}

// Minimal RFC 8949 CBOR decoder supporting WebAuthn attestationObject and COSE keys
function decodeCborValue(buf: Buffer, offset: number): { value: unknown; nextOffset: number } {
  if (offset >= buf.length) {
    throw new Error('Unexpected end of CBOR buffer.');
  }
  const initial = buf[offset];
  const majorType = initial >> 5;
  const additional = initial & 0x1f;
  let pos = offset + 1;

  const readUint = (): number => {
    if (additional < 24) return additional;
    if (additional === 24) {
      const val = buf.readUInt8(pos);
      pos += 1;
      return val;
    }
    if (additional === 25) {
      const val = buf.readUInt16BE(pos);
      pos += 2;
      return val;
    }
    if (additional === 26) {
      const val = buf.readUInt32BE(pos);
      pos += 4;
      return val;
    }
    if (additional === 27) {
      const val = Number(buf.readBigUInt64BE(pos));
      pos += 8;
      return val;
    }
    throw new Error(`Unsupported CBOR length encoding: ${additional}`);
  };

  if (majorType === 0) {
    return { value: readUint(), nextOffset: pos };
  }
  if (majorType === 1) {
    return { value: -1 - readUint(), nextOffset: pos };
  }
  if (majorType === 2) {
    const len = readUint();
    const slice = buf.subarray(pos, pos + len);
    if (slice.length !== len) throw new Error('Truncated CBOR byte string.');
    return { value: Buffer.from(slice), nextOffset: pos + len };
  }
  if (majorType === 3) {
    const len = readUint();
    const slice = buf.subarray(pos, pos + len);
    if (slice.length !== len) throw new Error('Truncated CBOR text string.');
    return { value: slice.toString('utf8'), nextOffset: pos + len };
  }
  if (majorType === 4) {
    const len = readUint();
    const arr: unknown[] = [];
    for (let i = 0; i < len; i += 1) {
      const item = decodeCborValue(buf, pos);
      arr.push(item.value);
      pos = item.nextOffset;
    }
    return { value: arr, nextOffset: pos };
  }
  if (majorType === 5) {
    const len = readUint();
    const map = new Map<string | number, unknown>();
    for (let i = 0; i < len; i += 1) {
      const k = decodeCborValue(buf, pos);
      pos = k.nextOffset;
      const v = decodeCborValue(buf, pos);
      pos = v.nextOffset;
      if (typeof k.value === 'string' || typeof k.value === 'number') {
        map.set(k.value, v.value);
      }
    }
    return { value: map, nextOffset: pos };
  }
  if (majorType === 7) {
    if (additional === 20) return { value: false, nextOffset: pos };
    if (additional === 21) return { value: true, nextOffset: pos };
    if (additional === 22) return { value: null, nextOffset: pos };
    if (additional === 23) return { value: undefined, nextOffset: pos };
  }
  throw new Error(`Unsupported CBOR major type ${majorType}`);
}

function parseCosePublicKeyToSpki(coseMap: Map<string | number, unknown>): {
  spkiDer: Buffer;
  alg: number;
} {
  const kty = coseMap.get(1);
  const alg = Number(coseMap.get(3));

  if (kty === 2 && alg === -7) {
    const crv = coseMap.get(-1);
    const x = coseMap.get(-2);
    const y = coseMap.get(-3);
    if (crv !== 1 || !Buffer.isBuffer(x) || !Buffer.isBuffer(y)) {
      throw new Error('Invalid EC2 P-256 COSE public key parameters.');
    }
    const keyObj = crypto.createPublicKey({
      key: {
        kty: 'EC',
        crv: 'P-256',
        x: x.toString('base64url'),
        y: y.toString('base64url'),
      },
      format: 'jwk',
    });
    return {
      spkiDer: keyObj.export({ type: 'spki', format: 'der' }),
      alg,
    };
  }

  if (kty === 3 && alg === -257) {
    const n = coseMap.get(-1);
    const e = coseMap.get(-2);
    if (!Buffer.isBuffer(n) || !Buffer.isBuffer(e)) {
      throw new Error('Invalid RSA COSE public key parameters.');
    }
    const keyObj = crypto.createPublicKey({
      key: {
        kty: 'RSA',
        n: n.toString('base64url'),
        e: e.toString('base64url'),
      },
      format: 'jwk',
    });
    return {
      spkiDer: keyObj.export({ type: 'spki', format: 'der' }),
      alg,
    };
  }

  throw new Error(`Unsupported biometric key algorithm (${alg}).`);
}

function assertExpectedClientData(params: {
  clientDataJsonB64: string;
  expectedType: 'webauthn.create' | 'webauthn.get';
  expectedChallenge: string;
  expectedOrigins: string[];
}): Buffer {
  const rawBuf = Buffer.from(params.clientDataJsonB64, 'base64url');
  let parsed: { type?: unknown; challenge?: unknown; origin?: unknown; crossOrigin?: unknown };
  try {
    parsed = JSON.parse(rawBuf.toString('utf8'));
  } catch {
    throw new Error('Invalid WebAuthn clientDataJSON.');
  }
  if (parsed.type !== params.expectedType) {
    throw new Error(`Unexpected WebAuthn ceremony type: ${String(parsed.type)}.`);
  }
  if (typeof parsed.challenge !== 'string' || parsed.challenge !== params.expectedChallenge) {
    throw new Error('WebAuthn challenge mismatch.');
  }
  if (
    typeof parsed.origin !== 'string' ||
    !params.expectedOrigins.includes(parsed.origin)
  ) {
    throw new Error('WebAuthn origin mismatch.');
  }
  return rawBuf;
}

export function verifyWebAuthnRegistration(params: {
  credentialIdB64: string;
  rawIdB64: string;
  clientDataJsonB64: string;
  attestationObjectB64: string;
  expectedChallenge: string;
  expectedRpId: string;
  expectedOrigins: string[];
}): {
  credentialId: string;
  publicKeySpkiB64: string;
  alg: number;
  signCount: number;
} {
  assertExpectedClientData({
    clientDataJsonB64: params.clientDataJsonB64,
    expectedType: 'webauthn.create',
    expectedChallenge: params.expectedChallenge,
    expectedOrigins: params.expectedOrigins,
  });

  const attBuf = Buffer.from(params.attestationObjectB64, 'base64url');
  const decodedAtt = decodeCborValue(attBuf, 0).value;
  if (!(decodedAtt instanceof Map)) {
    throw new Error('Invalid attestationObject CBOR map.');
  }
  const authData = decodedAtt.get('authData');
  if (!Buffer.isBuffer(authData) || authData.length < 55) {
    throw new Error('Invalid WebAuthn authenticatorData.');
  }

  const rpIdHash = authData.subarray(0, 32);
  const expectedRpHash = crypto
    .createHash('sha256')
    .update(params.expectedRpId, 'utf8')
    .digest();
  if (!crypto.timingSafeEqual(rpIdHash, expectedRpHash)) {
    throw new Error('WebAuthn RP ID hash mismatch.');
  }

  const flags = authData[32];
  const userPresent = (flags & 0x01) !== 0;
  const userVerified = (flags & 0x04) !== 0;
  const attestedCredData = (flags & 0x40) !== 0;
  if (!userPresent || !userVerified || !attestedCredData) {
    throw new Error('Biometric verification & credential attestation flags are required.');
  }

  const signCount = authData.readUInt32BE(33);
  const credIdLen = authData.readUInt16BE(53);
  const credIdStart = 55;
  const credIdEnd = credIdStart + credIdLen;
  if (credIdEnd > authData.length) {
    throw new Error('Invalid attested credential ID length.');
  }
  const credIdBuf = authData.subarray(credIdStart, credIdEnd);
  const derivedCredIdB64 = credIdBuf.toString('base64url');

  const rawIdBuf = Buffer.from(params.rawIdB64 || params.credentialIdB64, 'base64url');
  if (!crypto.timingSafeEqual(credIdBuf, rawIdBuf)) {
    throw new Error('Credential ID mismatch during registration.');
  }

  const coseSlice = authData.subarray(credIdEnd);
  const decodedCose = decodeCborValue(coseSlice, 0).value;
  if (!(decodedCose instanceof Map)) {
    throw new Error('Invalid COSE public key format.');
  }

  const { spkiDer, alg } = parseCosePublicKeyToSpki(decodedCose);
  return {
    credentialId: derivedCredIdB64,
    publicKeySpkiB64: spkiDer.toString('base64url'),
    alg,
    signCount,
  };
}

export function verifyWebAuthnAssertion(params: {
  clientDataJsonB64: string;
  authenticatorDataB64: string;
  signatureB64: string;
  publicKeySpkiB64: string;
  storedSignCount: number;
  expectedChallenge: string;
  expectedRpId: string;
  expectedOrigins: string[];
}): { newSignCount: number } {
  const clientDataBuf = assertExpectedClientData({
    clientDataJsonB64: params.clientDataJsonB64,
    expectedType: 'webauthn.get',
    expectedChallenge: params.expectedChallenge,
    expectedOrigins: params.expectedOrigins,
  });

  const authDataBuf = Buffer.from(params.authenticatorDataB64, 'base64url');
  if (authDataBuf.length < 37) {
    throw new Error('Invalid authenticatorData payload.');
  }

  const rpIdHash = authDataBuf.subarray(0, 32);
  const expectedRpHash = crypto
    .createHash('sha256')
    .update(params.expectedRpId, 'utf8')
    .digest();
  if (!crypto.timingSafeEqual(rpIdHash, expectedRpHash)) {
    throw new Error('WebAuthn RP ID hash mismatch.');
  }

  const flags = authDataBuf[32];
  const userPresent = (flags & 0x01) !== 0;
  const userVerified = (flags & 0x04) !== 0;
  if (!userPresent || !userVerified) {
    throw new Error('Device biometric verification (fingerprint / Face ID) was not completed.');
  }

  const newSignCount = authDataBuf.readUInt32BE(33);
  if (params.storedSignCount > 0 && newSignCount > 0 && newSignCount <= params.storedSignCount) {
    throw new Error('Biometric credential signature counter anomaly detected.');
  }

  const spkiDer = Buffer.from(params.publicKeySpkiB64, 'base64url');
  const publicKey = crypto.createPublicKey({
    key: spkiDer,
    format: 'der',
    type: 'spki',
  });

  const clientDataHash = crypto.createHash('sha256').update(clientDataBuf).digest();
  const signedBytes = Buffer.concat([authDataBuf, clientDataHash]);
  const signatureBuf = Buffer.from(params.signatureB64, 'base64url');

  const verified = crypto.verify('sha256', signedBytes, publicKey, signatureBuf);
  if (!verified) {
    throw new Error('Invalid biometric cryptographic signature.');
  }

  return {
    newSignCount: Math.max(params.storedSignCount, newSignCount),
  };
}
