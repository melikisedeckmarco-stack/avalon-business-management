import { getOrCreateClientDeviceId } from './storage';
import type { UserAccount } from '../types';

export interface RegisteredBiometricCredential {
  credentialId: string;
  deviceLabel: string;
  transports: string[];
  createdAt: string;
  lastUsedAt: string | null;
}

export function isWebAuthnSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.PublicKeyCredential !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.credentials?.create) &&
    Boolean(navigator.credentials?.get)
  );
}

export async function isPlatformBiometricAvailable(): Promise<boolean> {
  if (!isWebAuthnSupported()) return false;
  try {
    if (
      typeof window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable ===
      'function'
    ) {
      return await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    }
    return true;
  } catch {
    return false;
  }
}

export function bufferToBase64Url(buf: ArrayBuffer | ArrayBufferView): string {
  const bytes =
    buf instanceof ArrayBuffer
      ? new Uint8Array(buf)
      : new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlToBuffer(b64u: string): ArrayBuffer {
  const padded = b64u.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const binary = atob(padded + '='.repeat(padLen));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

function mapFriendlyWebAuthnError(err: unknown, swFallback: string): Error {
  if (err instanceof DOMException) {
    if (err.name === 'NotAllowedError') {
      return new Error(
        'Uthibitisho wa Fingerprint/Face ID umeghairiwa au muda umeisha. Jaribu tena, au kama uko ndani ya dirisha dogo (preview), fungua link moja kwa moja kwenye browser ya simu.'
      );
    }
    if (err.name === 'SecurityError') {
      return new Error(
        'Fingerprint inahitaji kufungua AVALON moja kwa moja kwenye browser (HTTPS) badala ya ndani ya iframe.'
      );
    }
    if (err.name === 'InvalidStateError') {
      return new Error('Alama ya kidole ya kifaa hiki tayari imesajiliwa.');
    }
    if (err.name === 'NotSupportedError') {
      return new Error('Kivinjari au kifaa hiki hakina huduma ya Fingerprint/Passkey.');
    }
  }
  if (err instanceof Error && err.message) {
    return err;
  }
  return new Error(swFallback);
}

export async function registerFingerprintPasskey(
  authFetch: (url: string, options?: RequestInit) => Promise<Response>,
  deviceLabel?: string
): Promise<RegisteredBiometricCredential> {
  if (!isWebAuthnSupported()) {
    throw new Error(
      'Kivinjari hiki hakiruhusu Fingerprint/Face ID (WebAuthn). Tumia Chrome au Safari ya kisasa kupitia HTTPS.'
    );
  }

  const optRes = await authFetch('/api/auth/webauthn/register/options', {
    method: 'POST',
  });
  const optData = (await optRes.json().catch(() => ({}))) as {
    options?: {
      rp: { name: string; id: string };
      user: { id: string; name: string; displayName: string };
      challenge: string;
      pubKeyCredParams: Array<{ type: 'public-key'; alg: number }>;
      timeout: number;
      attestation?: AttestationConveyancePreference;
      authenticatorSelection?: AuthenticatorSelectionCriteria;
      excludeCredentials?: Array<{ id: string; type: 'public-key'; transports?: AuthenticatorTransport[] }>;
    };
    error?: string;
  };
  if (!optRes.ok || !optData.options) {
    throw new Error(optData.error || 'Imeshindwa kuanzisha usajili wa Fingerprint.');
  }

  const opts = optData.options;
  let credential: PublicKeyCredential | null = null;
  try {
    credential = (await navigator.credentials.create({
      publicKey: {
        rp: opts.rp,
        user: {
          id: base64UrlToBuffer(opts.user.id),
          name: opts.user.name,
          displayName: opts.user.displayName,
        },
        challenge: base64UrlToBuffer(opts.challenge),
        pubKeyCredParams: opts.pubKeyCredParams,
        timeout: opts.timeout,
        attestation: opts.attestation || 'none',
        authenticatorSelection: opts.authenticatorSelection,
        excludeCredentials: (opts.excludeCredentials || []).map((c) => ({
          id: base64UrlToBuffer(c.id),
          type: 'public-key',
          transports: c.transports,
        })),
      },
    })) as PublicKeyCredential | null;
  } catch (err) {
    throw mapFriendlyWebAuthnError(err, 'Usajili wa Fingerprint umeshindikana.');
  }

  if (!credential) {
    throw new Error('Kifaa hakikurejesha taarifa za Fingerprint.');
  }

  const attResp = credential.response as AuthenticatorAttestationResponse;
  const transports =
    typeof attResp.getTransports === 'function' ? attResp.getTransports() : ['internal'];

  const verifyRes = await authFetch('/api/auth/webauthn/register/verify', {
    method: 'POST',
    body: JSON.stringify({
      credentialId: credential.id,
      rawId: bufferToBase64Url(credential.rawId),
      clientDataJSON: bufferToBase64Url(attResp.clientDataJSON),
      attestationObject: bufferToBase64Url(attResp.attestationObject),
      transports,
      deviceLabel: deviceLabel?.trim() || undefined,
    }),
  });
  const verifyData = (await verifyRes.json().catch(() => ({}))) as {
    credential?: RegisteredBiometricCredential;
    error?: string;
  };
  if (!verifyRes.ok || !verifyData.credential) {
    throw new Error(verifyData.error || 'Uthibitisho wa Fingerprint umeshindwa kwenye server.');
  }
  return verifyData.credential;
}

export async function signInWithFingerprintPasskey(email?: string): Promise<{
  token: string | null;
  user: UserAccount;
}> {
  if (!isWebAuthnSupported()) {
    throw new Error(
      'Kivinjari hiki hakiruhusu Fingerprint/Face ID. Fungua kupitia Chrome au Safari (HTTPS).'
    );
  }

  const deviceId = getOrCreateClientDeviceId();
  const optRes = await fetch('/api/auth/webauthn/login/options', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-Avalon-Client': 'avalon-web',
      'X-Avalon-Device-Id': deviceId,
    },
    body: JSON.stringify({
      ...(email?.trim() ? { email: email.trim() } : {}),
    }),
  });
  const optData = (await optRes.json().catch(() => ({}))) as {
    options?: {
      challenge: string;
      rpId: string;
      timeout: number;
      userVerification: UserVerificationRequirement;
      allowCredentials?: Array<{ id: string; type: 'public-key'; transports?: AuthenticatorTransport[] }>;
    };
    error?: string;
  };
  if (!optRes.ok || !optData.options) {
    throw new Error(optData.error || 'Imeshindwa kuanzisha kuingia kwa Fingerprint.');
  }

  const opts = optData.options;
  let assertion: PublicKeyCredential | null = null;
  try {
    assertion = (await navigator.credentials.get({
      publicKey: {
        challenge: base64UrlToBuffer(opts.challenge),
        rpId: opts.rpId,
        timeout: opts.timeout,
        userVerification: opts.userVerification || 'required',
        allowCredentials: (opts.allowCredentials || []).map((c) => ({
          id: base64UrlToBuffer(c.id),
          type: 'public-key',
          transports: c.transports,
        })),
      },
    })) as PublicKeyCredential | null;
  } catch (err) {
    throw mapFriendlyWebAuthnError(err, 'Imeshindikana kuthibitisha Fingerprint.');
  }

  if (!assertion) {
    throw new Error('Hakuna alama ya kidole iliyochaguliwa.');
  }

  const authResp = assertion.response as AuthenticatorAssertionResponse;
  const verifyRes = await fetch('/api/auth/webauthn/login/verify', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-Avalon-Client': 'avalon-web',
      'X-Avalon-Device-Id': deviceId,
    },
    body: JSON.stringify({
      credentialId: assertion.id,
      rawId: bufferToBase64Url(assertion.rawId),
      clientDataJSON: bufferToBase64Url(authResp.clientDataJSON),
      authenticatorData: bufferToBase64Url(authResp.authenticatorData),
      signature: bufferToBase64Url(authResp.signature),
    }),
  });
  const verifyData = (await verifyRes.json().catch(() => ({}))) as {
    token?: string;
    user?: UserAccount;
    error?: string;
  };
  if (!verifyRes.ok || !verifyData.user) {
    throw new Error(
      verifyData.error ||
        'Fingerprint haijatambuliwa kwenye mfumo. Ingia kwanza kwa namba ya siri au Google kisha uisajili.'
    );
  }
  return {
    token: verifyData.token ?? null,
    user: verifyData.user,
  };
}
