/**
 * Integración nativa (0 dependencias externas) con Mercado Pago Checkout Pro (Perú - PEN)
 * Soporta Sandbox (Access Token TEST-...) y Producción (Access Token APP_USR-...)
 */

const crypto = require('crypto');

const MP_API_BASE = 'https://api.mercadopago.com';

function detectMpEnv(accessToken, configuredEnv = 'sandbox') {
  const tok = String(accessToken || '').trim();
  if (tok.startsWith('TEST-')) return 'sandbox';
  if (configuredEnv === 'production' && tok.startsWith('APP_USR-')) return 'production';
  return configuredEnv === 'production' ? 'production' : 'sandbox';
}

/**
 * Crea una preferencia de Checkout Pro en Mercado Pago (POST /checkout/preferences)
 */
async function createMercadoPagoPreference({
  accessToken,
  env = 'sandbox',
  debt,
  payerEmail,
  baseUrl,
  currency = 'PEN'
}) {
  const token = String(accessToken || '').trim();
  if (!token) {
    throw new Error('Falta el Access Token de Mercado Pago. Configúralo en "Config. Admin / Medios".');
  }

  const unitPrice = Math.round(Number(debt.amount) * 100) / 100;
  if (!isFinite(unitPrice) || unitPrice <= 0) {
    throw new Error('El monto a pagar debe ser mayor a 0.');
  }

  const cleanBase = String(baseUrl || '').replace(/\/+$/, '');
  const isHttps = cleanBase.startsWith('https://');
  const debtIdEnc = encodeURIComponent(debt.id);

  const body = {
    items: [
      {
        id: debt.id,
        title: `Pago a ${debt.provider} (${debt.receiptCode || debt.id})`.substring(0, 200),
        description: String(debt.concept || 'Pago directo a proveedor — PayControl Enterprise').substring(0, 250),
        quantity: 1,
        currency_id: String(currency || 'PEN').toUpperCase(),
        unit_price: unitPrice
      }
    ],
    payer: {
      email: String(payerEmail || 'test_user@testuser.com').trim()
    },
    external_reference: debt.id,
    back_urls: {
      success: `${cleanBase}/api/mercadopago/return?result=success&debtId=${debtIdEnc}`,
      pending: `${cleanBase}/api/mercadopago/return?result=pending&debtId=${debtIdEnc}`,
      failure: `${cleanBase}/api/mercadopago/return?result=failure&debtId=${debtIdEnc}`
    },
    payment_methods: {
      excluded_payment_types: [{ id: 'ticket' }],
      installments: 12
    },
    statement_descriptor: 'PAYCONTROL'
  };

  // Mercado Pago solo permite auto_return y notification_url con HTTPS público (ej. Render)
  if (isHttps) {
    body.auto_return = 'approved';
    body.notification_url = `${cleanBase}/api/mercadopago/webhook`;
  }

  const res = await fetch(`${MP_API_BASE}/checkout/preferences`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify(body)
  });

  const text = await res.text();
  let data = {};
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`Respuesta inválida de Mercado Pago (HTTP ${res.status}): ${text.substring(0, 180)}`);
  }

  if (!res.ok || !data.id) {
    const detail = data.message || data.error || `Error Mercado Pago HTTP ${res.status}`;
    throw new Error(detail);
  }

  const effectiveEnv = detectMpEnv(token, env);
  const checkoutUrl = effectiveEnv === 'sandbox'
    ? (data.sandbox_init_point || data.init_point)
    : (data.init_point || data.sandbox_init_point);

  if (!checkoutUrl) {
    throw new Error('Mercado Pago no devolvió una URL de pago válida.');
  }

  return {
    preferenceId: data.id,
    initPoint: data.init_point,
    sandboxInitPoint: data.sandbox_init_point,
    checkoutUrl,
    env: effectiveEnv
  };
}

/**
 * Consulta un pago oficial en Mercado Pago (GET /v1/payments/:id)
 */
async function getMercadoPagoPayment({ accessToken, paymentId }) {
  const token = String(accessToken || '').trim();
  if (!token) throw new Error('Access Token de Mercado Pago no configurado.');
  const pid = String(paymentId || '').trim();
  if (!pid || !/^\d+$/.test(pid)) {
    throw new Error('ID de pago de Mercado Pago inválido.');
  }

  const res = await fetch(`${MP_API_BASE}/v1/payments/${encodeURIComponent(pid)}`, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`
    }
  });

  const text = await res.text();
  let data = {};
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`Error al leer estado de pago en Mercado Pago (HTTP ${res.status}).`);
  }

  if (!res.ok || !data.id) {
    throw new Error(data.message || `No se pudo verificar el pago #${pid} en Mercado Pago (HTTP ${res.status}).`);
  }

  return data;
}

/**
 * Genera un Card Token directamente vía API REST de Mercado Pago (POST /v1/card_tokens)
 * Funciona tanto en http://localhost (sin bloqueo HTTPS/Opera) como en Render.
 */
async function createMercadoPagoCardToken({
  publicKey,
  cardNumber,
  expirationMonth,
  expirationYear,
  securityCode,
  cardholderName,
  identificationType = 'DNI',
  identificationNumber = '12345678'
}) {
  const pub = String(publicKey || '').trim();
  if (!pub) throw new Error('Public Key de Mercado Pago no configurada.');

  const cleanNum = String(cardNumber || '').replace(/\D/g, '');
  const expMonth = parseInt(expirationMonth, 10);
  const expYear = parseInt(expirationYear, 10);
  const fullYear = expYear < 100 ? 2000 + expYear : expYear;

  const body = {
    card_number: cleanNum,
    expiration_month: expMonth,
    expiration_year: fullYear,
    security_code: String(securityCode || '').replace(/\D/g, ''),
    cardholder: {
      name: String(cardholderName || 'APRO').trim(),
      identification: {
        type: String(identificationType || 'DNI').trim().toUpperCase(),
        number: String(identificationNumber || '12345678').replace(/\D/g, '') || '12345678'
      }
    }
  };

  const res = await fetch(`${MP_API_BASE}/v1/card_tokens?public_key=${encodeURIComponent(pub)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });

  const text = await res.text();
  let data = {};
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`Error al tokenizar tarjeta en Mercado Pago (HTTP ${res.status}).`);
  }

  if (!res.ok || !data.id) {
    const causeMsg = Array.isArray(data.cause) && data.cause[0]?.description
      ? ` — ${data.cause[0].description}`
      : '';
    throw new Error(`${data.message || data.error || 'No se pudo generar el token de tarjeta en Mercado Pago'}${causeMsg}`);
  }

  return data;
}

/**
 * Consulta método de pago e issuer en Mercado Pago según los primeros 6 dígitos (BIN)
 */
async function lookupMercadoPagoBin({ publicKey, bin }) {
  const pub = String(publicKey || '').trim();
  const cleanBin = String(bin || '').replace(/\D/g, '').slice(0, 6);
  if (!pub || cleanBin.length < 6) return null;
  try {
    const res = await fetch(
      `${MP_API_BASE}/v1/payment_methods/search?public_key=${encodeURIComponent(pub)}&bins=${encodeURIComponent(cleanBin)}`,
      { method: 'GET', headers: { Accept: 'application/json' } }
    );
    if (!res.ok) return null;
    const data = await res.json();
    const first = Array.isArray(data?.results) ? data.results[0] : null;
    if (!first) return null;
    return {
      paymentMethodId: first.id || null,
      paymentTypeId: first.payment_type_id || 'credit_card',
      issuerId: first.issuer?.id || null
    };
  } catch {
    return null;
  }
}

/**
 * Procesa un pago directo SIN salir de la web usando Mercado Pago Orders API (POST /v1/orders),
 * con respaldo automático a Payments API (POST /v1/payments) para apps heredadas TEST-...
 */
async function createMercadoPagoDirectPayment({
  accessToken,
  amount,
  token,
  paymentMethodId,
  paymentTypeId = 'credit_card',
  issuerId = null,
  installments = 1,
  description = 'Pago directo a proveedor - PayControl',
  externalReference = '',
  payerEmail = 'comprador.prueba@paycontrol.pe',
  identificationType = 'DNI',
  identificationNumber = '12345678'
}) {
  const secret = String(accessToken || '').trim();
  if (!secret) throw new Error('Access Token de Mercado Pago no configurado.');
  if (!token) throw new Error('Falta el token de tarjeta generado por Mercado Pago.');

  const txAmount = Math.round(Number(amount) * 100) / 100;
  if (!isFinite(txAmount) || txAmount <= 0) {
    throw new Error('El importe a pagar debe ser mayor a 0.');
  }

  const methodId = String(paymentMethodId || 'visa').trim().toLowerCase();
  const methodType = String(paymentTypeId || 'credit_card').trim().toLowerCase();
  const cleanInst = Math.max(1, parseInt(installments, 10) || 1);
  const cleanEmail = String(payerEmail || 'comprador.prueba@paycontrol.pe').trim();
  const cleanExtRef = String(externalReference || `paycontrol-${Date.now()}`).trim().substring(0, 64);

  const idempotencyKey = typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `mp-${Date.now()}-${Math.random().toString(36).slice(2)}`;

  // 1. Intentar Mercado Pago Orders API v1 (Checkout API 2025/2026 - soporta Cuentas de Prueba APP_USR)
  const orderPayload = {
    type: 'online',
    processing_mode: 'automatic',
    total_amount: txAmount.toFixed(2),
    external_reference: cleanExtRef,
    description: String(description || 'Pago directo a proveedor').substring(0, 200),
    payer: {
      email: cleanEmail
    },
    transactions: {
      payments: [
        {
          amount: txAmount.toFixed(2),
          payment_method: {
            id: methodId,
            type: methodType,
            token: String(token).trim(),
            installments: cleanInst
          }
        }
      ]
    }
  };

  const ordRes = await fetch(`${MP_API_BASE}/v1/orders`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${secret}`,
      'X-Idempotency-Key': idempotencyKey
    },
    body: JSON.stringify(orderPayload)
  });

  const ordText = await ordRes.text();
  let ordData = {};
  try {
    ordData = JSON.parse(ordText);
  } catch {
    ordData = {};
  }

  if (ordRes.ok && ordData.id) {
    const firstPay = Array.isArray(ordData.transactions?.payments) ? ordData.transactions.payments[0] : null;
    const rawStatus = String(firstPay?.status || ordData.status || '').toLowerCase();
    const rawDetail = String(firstPay?.status_detail || ordData.status_detail || '').toLowerCase();
    const normalizedStatus = (rawStatus === 'processed' || rawDetail === 'accredited')
      ? 'approved'
      : ((rawStatus === 'in_process' || rawStatus === 'action_required' || rawDetail === 'pending_contingency')
          ? 'in_process'
          : 'rejected');

    return {
      apiUsed: 'orders',
      id: firstPay?.id || ordData.id,
      orderId: ordData.id,
      paymentId: firstPay?.id || ordData.id,
      referenceId: firstPay?.reference_id || '',
      authorizationCode: firstPay?.authorization_code || '',
      status: normalizedStatus,
      rawStatus,
      status_detail: rawDetail || rawStatus,
      payment_method_id: firstPay?.payment_method?.id || methodId,
      payment_type_id: firstPay?.payment_method?.type || methodType,
      date_approved: ordData.created_date || new Date().toISOString(),
      currency_id: ordData.currency || 'PEN',
      raw: ordData
    };
  }

  // Si Orders API falló por error de tarjeta/datos del negocio (400/422), reportar directamente
  if (ordRes.status === 400 || ordRes.status === 422) {
    const errItem = Array.isArray(ordData.errors) ? ordData.errors[0] : null;
    const detail = errItem?.details?.[0] || errItem?.message || ordData.message || `Error Mercado Pago Orders (HTTP ${ordRes.status})`;
    throw new Error(detail);
  }

  // 2. Respaldo automático: Payments API v1 (para credenciales heredadas TEST-...)
  const payPayload = {
    transaction_amount: txAmount,
    token: String(token).trim(),
    description: String(description).substring(0, 240),
    installments: cleanInst,
    payment_method_id: methodId,
    external_reference: cleanExtRef,
    payer: {
      email: cleanEmail,
      identification: {
        type: String(identificationType || 'DNI').trim().toUpperCase(),
        number: String(identificationNumber || '12345678').replace(/\D/g, '') || '12345678'
      }
    }
  };
  if (issuerId !== null && issuerId !== undefined && issuerId !== '') {
    payPayload.issuer_id = Number(issuerId) || issuerId;
  }

  const payRes = await fetch(`${MP_API_BASE}/v1/payments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${secret}`,
      'X-Idempotency-Key': `${idempotencyKey}-p`
    },
    body: JSON.stringify(payPayload)
  });

  const payText = await payRes.text();
  let payData = {};
  try {
    payData = JSON.parse(payText);
  } catch {
    throw new Error(`Respuesta inesperada de Mercado Pago (HTTP ${payRes.status}): ${payText.substring(0, 180)}`);
  }

  if (!payRes.ok) {
    const ordErr = Array.isArray(ordData.errors) && ordData.errors[0]?.message ? ` (${ordData.errors[0].message})` : '';
    const causeMsg = Array.isArray(payData.cause) && payData.cause[0]?.description
      ? ` — ${payData.cause[0].description}`
      : '';
    throw new Error(`${payData.message || payData.error || 'Error al procesar pago en Mercado Pago'}${causeMsg}${ordErr}`);
  }

  return {
    ...payData,
    apiUsed: 'payments',
    orderId: null,
    paymentId: String(payData.id),
    authorizationCode: payData.authorization_code || ''
  };
}

module.exports = {
  detectMpEnv,
  createMercadoPagoPreference,
  getMercadoPagoPayment,
  createMercadoPagoCardToken,
  lookupMercadoPagoBin,
  createMercadoPagoDirectPayment
};
