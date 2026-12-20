/**
 * Motor nativo de Web Push (0 dependencias externas)
 * Implementa RFC 8292 (VAPID ES256) y RFC 8291 (cifrado aes128gcm con ECDH P-256 + HKDF-SHA256)
 * Compatible con Chrome, Edge, Opera GX, Firefox y Android (FCM, WNS, Autopush).
 */

const crypto = require('crypto');

function toBase64Url(buf) {
  return Buffer.from(buf)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function fromBase64Url(str) {
  const s = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4));
  return Buffer.from(s + pad, 'base64');
}

/**
 * Genera un par de llaves VAPID (curva P-256 / prime256v1) en formato Base64URL:
 * - publicKey: 65 bytes sin comprimir (0x04 || X || Y)
 * - privateKey: 32 bytes escalar d
 */
function generateVapidKeys() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const pubJwk = publicKey.export({ format: 'jwk' });
  const privJwk = privateKey.export({ format: 'jwk' });
  const x = fromBase64Url(pubJwk.x);
  const y = fromBase64Url(pubJwk.y);
  const d = fromBase64Url(privJwk.d);
  const uncompressedPub = Buffer.concat([Buffer.from([0x04]), x, y]);
  return {
    publicKey: toBase64Url(uncompressedPub),
    privateKey: toBase64Url(d)
  };
}

/**
 * Construye KeyObject privado EC P-256 a partir de publicKey (65B b64url) + privateKey (32B b64url)
 */
function createVapidPrivateKeyObject(publicKeyB64Url, privateKeyB64Url) {
  const pubBuf = fromBase64Url(publicKeyB64Url);
  const privBuf = fromBase64Url(privateKeyB64Url);
  if (pubBuf.length !== 65 || pubBuf[0] !== 0x04) {
    throw new Error('VAPID publicKey inválida (debe ser P-256 sin comprimir de 65 bytes).');
  }
  if (privBuf.length !== 32) {
    throw new Error('VAPID privateKey inválida (debe ser de 32 bytes).');
  }
  const jwk = {
    kty: 'EC',
    crv: 'P-256',
    x: toBase64Url(pubBuf.subarray(1, 33)),
    y: toBase64Url(pubBuf.subarray(33, 65)),
    d: toBase64Url(privBuf)
  };
  return crypto.createPrivateKey({ key: jwk, format: 'jwk' });
}

/**
 * Crea el header Authorization VAPID según RFC 8292 (ES256 JWT)
 */
function buildVapidAuthHeader({ endpoint, subject, publicKey, privateKey, ttlSeconds = 12 * 3600 }) {
  const parsedUrl = new URL(endpoint);
  const aud = `${parsedUrl.protocol}//${parsedUrl.host}`;
  const exp = Math.floor(Date.now() / 1000) + Math.min(24 * 3600, Math.max(60, ttlSeconds));

  const headerB64 = toBase64Url(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const payloadB64 = toBase64Url(JSON.stringify({ aud, exp, sub: subject || 'mailto:gerenteagile@hotmail.com' }));
  const unsignedToken = `${headerB64}.${payloadB64}`;

  const keyObj = createVapidPrivateKeyObject(publicKey, privateKey);
  const sig = crypto.sign('sha256', Buffer.from(unsignedToken, 'utf8'), {
    key: keyObj,
    dsaEncoding: 'ieee-p1363'
  });

  const jwt = `${unsignedToken}.${toBase64Url(sig)}`;
  return `vapid t=${jwt}, k=${publicKey}`;
}

/**
 * Cifra el payload JSON según RFC 8291 + RFC 8188 (Content-Encoding: aes128gcm)
 */
function encryptWebPushPayload(subscription, payloadStr) {
  const userPublicKey = fromBase64Url(subscription.keys?.p256dh || '');
  const authSecret = fromBase64Url(subscription.keys?.auth || '');

  if (userPublicKey.length !== 65 || userPublicKey[0] !== 0x04) {
    throw new Error('Llave p256dh de suscripción inválida.');
  }
  if (authSecret.length !== 16) {
    throw new Error('Secreto auth de suscripción inválido.');
  }

  // 1. Par efímero ECDH P-256 del servidor
  const serverEcdh = crypto.createECDH('prime256v1');
  serverEcdh.generateKeys();
  const serverPublicKey = serverEcdh.getPublicKey(); // 65 bytes sin comprimir
  const sharedSecret = serverEcdh.computeSecret(userPublicKey); // 32 bytes

  // 2. Salt aleatorio de 16 bytes
  const salt = crypto.randomBytes(16);

  // 3. IKM según RFC 8291 sección 3.3:
  //    key_info = "WebPush: info\0" || ua_public (65) || as_public (65)
  //    IKM = HKDF-SHA256(ikm=ecdh_secret, salt=auth_secret, info=key_info, len=32)
  const keyInfo = Buffer.concat([
    Buffer.from('WebPush: info\0', 'ascii'),
    userPublicKey,
    serverPublicKey
  ]);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', sharedSecret, authSecret, keyInfo, 32));

  // 4. CEK (16B) y NONCE (12B) según RFC 8291 sección 3.4:
  //    CEK = HKDF-SHA256(ikm=IKM, salt=salt, info="Content-Encoding: aes128gcm\0", len=16)
  //    NONCE = HKDF-SHA256(ikm=IKM, salt=salt, info="Content-Encoding: nonce\0", len=12)
  const cek = Buffer.from(
    crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0', 'ascii'), 16)
  );
  const nonce = Buffer.from(
    crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0', 'ascii'), 12)
  );

  // 5. Plaintext + delimitador 0x02 (último registro RFC 8188)
  const plaintext = Buffer.concat([Buffer.from(String(payloadStr || ''), 'utf8'), Buffer.from([0x02])]);

  // 6. Cifrado AES-128-GCM
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag(); // 16 bytes

  // 7. Encabezado RFC 8188 aes128gcm:
  //    salt (16B) || rs (4B uint32 BE = 4096) || idlen (1B = 65) || keyid (65B serverPublicKey)
  const rsBuf = Buffer.alloc(4);
  rsBuf.writeUInt32BE(4096, 0);
  const idLenBuf = Buffer.from([serverPublicKey.length]);

  return Buffer.concat([salt, rsBuf, idLenBuf, serverPublicKey, encrypted, authTag]);
}

/**
 * Envía una notificación Web Push real a una suscripción de navegador (Windows/Android/macOS)
 */
async function sendWebPushNotification(subscription, payloadObj, vapidConfig, options = {}) {
  if (!subscription || !subscription.endpoint) {
    throw new Error('Suscripción Web Push sin endpoint.');
  }
  const ttl = Number(options.ttl || 86400);
  const urgency = options.urgency || 'high';
  const payloadStr = typeof payloadObj === 'string' ? payloadObj : JSON.stringify(payloadObj || {});

  const authHeader = buildVapidAuthHeader({
    endpoint: subscription.endpoint,
    subject: vapidConfig.subject || 'mailto:gerenteagile@hotmail.com',
    publicKey: vapidConfig.publicKey,
    privateKey: vapidConfig.privateKey
  });

  const headers = {
    Authorization: authHeader,
    TTL: String(ttl),
    Urgency: urgency
  };

  let body;
  if (payloadStr && subscription.keys?.p256dh && subscription.keys?.auth) {
    body = encryptWebPushPayload(subscription, payloadStr);
    headers['Content-Encoding'] = 'aes128gcm';
    headers['Content-Type'] = 'application/octet-stream';
    headers['Content-Length'] = String(body.length);
  } else {
    headers['Content-Length'] = '0';
  }

  const res = await fetch(subscription.endpoint, {
    method: 'POST',
    headers,
    body
  });

  const respText = await res.text().catch(() => '');
  // 201 Created / 200 OK / 202 Accepted = entregado al servicio Push (FCM/WNS/Autopush)
  if (res.status >= 200 && res.status < 300) {
    return { ok: true, status: res.status };
  }
  // 404 / 410 = suscripción expirada o revocada por el usuario (debe eliminarse)
  if (res.status === 404 || res.status === 410) {
    return { ok: false, expired: true, status: res.status, message: respText.substring(0, 200) };
  }
  return {
    ok: false,
    expired: false,
    status: res.status,
    message: respText.substring(0, 220) || `Push HTTP ${res.status}`
  };
}

module.exports = {
  generateVapidKeys,
  buildVapidAuthHeader,
  encryptWebPushPayload,
  sendWebPushNotification,
  toBase64Url,
  fromBase64Url
};
