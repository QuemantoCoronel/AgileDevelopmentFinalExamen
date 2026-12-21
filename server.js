const http = require('http');
const fs = require('fs');
const path = require('path');
const url = require('url');
const crypto = require('crypto');
const zlib = require('zlib');
const {
  generateMonthlyReportPdf,
  generateDirectPaymentVoucherPdf,
  sendMonthlyReportEmail,
  formatMonthLabel
} = require('./lib/pdf-and-mail');
const {
  detectMpEnv,
  createMercadoPagoPreference,
  getMercadoPagoPayment,
  createMercadoPagoCardToken,
  lookupMercadoPagoBin,
  createMercadoPagoDirectPayment
} = require('./lib/mercadopago');
const {
  generateVapidKeys,
  sendWebPushNotification
} = require('./lib/webpush');

function isValidLuhn(cardNumber) {
  const digits = String(cardNumber || '').replace(/\D/g, '');
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = parseInt(digits[i], 10);
    if (shouldDouble) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

function detectCardBrand(cardNumber) {
  const d = String(cardNumber || '').replace(/\D/g, '');
  if (/^4/.test(d)) return 'Visa';
  if (/^(5[1-5]|222[1-9]|22[3-9]\d|2[3-6]\d{2}|27[01]\d|2720)/.test(d)) return 'Mastercard';
  if (/^3[47]/.test(d)) return 'American Express';
  if (/^3(?:0[0-5]|[68])/.test(d)) return 'Diners Club';
  return '';
}

function isCardExpiryActive(expiryStr) {
  const m = String(expiryStr || '').trim().match(/^(0[1-9]|1[0-2])\/(\d{2})$/);
  if (!m) return { valid: false, message: 'La fecha de vencimiento debe tener formato MM/AA (ej. 08/29).' };
  const expMonth = parseInt(m[1], 10);
  const expYear = 2000 + parseInt(m[2], 10);
  const now = new Date();
  const curYear = now.getFullYear();
  const curMonth = now.getMonth() + 1;
  if (expYear < curYear || (expYear === curYear && expMonth < curMonth)) {
    return { valid: false, message: `La tarjeta ingresada se encuentra vencida (${expiryStr}). Use una tarjeta vigente.` };
  }
  return { valid: true };
}

const PERU_CCI_BANK_PREFIXES = {
  '002': 'BCP (Banco de Crédito del Perú)',
  '003': 'Interbank',
  '007': 'Citibank',
  '009': 'Scotiabank Perú',
  '011': 'BBVA Perú',
  '018': 'Banco de la Nación',
  '023': 'Banco de Comercio',
  '035': 'Banco Pichincha',
  '038': 'BanBif',
  '043': 'Banco del Comercio',
  '049': 'MiBanco',
  '053': 'Banco GNB',
  '054': 'Banco Falabella',
  '055': 'Banco Ripley',
  '056': 'Banco Santander Perú',
  '058': 'Alfin Banco',
  '801': 'Caja Piura',
  '802': 'Caja Trujillo',
  '803': 'Caja Arequipa',
  '806': 'Caja Cusco',
  '808': 'Caja Huancayo',
  '809': 'Caja Ica',
  '812': 'Caja Sullana',
  '813': 'Caja Tacna'
};

const PERU_LOCAL_ACCOUNT_LENGTHS = {
  'BCP (Banco de Crédito del Perú)': [13, 14],
  'BBVA Perú': [18],
  'Interbank': [13],
  'Scotiabank Perú': [10],
  'Banco de la Nación': [11],
  'BanBif': [12]
};

function validatePeruvianBankAccount(rawAccount, selectedBank = '') {
  const trimmed = String(rawAccount || '').trim();
  const bank = String(selectedBank || '').trim();
  if (!trimmed) {
    return { valid: true, normalized: '', detectedBank: bank, accountType: '' };
  }

  if (!/^[0-9\-\s]+$/.test(trimmed)) {
    return {
      valid: false,
      message: 'Cuenta bancaria inválida: solo debe contener números (y opcionalmente guiones o espacios).'
    };
  }

  const digits = trimmed.replace(/\D/g, '');

  // Rechazar secuencias obviamente ficticias
  if (/^(\d)\1+$/.test(digits)) {
    return {
      valid: false,
      message: 'Cuenta bancaria inválida: no puede estar formada por un solo dígito repetido.'
    };
  }
  const ascSeq = '012345678901234567890123456789';
  const descSeq = '987654321098765432109876543210';
  if (digits.length >= 8 && (ascSeq.includes(digits) || descSeq.includes(digits))) {
    return {
      valid: false,
      message: 'Cuenta bancaria inválida: no se permiten secuencias numéricas consecutivas ficticias.'
    };
  }

  // Caso 1: CCI Peruano oficial (20 dígitos)
  if (digits.length === 20) {
    const prefix = digits.slice(0, 3);
    let detectedBank = PERU_CCI_BANK_PREFIXES[prefix] || '';
    if (!detectedBank && Number(prefix) >= 800 && Number(prefix) <= 899) {
      detectedBank = 'Caja Municipal / Rural';
    }
    if (!detectedBank) {
      return {
        valid: false,
        message: `CCI inválido: el código de entidad '${prefix}' no corresponde a ningún banco o caja registrada en el Perú (ej. 002 BCP, 003 Interbank, 009 Scotiabank, 011 BBVA, 018 Banco de la Nación, 038 BanBif).`
      };
    }
    if (bank && bank !== 'Otro Banco' && detectedBank !== 'Caja Municipal / Rural') {
      const bankLower = bank.toLowerCase();
      const detLower = detectedBank.toLowerCase();
      if (!bankLower.includes(detLower.split(' ')[0]) && !detLower.includes(bankLower.split(' ')[0])) {
        return {
          valid: false,
          message: `Inconsistencia en CCI: el prefijo '${prefix}' pertenece a ${detectedBank}, pero seleccionaste ${bank}.`
        };
      }
    }
    return {
      valid: true,
      normalized: trimmed,
      digits,
      accountType: 'CCI',
      detectedBank: bank || detectedBank
    };
  }

  // Caso 2: Cuenta local bancaria peruana
  if (digits.length < 10 || digits.length > 18) {
    return {
      valid: false,
      message: `Cuenta bancaria inválida (${digits.length} dígitos): ingrese una cuenta local válida (10 a 18 dígitos según banco) o un CCI peruano de exactamente 20 dígitos.`
    };
  }

  if (bank && PERU_LOCAL_ACCOUNT_LENGTHS[bank]) {
    const allowed = PERU_LOCAL_ACCOUNT_LENGTHS[bank];
    if (!allowed.includes(digits.length)) {
      return {
        valid: false,
        message: `Cuenta local inválida para ${bank}: debe tener ${allowed.join(' o ')} dígitos (ingresaste ${digits.length}) o un CCI de 20 dígitos.`
      };
    }
  }

  return {
    valid: true,
    normalized: trimmed,
    digits,
    accountType: 'Cuenta Local',
    detectedBank: bank
  };
}

const PORT = process.env.PORT || 3000;
const DATA_DIR = path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'debts.json');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');
const SECRETS_FILE = path.join(DATA_DIR, 'local-secrets.json');
const SENT_EMAILS_FILE = path.join(DATA_DIR, 'sent-emails.json');
const PUSH_SUBS_FILE = path.join(DATA_DIR, 'push-subscriptions.json');
const UPLOADS_DIR = path.join(__dirname, 'uploads');
const REPORTS_DIR = path.join(UPLOADS_DIR, 'reports');
const PUBLIC_DIR = path.join(__dirname, 'public');

// Garantizar que los directorios de datos y archivos existan
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });
if (!fs.existsSync(REPORTS_DIR)) fs.mkdirSync(REPORTS_DIR, { recursive: true });

// Límites y tipos permitidos para comprobantes
const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB
const ALLOWED_UPLOAD_MIMES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/gif',
  'image/webp'
]);
const ALLOWED_UPLOAD_EXTS = new Set(['.pdf', '.png', '.jpg', '.jpeg', '.gif', '.webp']);

// Configuración predeterminada del Titular, Locales, Medios de Pago y Correo (editable por Administrador)
const DEFAULT_CONFIG = {
  managerName: 'Carlos Mendoza',
  ownerName: 'TechSolutions Perú S.A.C.',
  ownerDocument: '20601827361',
  ownerAliases: ['Carlos Mendoza'],
  locations: [
    { id: 'loc-1', name: 'Sede Principal', address: 'Oficina Central', supplies: [] }
  ],
  paymentMethods: [
    {
      id: 'pm-card-1',
      kind: 'card',
      brand: 'Visa',
      cardType: 'Débito',
      label: 'Visa Empresarial BCP',
      identifier: '**** **** **** 4532',
      expiry: '08/29',
      holder: 'Carlos Mendoza',
      balance: 25000.00,
      active: true
    },
    {
      id: 'pm-card-2',
      kind: 'card',
      brand: 'Mastercard',
      cardType: 'Crédito',
      label: 'Mastercard Corporativa BBVA',
      identifier: '**** **** **** 8821',
      expiry: '11/28',
      holder: 'Carlos Mendoza',
      balance: 18000.00,
      active: true
    }
  ],
  emailSettings: {
    provider: 'auto',
    defaultRecipient: 'gerenteagile@hotmail.com',
    fromEmail: 'reportes@paycontrol.local',
    smtpHost: '',
    smtpPort: 465,
    smtpUser: '',
    smtpPass: '',
    resendApiKey: ''
  },
  mpSettings: {
    env: 'sandbox',
    publicKey: '',
    accessToken: '',
    currency: 'PEN',
    publicBaseUrl: '',
    defaultPayerEmail: 'test_user@testuser.com'
  }
};

function maskSecretPreview(val) {
  const s = String(val || '').trim();
  if (!s) return '';
  if (s.length <= 10) return `${s.slice(0, 4)}****`;
  return `${s.slice(0, 10)}...${s.slice(-4)}`;
}

function readLocalSecrets() {
  try {
    if (!fs.existsSync(SECRETS_FILE)) return {};
    const parsed = JSON.parse(fs.readFileSync(SECRETS_FILE, 'utf8'));
    return (parsed && typeof parsed === 'object') ? parsed : {};
  } catch {
    return {};
  }
}

function writeLocalSecrets(secrets) {
  try {
    fs.writeFileSync(SECRETS_FILE, JSON.stringify(secrets, null, 2), 'utf8');
    return true;
  } catch (err) {
    console.error('Error saving local secrets file:', err);
    return false;
  }
}

// ==========================================================================
// WEB PUSH NATIVO (VAPID RFC 8292 + AES128GCM RFC 8291)
// Permite enviar alertas nativas a Windows/Android incluso con la pestaña cerrada
// ==========================================================================
function getOrCreateVapidKeys() {
  const envPub = String(process.env.VAPID_PUBLIC_KEY || '').trim();
  const envPriv = String(process.env.VAPID_PRIVATE_KEY || '').trim();
  const subject = String(process.env.VAPID_SUBJECT || 'mailto:gerenteagile@hotmail.com').trim();
  if (envPub && envPriv) {
    return { publicKey: envPub, privateKey: envPriv, subject };
  }
  const sec = readLocalSecrets();
  if (sec.vapidPublicKey && sec.vapidPrivateKey) {
    return { publicKey: sec.vapidPublicKey, privateKey: sec.vapidPrivateKey, subject };
  }
  const generated = generateVapidKeys();
  sec.vapidPublicKey = generated.publicKey;
  sec.vapidPrivateKey = generated.privateKey;
  writeLocalSecrets(sec);
  return { publicKey: generated.publicKey, privateKey: generated.privateKey, subject };
}

function readPushSubscriptions() {
  try {
    if (!fs.existsSync(PUSH_SUBS_FILE)) return [];
    const parsed = JSON.parse(fs.readFileSync(PUSH_SUBS_FILE, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writePushSubscriptions(subs) {
  try {
    fs.writeFileSync(PUSH_SUBS_FILE, JSON.stringify(subs, null, 2), 'utf8');
    return true;
  } catch (err) {
    console.error('Error saving push subscriptions:', err);
    return false;
  }
}

async function dispatchDueTodayWebPush({ force = false, customTitle = null, customBody = null } = {}) {
  const subs = readPushSubscriptions();
  const debts = readDebts();
  const { limaDate } = getSystemDateStrings();
  const allPending = debts.filter(d =>
    d.status === 'Pendiente' &&
    d.approvalStatus !== 'rejected'
  );
  const overdue = allPending.filter(d => d.dueDate && d.dueDate < limaDate);
  const dueToday = allPending.filter(d => d.dueDate === limaDate);
  const urgent = [...overdue, ...dueToday];

  if (subs.length === 0) {
    return { sent: 0, failed: 0, pruned: 0, totalSubscribers: 0, dueCount: dueToday.length, overdueCount: overdue.length, urgentCount: urgent.length, pendingCount: allPending.length, today: limaDate };
  }

  if (urgent.length === 0 && !force && !customTitle) {
    return { sent: 0, failed: 0, pruned: 0, totalSubscribers: subs.length, dueCount: 0, overdueCount: 0, urgentCount: 0, pendingCount: allPending.length, today: limaDate };
  }

  const targetList = urgent.length > 0 ? urgent : allPending;
  const notifyKey = targetList.length > 0
    ? `${limaDate}:${targetList.map(d => d.id).sort().join(',')}`
    : `${limaDate}:test`;

  const totalUrgent = urgent.reduce((acc, d) => acc + (Number(d.amount) || 0), 0);
  const totalPending = allPending.reduce((acc, d) => acc + (Number(d.amount) || 0), 0);
  let title = customTitle;
  let body = customBody;
  if (!title) {
    if (overdue.length > 0 && dueToday.length > 0) {
      title = `🚨 PayControl: ${overdue.length} atrasada(s) y ${dueToday.length} vence(n) HOY`;
      const names = urgent.slice(0, 3).map(d => `${d.provider} (S/ ${Number(d.amount || 0).toFixed(2)})`).join(', ');
      body = `Urgente por pagar: S/ ${totalUrgent.toFixed(2)} • ${names}${urgent.length > 3 ? '...' : ''}.`;
    } else if (overdue.length > 0) {
      title = overdue.length === 1
        ? `🚨 PayControl: Deuda ATRASADA (${overdue[0].provider})`
        : `🚨 PayControl: ${overdue.length} deudas ATRASADAS (S/ ${totalUrgent.toFixed(2)})`;
      body = overdue.length === 1
        ? `Venció el ${overdue[0].dueDate} • Importe: S/ ${Number(overdue[0].amount || 0).toFixed(2)} • Recibo: ${overdue[0].receiptCode || '-'}. Pendiente de pago.`
        : `${overdue.slice(0, 3).map(d => `${d.provider} (venc. ${d.dueDate})`).join(', ')}${overdue.length > 3 ? '...' : ''}.`;
    } else if (dueToday.length > 0) {
      title = dueToday.length === 1
        ? `⚠️ PayControl: Deuda vence HOY (${dueToday[0].provider})`
        : `⚠️ PayControl: ${dueToday.length} deudas vencen HOY (S/ ${totalUrgent.toFixed(2)})`;
      body = dueToday.length === 1
        ? `Importe: S/ ${Number(dueToday[0].amount || 0).toFixed(2)} • Recibo: ${dueToday[0].receiptCode || '-'} • Vence hoy ${limaDate}.`
        : `${dueToday.slice(0, 3).map(d => d.provider).join(', ')}${dueToday.length > 3 ? '...' : ''} • Vencimiento hoy ${limaDate}.`;
    } else if (allPending.length > 0) {
      title = `📋 PayControl: ${allPending.length} deuda(s) pendiente(s) por pagar`;
      body = `Total pendiente: S/ ${totalPending.toFixed(2)} (${allPending.slice(0, 3).map(d => d.provider).join(', ')}).`;
    } else {
      title = '🔔 PayControl: Alertas de Windows Activas';
      body = `No tienes deudas pendientes ni atrasadas hoy (${limaDate}). Recibirás una notificación nativa de Windows automáticamente cuando venza una deuda.`;
    }
  }

  const payload = {
    title,
    body,
    url: '/',
    today: limaDate,
    count: urgent.length,
    dueCount: dueToday.length,
    overdueCount: overdue.length,
    pendingCount: allPending.length,
    tag: force ? `paycontrol-push-${Date.now()}` : `paycontrol-due-${limaDate}`
  };

  const vapid = getOrCreateVapidKeys();
  let sent = 0;
  let failed = 0;
  let pruned = 0;
  const surviving = [];

  for (const sub of subs) {
    if (!force && sub.lastNotifiedKey === notifyKey) {
      surviving.push(sub);
      continue;
    }
    try {
      const res = await sendWebPushNotification(sub, payload, vapid, { ttl: 86400, urgency: 'high' });
      if (res.ok) {
        sent++;
        surviving.push({ ...sub, lastNotifiedKey: notifyKey, lastSentAt: new Date().toISOString() });
      } else if (res.expired) {
        pruned++;
      } else {
        failed++;
        surviving.push(sub);
      }
    } catch {
      failed++;
      surviving.push(sub);
    }
  }

  if (sent > 0 || pruned > 0) {
    writePushSubscriptions(surviving);
  }

  return {
    sent,
    failed,
    pruned,
    totalSubscribers: surviving.length,
    dueCount: dueToday.length,
    overdueCount: overdue.length,
    urgentCount: urgent.length,
    pendingCount: allPending.length,
    today: limaDate
  };
}

function readConfig() {
  try {
    if (!fs.existsSync(CONFIG_FILE)) {
      fs.writeFileSync(CONFIG_FILE, JSON.stringify(DEFAULT_CONFIG, null, 2), 'utf8');
    }
    const raw = fs.existsSync(CONFIG_FILE)
      ? JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'))
      : JSON.parse(JSON.stringify(DEFAULT_CONFIG));
    const sec = readLocalSecrets();
    const locations = Array.isArray(raw.locations) && raw.locations.length > 0
      ? raw.locations
      : DEFAULT_CONFIG.locations;
    const paymentMethods = Array.isArray(raw.paymentMethods)
      ? raw.paymentMethods
      : DEFAULT_CONFIG.paymentMethods;
    const rawEmail = (raw.emailSettings && typeof raw.emailSettings === 'object') ? raw.emailSettings : {};
    const emailSettings = {
      ...DEFAULT_CONFIG.emailSettings,
      ...rawEmail,
      smtpPass: String(sec.smtpPass || rawEmail.smtpPass || process.env.SMTP_PASS || ''),
      resendApiKey: String(sec.resendApiKey || rawEmail.resendApiKey || process.env.RESEND_API_KEY || '').trim()
    };
    const rawMp = (raw.mpSettings && typeof raw.mpSettings === 'object') ? raw.mpSettings : {};
    const mpPublicKey = String(sec.mpPublicKey || rawMp.publicKey || process.env.MP_PUBLIC_KEY || '').trim();
    const mpAccessToken = String(sec.mpAccessToken || rawMp.accessToken || process.env.MP_ACCESS_TOKEN || '').trim();
    const mpSettings = {
      ...DEFAULT_CONFIG.mpSettings,
      ...rawMp,
      env: detectMpEnv(mpAccessToken, rawMp.env || process.env.MP_ENV || 'sandbox'),
      publicKey: mpPublicKey,
      accessToken: mpAccessToken,
      currency: String(rawMp.currency || process.env.MP_CURRENCY || 'PEN').trim().toUpperCase(),
      publicBaseUrl: String(rawMp.publicBaseUrl || process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, ''),
      defaultPayerEmail: String(rawMp.defaultPayerEmail || 'test_user@testuser.com').trim()
    };
    return {
      managerName: String(raw.managerName || DEFAULT_CONFIG.managerName).trim(),
      ownerName: String(raw.ownerName || DEFAULT_CONFIG.ownerName).trim(),
      ownerDocument: String(raw.ownerDocument || '').trim(),
      ownerAliases: Array.isArray(raw.ownerAliases)
        ? raw.ownerAliases.map(a => String(a || '').trim()).filter(Boolean)
        : [],
      locations: locations.map((loc, idx) => ({
        id: String(loc.id || `loc-${idx + 1}`),
        name: String(loc.name || `Local ${idx + 1}`).trim(),
        address: String(loc.address || '').trim(),
        supplies: Array.isArray(loc.supplies)
          ? loc.supplies.map(s => String(s || '').trim()).filter(Boolean)
          : []
      })),
      paymentMethods: paymentMethods.map((pm, idx) => ({
        id: String(pm.id || `pm-${idx + 1}`),
        kind: pm.kind === 'card' ? 'card' : 'wallet',
        brand: String(pm.brand || (pm.kind === 'card' ? 'Visa' : 'Yape')).trim(),
        cardType: pm.kind === 'card' ? String(pm.cardType || 'Débito').trim() : undefined,
        label: String(pm.label || 'Medio de Pago').trim(),
        identifier: String(pm.identifier || '').trim(),
        expiry: pm.kind === 'card' ? String(pm.expiry || '').trim() : undefined,
        holder: String(pm.holder || raw.ownerName || DEFAULT_CONFIG.ownerName).trim(),
        balance: Number(pm.balance) >= 0 ? Math.round(Number(pm.balance) * 100) / 100 : 0,
        active: pm.active !== false
      })),
      emailSettings,
      mpSettings
    };
  } catch (err) {
    console.error('Error reading config file:', err);
    return JSON.parse(JSON.stringify(DEFAULT_CONFIG));
  }
}

function writeConfig(cfg) {
  try {
    const prevSec = readLocalSecrets();
    const nextSec = {
      ...prevSec,
      smtpPass: cfg.emailSettings?.smtpPass !== undefined ? String(cfg.emailSettings.smtpPass) : (prevSec.smtpPass || ''),
      resendApiKey: cfg.emailSettings?.resendApiKey !== undefined ? String(cfg.emailSettings.resendApiKey) : (prevSec.resendApiKey || ''),
      mpPublicKey: cfg.mpSettings?.publicKey !== undefined ? String(cfg.mpSettings.publicKey) : (prevSec.mpPublicKey || ''),
      mpAccessToken: cfg.mpSettings?.accessToken !== undefined ? String(cfg.mpSettings.accessToken) : (prevSec.mpAccessToken || '')
    };
    writeLocalSecrets(nextSec);

    const publicCfg = {
      managerName: cfg.managerName || DEFAULT_CONFIG.managerName,
      ownerName: cfg.ownerName,
      ownerDocument: cfg.ownerDocument,
      ownerAliases: cfg.ownerAliases || [],
      locations: cfg.locations || [],
      paymentMethods: cfg.paymentMethods || [],
      emailSettings: {
        provider: cfg.emailSettings?.provider || 'auto',
        defaultRecipient: cfg.emailSettings?.defaultRecipient || '',
        fromEmail: cfg.emailSettings?.fromEmail || '',
        smtpHost: cfg.emailSettings?.smtpHost || '',
        smtpPort: Number(cfg.emailSettings?.smtpPort || 465),
        smtpUser: cfg.emailSettings?.smtpUser || '',
        smtpPass: '',
        resendApiKey: ''
      },
      mpSettings: {
        env: cfg.mpSettings?.env === 'production' ? 'production' : 'sandbox',
        currency: cfg.mpSettings?.currency || 'PEN',
        publicBaseUrl: cfg.mpSettings?.publicBaseUrl || '',
        defaultPayerEmail: cfg.mpSettings?.defaultPayerEmail || 'test_user@testuser.com'
      }
    };
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(publicCfg, null, 2), 'utf8');
    return true;
  } catch (err) {
    console.error('Error saving config file:', err);
    return false;
  }
}

function sanitizeConfigForClient(cfg) {
  const e = cfg.emailSettings || {};
  const m = cfg.mpSettings || {};
  return {
    managerName: cfg.managerName || DEFAULT_CONFIG.managerName,
    ownerName: cfg.ownerName,
    ownerDocument: cfg.ownerDocument,
    ownerAliases: cfg.ownerAliases,
    locations: cfg.locations,
    paymentMethods: cfg.paymentMethods,
    emailSettings: {
      provider: e.provider || 'auto',
      defaultRecipient: e.defaultRecipient || '',
      fromEmail: e.fromEmail || '',
      smtpHost: e.smtpHost || '',
      smtpPort: e.smtpPort || 465,
      smtpUser: e.smtpUser || '',
      hasSmtpPass: Boolean(e.smtpPass),
      hasResendApiKey: Boolean(e.resendApiKey)
    },
    mpSettings: {
      env: detectMpEnv(m.accessToken, m.env),
      publicKey: m.publicKey || '',
      currency: m.currency || 'PEN',
      publicBaseUrl: m.publicBaseUrl || '',
      defaultPayerEmail: m.defaultPayerEmail || 'test_user@testuser.com',
      hasPublicKey: Boolean(m.publicKey),
      hasAccessToken: Boolean(m.accessToken),
      configured: Boolean(m.accessToken && m.publicKey),
      tokenPreview: maskSecretPreview(m.accessToken)
    }
  };
}

function getAuthorizedCompanyInfo(cfg = null) {
  const c = cfg || readConfig();
  return {
    name: c.ownerName,
    ruc: c.ownerDocument || '',
    manager: 'Carlos Mendoza',
    aliases: c.ownerAliases || [],
    locations: c.locations || []
  };
}

// MIME types
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.ico': 'image/x-icon'
};

// Criptografía: Cálculo de Hash SHA-256 por contenido binario real
function computeSha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function parseBase64Buffer(dataUrlOrBase64) {
  if (!dataUrlOrBase64 || typeof dataUrlOrBase64 !== 'string') return null;
  const cleaned = dataUrlOrBase64.replace(/^data:[^;]+;base64,/, '');
  if (!cleaned) return null;
  try {
    const buf = Buffer.from(cleaned, 'base64');
    return buf.length > 0 ? buf : null;
  } catch {
    return null;
  }
}

// Validación real de fecha calendario (evita fechas inexistentes como 2026-02-30; amplio rango 2020-2035 para datos de prueba)
function isValidCalendarDate(dateStr) {
  if (!dateStr || typeof dateStr !== 'string') return false;
  const match = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return false;
  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  const day = parseInt(match[3], 10);
  if (year < 2020 || year > 2035) return false;
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

// Validación estricta de códigos de recibo / operación
function validateCodeField(rawCode, minLen, maxLen, fieldLabel) {
  const trimmed = String(rawCode || '').trim();
  if (!trimmed) {
    return { valid: false, message: `${fieldLabel} es obligatorio para guardar el registro.` };
  }
  if (trimmed.length < minLen || trimmed.length > maxLen) {
    return { valid: false, message: `${fieldLabel} debe tener entre ${minLen} y ${maxLen} caracteres.` };
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9\-\/._\s]*$/.test(trimmed) || !/[A-Za-z0-9]/.test(trimmed)) {
    return {
      valid: false,
      message: `${fieldLabel} contiene caracteres no válidos. Use letras, números y separadores (-, /, ., _).`
    };
  }
  return { valid: true, value: trimmed };
}

// Validación de archivo binario real (tipo MIME, extensión, tamaño y firma mágica)
function detectFileSignature(buffer) {
  if (!buffer || buffer.length < 4) return null;
  // PDF: %PDF-
  if (buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-') return 'application/pdf';
  // PNG: 89 50 4E 47
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'image/png';
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  // GIF: GIF8
  if (buffer.subarray(0, 4).toString('ascii') === 'GIF8') return 'image/gif';
  // WEBP: RIFF....WEBP
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

const EXT_TO_CANONICAL_MIME = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp'
};

function validateUploadedFileObject(fileObj, fieldLabel = 'El comprobante') {
  if (!fileObj || typeof fileObj !== 'object') {
    return { valid: false, message: `${fieldLabel} es obligatorio.` };
  }

  let buffer = null;
  if (typeof fileObj.dataUrl === 'string' && fileObj.dataUrl.length > 0) {
    buffer = parseBase64Buffer(fileObj.dataUrl);
  } else if (typeof fileObj.url === 'string' && fileObj.url.startsWith('data:')) {
    buffer = parseBase64Buffer(fileObj.url);
  } else if (typeof fileObj.url === 'string' && fileObj.url.startsWith('/uploads/')) {
    const resolved = path.resolve(UPLOADS_DIR, fileObj.url.replace(/^\/uploads\//, ''));
    if (resolved.startsWith(UPLOADS_DIR) && fs.existsSync(resolved)) {
      buffer = fs.readFileSync(resolved);
    }
  }

  if (!buffer || buffer.length === 0) {
    return { valid: false, message: `${fieldLabel} está vacío o tiene un formato inválido.` };
  }

  if (buffer.length > MAX_FILE_SIZE_BYTES) {
    return { valid: false, message: `${fieldLabel} excede el tamaño máximo permitido de 10 MB.` };
  }

  const ext = fileObj.name ? path.extname(String(fileObj.name)).toLowerCase() : '';
  const declaredMime = String(fileObj.type || '').toLowerCase().replace('image/jpg', 'image/jpeg');

  if (ext && !ALLOWED_UPLOAD_EXTS.has(ext)) {
    return {
      valid: false,
      message: `${fieldLabel} tiene una extensión no permitida (${ext}). Solo se aceptan PDF o imágenes (PNG, JPG, WEBP, GIF).`
    };
  }
  if (declaredMime && !ALLOWED_UPLOAD_MIMES.has(declaredMime)) {
    return {
      valid: false,
      message: `${fieldLabel} tiene un tipo MIME no permitido (${declaredMime}). Solo se aceptan PDF o imágenes.`
    };
  }

  const detectedMime = detectFileSignature(buffer);
  if (!detectedMime) {
    return {
      valid: false,
      message: `${fieldLabel} no es un archivo PDF o imagen válida (firma binaria inválida o archivo corrupto).`
    };
  }

  // Verificar coherencia estricta entre extensión y firma binaria real (impide renombrar .png a .jpg, etc.)
  const expectedMimeFromExt = ext ? EXT_TO_CANONICAL_MIME[ext] : null;
  if (expectedMimeFromExt && expectedMimeFromExt !== detectedMime) {
    return {
      valid: false,
      message: `${fieldLabel} tiene extensión '${ext}' pero su contenido binario real corresponde a '${detectedMime}'. No se permite cambiar la extensión para ocultar el formato original.`
    };
  }

  if (declaredMime && declaredMime !== detectedMime) {
    return {
      valid: false,
      message: `${fieldLabel} declara tipo '${declaredMime}' pero su contenido real es '${detectedMime}'.`
    };
  }

  const fileHash = computeSha256(buffer);
  return {
    valid: true,
    buffer,
    fileHash,
    isPdf: detectedMime === 'application/pdf',
    isImage: detectedMime.startsWith('image/'),
    detectedMime
  };
}

// ==========================================================================
// HUELLA VISUAL PERCEPTUAL (32x32 escala de grises) - DETECTA IMAGEN DUPLICADA
// AUNQUE SE CONVIERTA ENTRE FORMATOS (PNG <-> JPG <-> WEBP <-> GIF) O SE REDIMENSIONE
// ==========================================================================
const VISUAL_SIG_BYTES = 1024; // 32 x 32 píxeles en escala de grises

function parseVisualSignature(sigBase64) {
  if (!sigBase64 || typeof sigBase64 !== 'string') return null;
  try {
    const buf = Buffer.from(sigBase64, 'base64');
    return buf.length === VISUAL_SIG_BYTES ? buf : null;
  } catch {
    return null;
  }
}

function compareVisualSignatures(bufA, aspectA, bufB, aspectB) {
  if (!bufA || !bufB || bufA.length !== VISUAL_SIG_BYTES || bufB.length !== VISUAL_SIG_BYTES) {
    return { isMatch: false, similarity: 0 };
  }

  // Si ambas tienen relación de aspecto válida, deben ser muy cercanas (±3%)
  if (
    typeof aspectA === 'number' && isFinite(aspectA) && aspectA > 0 &&
    typeof aspectB === 'number' && isFinite(aspectB) && aspectB > 0
  ) {
    const ratioDiff = Math.abs(aspectA - aspectB) / Math.max(aspectA, aspectB);
    if (ratioDiff > 0.035) {
      return { isMatch: false, similarity: 0 };
    }
  }

  let sumAbs = 0;
  let sumA = 0;
  let sumB = 0;
  const diffs = new Uint8Array(VISUAL_SIG_BYTES);

  for (let i = 0; i < VISUAL_SIG_BYTES; i++) {
    const a = bufA[i];
    const b = bufB[i];
    sumA += a;
    sumB += b;
    const d = Math.abs(a - b);
    diffs[i] = d;
    sumAbs += d;
  }

  const mad = sumAbs / VISUAL_SIG_BYTES;
  const meanA = sumA / VISUAL_SIG_BYTES;
  const meanB = sumB / VISUAL_SIG_BYTES;

  let num = 0;
  let denA = 0;
  let denB = 0;
  for (let i = 0; i < VISUAL_SIG_BYTES; i++) {
    const da = bufA[i] - meanA;
    const db = bufB[i] - meanB;
    num += da * db;
    denA += da * da;
    denB += db * db;
  }

  const den = Math.sqrt(denA * denB);
  const corr = den > 1e-6 ? num / den : (mad <= 2.5 ? 1.0 : 0.0);

  const sortedDiffs = Array.from(diffs).sort((x, y) => x - y);
  const p98 = sortedDiffs[Math.floor(VISUAL_SIG_BYTES * 0.98)];

  // Umbrales calibrados: atrapa PNG->JPG/WEBP/GIF/redimensionado sin falsos positivos en recibos distintos
  const isMatch = mad <= 4.5 && p98 <= 22 && corr >= 0.99;
  const similarity = Math.round(Math.max(0, Math.min(100, (1 - mad / 255) * 100 * Math.max(0, corr))) * 10) / 10;

  return { isMatch, similarity, mad: Math.round(mad * 100) / 100, corr: Math.round(corr * 10000) / 10000, p98 };
}

function computePdfTextHash(extractedText) {
  const norm = String(extractedText || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (norm.length < 30) return null;
  return computeSha256(Buffer.from(norm, 'utf8'));
}

// Generación de ID único sin colisiones (aunque se eliminen registros)
function generateDebtId(debts, dueDate) {
  const ym = dueDate.replace(/-/g, '').substring(0, 6);
  const prefix = `PAY-${ym}-`;
  let maxSeq = 0;
  const existingIds = new Set();
  for (const d of debts) {
    if (d.id) existingIds.add(d.id);
    if (d.id && d.id.startsWith(prefix)) {
      const seq = parseInt(d.id.slice(prefix.length), 10);
      if (!isNaN(seq) && seq > maxSeq) maxSeq = seq;
    }
  }
  let candidate = `${prefix}${String(maxSeq + 1).padStart(3, '0')}`;
  let counter = maxSeq + 2;
  while (existingIds.has(candidate)) {
    candidate = `${prefix}${String(counter++).padStart(3, '0')}`;
  }
  return candidate;
}

// Extractor de texto en archivos PDF (soporta paréntesis escapados y streams FlateDecode)
function extractPdfText(buffer, preserveLines = false) {
  if (!buffer || buffer.length === 0) return '';
  const textTokens = [];

  function unescapePdfStr(s) {
    return String(s || '')
      .replace(/\\\(/g, '(')
      .replace(/\\\)/g, ')')
      .replace(/\\\\/g, '\\')
      .replace(/\\n/g, ' ')
      .replace(/\\r/g, ' ')
      .replace(/\\t/g, ' ');
  }

  function parseTextOperators(str) {
    const tjRegex = /\(((?:\\.|[^\\)])*)\)\s*Tj/g;
    let m;
    while ((m = tjRegex.exec(str)) !== null) {
      const cleaned = unescapePdfStr(m[1]).trim();
      if (cleaned) textTokens.push(cleaned);
    }
    const bigTjRegex = /\[(.*?)\]\s*TJ/g;
    while ((m = bigTjRegex.exec(str)) !== null) {
      const inner = m[1];
      const subRegex = /\(((?:\\.|[^\\)])*)\)/g;
      let sm;
      const parts = [];
      while ((sm = subRegex.exec(inner)) !== null) {
        parts.push(unescapePdfStr(sm[1]));
      }
      const joined = parts.join('').trim();
      if (joined) textTokens.push(joined);
    }
  }

  const rawStr = buffer.toString('latin1');
  parseTextOperators(rawStr);

  const streamRegex = /<<([\s\S]*?)>>\s*stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let sMatch;
  while ((sMatch = streamRegex.exec(rawStr)) !== null) {
    const dict = sMatch[1];
    const streamContent = sMatch[2];
    if (dict.includes('/FlateDecode')) {
      try {
        const decompressed = zlib.inflateSync(Buffer.from(streamContent, 'latin1'));
        parseTextOperators(decompressed.toString('latin1'));
      } catch (e) {
        try {
          const decompressed = zlib.inflateRawSync(Buffer.from(streamContent, 'latin1'));
          parseTextOperators(decompressed.toString('latin1'));
        } catch (e2) {}
      }
    }
  }

  if (preserveLines) {
    return textTokens.join('\n').trim();
  }
  return textTokens.join(' ').replace(/\s+/g, ' ').trim();
}

// ==========================================================================
// EXTRACTOR INTELIGENTE DE DATOS DE BOLETAS / FACTURAS / RECIBOS (PERÚ)
// Lee código de comprobante, monto total, fecha, proveedor emisor y cuenta/CCI
// ==========================================================================
function parseDateTokenToIso(rawDate) {
  const s = String(rawDate || '').trim();
  if (!s) return null;
  let y, m, d;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    [y, m, d] = s.split('-').map(Number);
  } else if (/^\d{2}[\/\-]\d{2}[\/\-]\d{4}$/.test(s)) {
    const parts = s.split(/[\/\-]/).map(Number);
    d = parts[0];
    m = parts[1];
    y = parts[2];
  } else {
    return null;
  }
  const iso = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return isValidCalendarDate(iso) ? iso : null;
}

function parseAmountToken(rawAmt) {
  let s = String(rawAmt || '').trim().replace(/\s+/g, '');
  if (!s) return null;
  // Si usa coma como separador decimal (ej. 245,50 sin puntos)
  if (/^\d+,\d{2}$/.test(s)) {
    s = s.replace(',', '.');
  } else {
    s = s.replace(/,/g, '');
  }
  const num = parseFloat(s);
  if (!isFinite(num) || num < 0.10 || num > 1000000) return null;
  return Math.round(num * 100) / 100;
}

function extractInvoiceFieldsFromText(multilineText, configOverride = null) {
  const cfg = configOverride || readConfig();
  const raw = String(multilineText || '').trim();
  if (!raw || raw.length < 10) {
    return {
      receiptCode: null,
      amount: null,
      dueDate: null,
      provider: null,
      providerBank: null,
      providerAccount: null,
      category: null,
      issuerRuc: null,
      fieldsFound: 0
    };
  }

  const lines = raw.split(/\r?\n/).map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const flat = lines.join(' ');
  const ownerNorm = normalizeTextForMatch(cfg.ownerName || '');
  const ownerDoc = String(cfg.ownerDocument || '').replace(/\D/g, '');
  const aliasNorms = (cfg.ownerAliases || []).map(a => normalizeTextForMatch(a)).filter(Boolean);

  const isOwnEntity = (text) => {
    const n = normalizeTextForMatch(text);
    if (!n || n.length < 3) return false;
    if (ownerNorm && matchesPersonOrCompanyName(n, cfg.ownerName)) return true;
    for (const a of (cfg.ownerAliases || [])) {
      if (matchesPersonOrCompanyName(n, a)) return true;
    }
    return false;
  };

  // 1. CÓDIGO DE RECIBO / FACTURA / BOLETA
  let receiptCode = null;
  // Prioridad A: Serie SUNAT estándar (F001-00482, B001-12345, E001-456, EB01-123, FE01-00123)
  const sunatMatch = flat.match(/\b([FBE][A-Z0-9]{1,3}-\d{3,10})\b/i);
  if (sunatMatch) {
    receiptCode = sunatMatch[1].toUpperCase();
  }
  // Prioridad B: Código etiquetado explícitamente (REC-2026-7781, FAC-001-234, BOL-001, N° ...)
  if (!receiptCode) {
    const labeledMatch = flat.match(/(?:N[°ºo\.]?|SERIE\s*Y\s*N[°º]?|CODIGO\s+DE\s+RECIBO|RECIBO\s+N[°º]?|FACTURA\s+(?:ELECTRONICA\s+)?N[°º]?|BOLETA\s+(?:DE\s+VENTA\s+)?N[°º]?)\s*[:#\-]?\s*([A-Z0-9]{2,6}(?:[\-\/][A-Z0-9]{2,12}){1,3})\b/i);
    if (labeledMatch && !/^\d{4}-\d{2}(?:-\d{2})?$/.test(labeledMatch[1]) && !/^\d{2}[\/\-]\d{2}(?:[\/\-]\d{4})?$/.test(labeledMatch[1])) {
      receiptCode = labeledMatch[1].toUpperCase();
    }
  }
  // Prioridad C: Prefijos conocidos (REC-2026-001, FAC-001, BOL-001, S001-...)
  if (!receiptCode) {
    const knownPrefixMatch = flat.match(/\b((?:REC|FAC|BOL|INV|DOC|SER|NRO)[A-Z0-9]*-[A-Z0-9\-]{2,16})\b/i);
    if (knownPrefixMatch) {
      receiptCode = knownPrefixMatch[1].toUpperCase();
    }
  }

  // 2. MONTO TOTAL A PAGAR
  let amount = null;
  const totalRegexes = [
    /(?:TOTAL\s+A\s+PAGAR|IMPORTE\s+TOTAL|MONTO\s+TOTAL|TOTAL\s+GENERAL|TOTAL\s+VENTA|TOTAL\s+NETO|TOTAL\s+FACTURA|TOTAL\s+BOLETA|TOTAL\s+RECIBO|TOTAL\s+DEL\s+MES)\s*[:\-]?\s*(?:S\/\.?|PEN|USD|\$)?\s*([\d]{1,3}(?:,\d{3})*(?:\.\d{2})|\d+[\.,]\d{2})/i,
    /\bTOTAL\s*[:\-]?\s*(?:S\/\.?|PEN)\s*([\d]{1,3}(?:,\d{3})*(?:\.\d{2})|\d+[\.,]\d{2})/i
  ];
  for (const rx of totalRegexes) {
    const m = flat.match(rx);
    if (m) {
      const parsed = parseAmountToken(m[1]);
      if (parsed !== null) {
        amount = parsed;
        break;
      }
    }
  }
  // Búsqueda multi-línea (ej. línea "TOTAL A PAGAR:" seguida en la siguiente línea por "S/ 245.00")
  if (amount === null) {
    for (let i = 0; i < lines.length; i++) {
      if (/(?:TOTAL\s+A\s+PAGAR|IMPORTE\s+TOTAL|MONTO\s+TOTAL|^TOTAL\s*:?$)/i.test(lines[i])) {
        const nearby = [lines[i], lines[i + 1] || '', lines[i + 2] || ''].join(' ');
        const m = nearby.match(/(?:S\/\.?|PEN|USD|\$)\s*([\d]{1,3}(?:,\d{3})*(?:\.\d{2})|\d+[\.,]\d{2})/i)
          || nearby.match(/([\d]{1,3}(?:,\d{3})*\.\d{2})/);
        if (m) {
          const parsed = parseAmountToken(m[1]);
          if (parsed !== null) {
            amount = parsed;
            break;
          }
        }
      }
    }
  }

  // 3. FECHA DE VENCIMIENTO (o emisión si no hay vencimiento)
  let dueDate = null;
  const dueMatch = flat.match(/(?:FECHA\s+DE\s+VENCIMIENTO|F\.?\s*VENC(?:IMIENTO)?|VENCIMIENTO|VENCE|ULTIMO\s+DIA\s+DE\s+PAGO)\s*[:\-]?\s*(\d{4}-\d{2}-\d{2}|\d{2}[\/\-]\d{2}[\/\-]\d{4})/i);
  if (dueMatch) {
    dueDate = parseDateTokenToIso(dueMatch[1]);
  }
  if (!dueDate) {
    const emiMatch = flat.match(/(?:FECHA\s+DE\s+EMISI[ÓO]N|F\.?\s*EMISI[ÓO]N|FECHA\s+EMISION|EMISI[ÓO]N)\s*[:\-]?\s*(\d{4}-\d{2}-\d{2}|\d{2}[\/\-]\d{2}[\/\-]\d{4})/i);
    if (emiMatch) {
      dueDate = parseDateTokenToIso(emiMatch[1]);
    }
  }

  // 4. RUC DEL EMISOR (distinto al RUC del cliente/titular)
  let issuerRuc = null;
  const allRucs = flat.match(/\b(10|20)\d{9}\b/g) || [];
  for (const ruc of allRucs) {
    if (ruc !== ownerDoc) {
      issuerRuc = ruc;
      break;
    }
  }

  // 5. PROVEEDOR EMISOR (nunca confundir con el titular/cliente)
  let provider = null;
  const genericHeadingRx = /^(?:FACTURA|BOLETA|RECIBO|COMPROBANTE|DOCUMENTO|DATOS\s+DEL|DETALLE|CANT|DESCRIPCION|SUBTOTAL|TOTAL|IGV|RUC|FECHA|VENCIMIENTO|DIRECCION|PAGINA|SUNAT|REPRESENTACION|IMPORTE|CUENTA|BANCO|CCI)/i;

  // Prioridad A: etiqueta explícita de emisor/proveedor/titular cuenta
  const labeledProvMatch = raw.match(/(?:TITULAR\s+CUENTA|PROVEEDOR|EMISOR)\s*[:\-]\s*([^\n|]{3,75})/i);
  if (labeledProvMatch) {
    const cand = labeledProvMatch[1].replace(/\s+/g, ' ').trim();
    if (cand.length >= 3 && !isOwnEntity(cand) && !genericHeadingRx.test(cand)) {
      provider = cand;
    }
  }

  // Prioridad B: líneas superiores con razón social societaria peruana (S.A.C., S.A., S.R.L., E.I.R.L.)
  if (!provider) {
    for (const line of lines.slice(0, 8)) {
      if (line.length < 3 || line.length > 85) continue;
      if (genericHeadingRx.test(line) || isOwnEntity(line)) continue;
      if (/\b(S\.?A\.?C\.?|S\.?A\.?A\.?|S\.?A\.?|S\.?R\.?L\.?|E\.?I\.?R\.?L\.?)\b/i.test(line)) {
        const cleaned = line.replace(/\s*[-–|]\s*RUC.*$/i, '').trim();
        if (cleaned.length >= 3 && !isOwnEntity(cleaned)) {
          provider = cleaned;
          break;
        }
      }
    }
  }

  // Prioridad C: empresas conocidas de servicios en Perú
  if (!provider) {
    const knownUtilities = [
      { rx: /\bENEL\b/i, name: 'Enel Distribución Perú' },
      { rx: /\bPLUZ\s+ENERGIA\b/i, name: 'Pluz Energía Perú' },
      { rx: /\bLUZ\s+DEL\s+SUR\b/i, name: 'Luz del Sur S.A.A.' },
      { rx: /\bSEDAPAL\b/i, name: 'SEDAPAL' },
      { rx: /\bCALIDDA\b/i, name: 'Cálidda Gas Natural' },
      { rx: /\bMOVISTAR\b|\bTELEFONICA\b/i, name: 'Movistar Perú' },
      { rx: /\bCLARO\b|\bAMERICA\s+MOVIL\b/i, name: 'Claro Perú' },
      { rx: /\bENTEL\b/i, name: 'Entel Perú' },
      { rx: /\bBITEL\b/i, name: 'Bitel Perú' },
      { rx: /\bWIN\s+INTERNET\b/i, name: 'WIN Internet' }
    ];
    for (const u of knownUtilities) {
      if (u.rx.test(flat)) {
        provider = u.name;
        break;
      }
    }
  }

  // Prioridad D: primera línea limpia del encabezado (si no es el cliente ni una etiqueta genérica)
  if (!provider && lines.length > 0) {
    for (const line of lines.slice(0, 3)) {
      const cleaned = line.replace(/\s*[-–|]\s*RUC.*$/i, '').trim();
      if (
        cleaned.length >= 4 &&
        cleaned.length <= 75 &&
        !genericHeadingRx.test(cleaned) &&
        !isOwnEntity(cleaned) &&
        !/^(?:AV\.|JR\.|CALLE|URB\.|S\/|PEN\b|\d)/i.test(cleaned) &&
        /[A-Za-zÁÉÍÓÚÑáéíóúñ]{3,}/.test(cleaned)
      ) {
        provider = cleaned;
        break;
      }
    }
  }

  // Sanitizar nombre de proveedor al regex permitido por el sistema
  if (provider) {
    provider = provider.replace(/[^a-zA-Z0-9áéíóúÁÉÍÓÚñÑüÜ\s\.,&'\-\(\)]/g, ' ').replace(/\s+/g, ' ').trim().substring(0, 100);
    if (provider.length < 3 || isOwnEntity(provider)) provider = null;
  }

  // 6. CUENTA BANCARIA / CCI DEL PROVEEDOR
  let providerAccount = null;
  let providerBank = null;
  const cciMatch = flat.match(/(?:CCI\s*[:\-]?\s*)?(\d{3}[\-\s]?\d{3}[\-\s]?\d{12}[\-\s]?\d{2})\b/i);
  if (cciMatch) {
    const candidateCci = cciMatch[1].trim();
    const accCheck = validatePeruvianBankAccount(candidateCci, '');
    if (accCheck.valid && accCheck.accountType === 'CCI') {
      providerAccount = candidateCci;
      providerBank = accCheck.detectedBank || null;
    }
  }

  // 7. CATEGORÍA SUGERIDA
  let category = null;
  const catMatch = flat.match(/Categor[ií]a\s*[:\-]\s*(Proveedores|Servicios\s+B[aá]sicos|Alquiler|Impuestos|Planilla|Otros)/i);
  if (catMatch) {
    category = catMatch[1];
  } else if (/\b(ENEL|PLUZ|LUZ\s+DEL\s+SUR|SEDAPAL|CALIDDA|MOVISTAR|CLARO|ENTEL|AGUA|ENERGIA\s+ELECTRICA|INTERNET)\b/i.test(flat)) {
    category = 'Servicios Básicos';
  } else if (providerAccount || /\bFACTURA\s+ELECTRONICA\b/i.test(flat)) {
    category = 'Proveedores';
  }

  const fieldsFound = [receiptCode, amount, dueDate, provider, providerAccount].filter(v => v !== null && v !== undefined).length;
  return {
    receiptCode,
    amount,
    dueDate,
    provider,
    providerBank,
    providerAccount,
    category,
    issuerRuc,
    fieldsFound
  };
}

function normalizeTextForMatch(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const STOP_NAME_WORDS = new Set([
  'sac', 'saa', 'sa', 'srl', 'eirl', 'peru', 'del', 'los', 'las', 'de', 'la', 'el', 'y', 'en', 'sr', 'sra', 'ing', 'dr', 'lic'
]);

function matchesPersonOrCompanyName(normDocText, candidateName) {
  const normCandidate = normalizeTextForMatch(candidateName);
  if (!normCandidate || normCandidate.length < 3) return false;
  if (normDocText.includes(normCandidate)) return true;

  const words = normCandidate.split(' ').filter(w => w.length >= 3 && !STOP_NAME_WORDS.has(w));
  if (words.length === 0) return false;
  if (words.length === 1) {
    return words[0].length >= 4 && normDocText.includes(words[0]);
  }
  const matched = words.filter(w => normDocText.includes(w));
  if (words.length === 2) {
    // Para nombres de 2 palabras (ej. "Juan Perez"), exige ambas para evitar falsos positivos como "Juan Lopez"
    return matched.length === 2;
  }
  // Para 3+ palabras (ej. "Juan Carlos Perez Gomez"), exige al menos 2/3 o min 2 incluyendo algún apellido
  return matched.length >= Math.max(2, Math.ceil(words.length * 0.6));
}

// Validación de Titularidad y Pertenencia del Comprobante (soporta titular configurable, DNI/RUC, alias y suministros)
function inspectDocumentBelonging(text, expectedProvider, expectedAmount, configOverride = null) {
  const cfg = configOverride || readConfig();
  const rawText = String(text || '');
  const normText = normalizeTextForMatch(rawText);
  const compactDigits = rawText.replace(/[\s\-]/g, '');

  const ownerDoc = String(cfg.ownerDocument || '').replace(/\D/g, '');
  const hasOwnerDoc = ownerDoc.length >= 8 && compactDigits.includes(ownerDoc);
  const hasOwnerName = matchesPersonOrCompanyName(normText, cfg.ownerName);

  let matchedAlias = null;
  for (const alias of (cfg.ownerAliases || [])) {
    if (matchesPersonOrCompanyName(normText, alias)) {
      matchedAlias = alias;
      break;
    }
  }

  let matchedSupply = null;
  let matchedLocationName = null;
  for (const loc of (cfg.locations || [])) {
    for (const sup of (loc.supplies || [])) {
      const cleanSup = String(sup || '').replace(/\s+/g, '').toLowerCase();
      if (cleanSup.length >= 4 && rawText.replace(/\s+/g, '').toLowerCase().includes(cleanSup)) {
        matchedSupply = sup;
        matchedLocationName = loc.name;
        break;
      }
    }
    if (matchedSupply) break;
  }

  // Extracción de RUCs y posibles titulares ajenos en el documento
  const rucMatches = rawText.match(/\b(10|20)\d{9}\b/g) || [];
  const alienRucs = [...new Set(rucMatches.filter(r => r !== ownerDoc))];

  const dniMatches = [];
  const dniRegex = /\b(?:dni|doc\.?|documento)[:\s#-]*(\d{8})\b/gi;
  let dm;
  while ((dm = dniRegex.exec(rawText)) !== null) {
    if (dm[1] !== ownerDoc) dniMatches.push(dm[1]);
  }
  const alienDnis = [...new Set(dniMatches)];

  let detectedHolder = null;
  const holderRegex = /(?:cliente|titular|se[nñ]or(?:\(es\))?|destinatario|abonado|raz[oó]n\s+social|usuario|nombre)\s*[:\-]\s*([^\n\r]{3,70})/i;
  const hm = rawText.match(holderRegex);
  if (hm && hm[1]) {
    detectedHolder = hm[1].trim().replace(/\s+/g, ' ');
  }

  let providerMatch = false;
  if (expectedProvider) {
    const words = normalizeTextForMatch(expectedProvider).split(' ').filter(w => w.length > 3 && !STOP_NAME_WORDS.has(w));
    if (words.length > 0) {
      providerMatch = words.some(w => normText.includes(w));
    }
  }

  const hasReadableText = normText.length >= 15;
  const belongsToCompany = hasReadableText || hasOwnerDoc || hasOwnerName || !!matchedAlias || !!matchedSupply;

  // Sin restricción de titular/nombre del gerente (flujo rápido):
  // - 'verified': cualquier factura, boleta o recibo legible se acepta sin exigir que coincida con el nombre del gerente o RUC
  // - 'unverified': imagen borrosa/sin texto legible (< 15 chars) -> Opción B: pasa a revisión del Gerente
  const ownershipStatus = belongsToCompany ? 'verified' : 'unverified';
  const isAlienDocument = false;
  const needsManagerReview = ownershipStatus === 'unverified';

  const alienIdentifiers = [
    ...(detectedHolder ? [detectedHolder] : []),
    ...alienRucs.map(r => `RUC ${r}`),
    ...alienDnis.map(d => `DNI ${d}`)
  ];

  return {
    ownershipStatus,
    belongsToCompany,
    isAlienDocument,
    needsManagerReview,
    hasCompanyRuc: hasOwnerDoc,
    hasCompanyName: hasOwnerName || !!matchedAlias,
    matchedAlias,
    matchedSupply,
    matchedLocationName,
    alienRucs,
    alienDnis,
    detectedHolder,
    alienIdentifiers,
    providerMatch,
    extractedSnippet: rawText.substring(0, 300)
  };
}

// Similitud difusa de texto (3-gramas / Jaccard) para detectar PDFs similares y capturas recortadas con OCR
function buildTextShingles(text) {
  const words = normalizeTextForMatch(text).split(' ').filter(w => w.length >= 2);
  const shingles = new Set();
  if (words.length < 3) return shingles;
  for (let i = 0; i <= words.length - 3; i++) {
    shingles.add(`${words[i]} ${words[i + 1]} ${words[i + 2]}`);
  }
  return shingles;
}

function computeTextSimilarity(textA, textB) {
  const sA = buildTextShingles(textA);
  const sB = buildTextShingles(textB);
  if (sA.size < 6 || sB.size < 6) return 0;
  let inter = 0;
  for (const item of sA) {
    if (sB.has(item)) inter++;
  }
  const union = sA.size + sB.size - inter;
  return union > 0 ? inter / union : 0;
}

function normalizeQrHash(qrData) {
  const clean = String(qrData || '').trim().replace(/\s+/g, ' ');
  if (clean.length < 8) return null;
  return computeSha256(Buffer.from(clean, 'utf8'));
}

// Búsqueda de archivo duplicado por hash SHA-256 en toda la base de datos
function findDuplicateHash(debts, fileHash, options = null) {
  if (!fileHash) return null;
  let excludeDebtId = null;
  let includeOwnReceipts = false;
  if (typeof options === 'string') {
    excludeDebtId = options;
  } else if (options && typeof options === 'object') {
    excludeDebtId = options.excludeDebtId || null;
    includeOwnReceipts = !!options.includeOwnReceipts;
  }

  const targetHash = fileHash.toLowerCase();
  for (const d of debts) {
    if (d.status === 'Rechazado') continue;
    const isSameDebt = !!(excludeDebtId && d.id === excludeDebtId);
    if ((!isSameDebt || includeOwnReceipts) && Array.isArray(d.receipts)) {
      for (const r of d.receipts) {
        if (r.fileHash && r.fileHash.toLowerCase() === targetHash) {
          return {
            debtId: d.id,
            provider: d.provider,
            type: isSameDebt ? 'Factura/Boleta inicial de esta misma deuda' : 'Factura/Boleta inicial',
            fileName: r.name,
            date: r.uploadDate || d.createdAt,
            hash: r.fileHash,
            matchKind: 'sha256'
          };
        }
      }
    }
    if (!isSameDebt && d.payment?.proofFile?.fileHash) {
      if (d.payment.proofFile.fileHash.toLowerCase() === targetHash) {
        return {
          debtId: d.id,
          provider: d.provider,
          type: 'Comprobante de pago',
          fileName: d.payment.proofFile.name,
          date: d.payment.paidDate,
          hash: d.payment.proofFile.fileHash,
          matchKind: 'sha256'
        };
      }
    }
  }
  return null;
}

// Búsqueda de código QR duplicado (boletas/facturas electrónicas SUNAT o vouchers bancarios con QR)
function findDuplicateQr(debts, qrHash, options = null) {
  if (!qrHash) return null;
  let excludeDebtId = null;
  let includeOwnReceipts = false;
  if (typeof options === 'string') {
    excludeDebtId = options;
  } else if (options && typeof options === 'object') {
    excludeDebtId = options.excludeDebtId || null;
    includeOwnReceipts = !!options.includeOwnReceipts;
  }

  for (const d of debts) {
    if (d.status === 'Rechazado') continue;
    const isSameDebt = !!(excludeDebtId && d.id === excludeDebtId);
    if ((!isSameDebt || includeOwnReceipts) && Array.isArray(d.receipts)) {
      for (const r of d.receipts) {
        if (r.qrHash && r.qrHash === qrHash) {
          return {
            debtId: d.id,
            provider: d.provider,
            type: isSameDebt ? 'Factura/Boleta inicial de esta misma deuda' : 'Factura/Boleta inicial',
            fileName: r.name,
            date: r.uploadDate || d.createdAt,
            hash: r.fileHash,
            matchKind: 'qr'
          };
        }
      }
    }
    if (!isSameDebt && d.payment?.proofFile?.qrHash && d.payment.proofFile.qrHash === qrHash) {
      return {
        debtId: d.id,
        provider: d.provider,
        type: 'Comprobante de pago',
        fileName: d.payment.proofFile.name,
        date: d.payment.paidDate,
        hash: d.payment.proofFile.fileHash,
        matchKind: 'qr'
      };
    }
  }
  return null;
}

// Compara dos pares de huellas visuales (completa + auto-recortada de bordes)
function matchAnyVisualPair(targetFull, targetAspect, targetTrim, targetTrimAspect, existingDoc) {
  const candidatesA = [];
  if (targetFull) candidatesA.push({ buf: targetFull, aspect: targetAspect });
  if (targetTrim) candidatesA.push({ buf: targetTrim, aspect: targetTrimAspect });

  const candidatesB = [];
  const exFull = parseVisualSignature(existingDoc.visualSignature);
  const exTrim = parseVisualSignature(existingDoc.trimmedVisualSignature);
  if (exFull) candidatesB.push({ buf: exFull, aspect: existingDoc.aspectRatio });
  if (exTrim) candidatesB.push({ buf: exTrim, aspect: existingDoc.trimmedAspectRatio });

  let best = { isMatch: false, similarity: 0 };
  for (const a of candidatesA) {
    for (const b of candidatesB) {
      const cmp = compareVisualSignatures(a.buf, a.aspect, b.buf, b.aspect);
      if (cmp.isMatch && cmp.similarity > best.similarity) {
        best = cmp;
      }
    }
  }
  return best;
}

// Evita falsos positivos visuales cuando dos recibos distintos comparten la misma plantilla (ej. Sedapal vs Movistar, o Enel Mes 1 vs Enel Mes 2)
function isSameTemplateDifferentReceipt(contentCtx, existingDebt, existingDoc) {
  if (!contentCtx || typeof contentCtx !== 'object') return false;
  const inFields = contentCtx.extractedFields || {};
  const inText = String(contentCtx.extractedText || '').trim();
  const exText = String(existingDoc?.extractedText || '').trim();

  // 1. Códigos de recibo explícitos distintos -> son comprobantes diferentes aunque compartan plantilla
  const inCode = String(inFields.receiptCode || '').trim().toUpperCase();
  const exCode = String(existingDoc?.extractedReceiptCode || existingDoc?.receiptCode || existingDebt?.receiptCode || '').trim().toUpperCase();
  if (inCode && exCode && inCode !== exCode) {
    return true;
  }

  // 2. Monto explícito diferente leído de la boleta (ej. S/ 129.90 vs S/ 94.80)
  if (typeof inFields.amount === 'number' && isFinite(inFields.amount) && typeof existingDebt?.amount === 'number') {
    if (Math.abs(inFields.amount - existingDebt.amount) >= 0.05) {
      return true;
    }
  }

  // 3. Proveedor emisor explícito distinto (ej. Movistar vs Sedapal)
  if (inFields.provider && existingDebt?.provider) {
    const nInProv = normalizeTextForMatch(inFields.provider);
    const nExProv = normalizeTextForMatch(existingDebt.provider);
    if (nInProv.length >= 4 && nExProv.length >= 4 && !nInProv.includes(nExProv) && !nExProv.includes(nInProv)) {
      return true;
    }
  }

  // 4. Si ambos son documentos completos con abundante texto leído (>= 120 caracteres) y su contenido textual difiere drásticamente (< 50%)
  const normIn = normalizeTextForMatch(inText);
  const normEx = normalizeTextForMatch(exText);
  if (normIn.length >= 120 && normEx.length >= 120) {
    const textSim = computeTextSimilarity(inText, exText);
    if (textSim < 0.50) {
      return true;
    }
  }

  return false;
}

// Búsqueda de imagen/PDF visualmente idéntica (detecta PNG <-> JPG <-> WEBP <-> GIF, capturas con bordes y PDF <-> Imagen)
function findDuplicateVisual(debts, visualSignatureB64, aspectRatio, options = null, trimmedSignatureB64 = null, trimmedAspectRatio = null) {
  const targetFull = parseVisualSignature(visualSignatureB64);
  const targetTrim = parseVisualSignature(trimmedSignatureB64);
  if (!targetFull && !targetTrim) return null;

  let excludeDebtId = null;
  let includeOwnReceipts = false;
  let contentContext = null;
  if (typeof options === 'string') {
    excludeDebtId = options;
  } else if (options && typeof options === 'object') {
    excludeDebtId = options.excludeDebtId || null;
    includeOwnReceipts = !!options.includeOwnReceipts;
    contentContext = options.contentContext || null;
  }

  for (const d of debts) {
    if (d.status === 'Rechazado') continue;
    const isSameDebt = !!(excludeDebtId && d.id === excludeDebtId);
    if ((!isSameDebt || includeOwnReceipts) && Array.isArray(d.receipts)) {
      for (const r of d.receipts) {
        const cmp = matchAnyVisualPair(targetFull, aspectRatio, targetTrim, trimmedAspectRatio, r);
        if (cmp.isMatch && !isSameTemplateDifferentReceipt(contentContext, d, r)) {
          return {
            debtId: d.id,
            provider: d.provider,
            type: isSameDebt ? 'Factura/Boleta inicial de esta misma deuda' : 'Factura/Boleta inicial',
            fileName: r.name,
            date: r.uploadDate || d.createdAt,
            hash: r.fileHash,
            matchKind: 'visual',
            similarity: cmp.similarity
          };
        }
      }
    }
    if (!isSameDebt && d.payment?.proofFile) {
      const cmp = matchAnyVisualPair(targetFull, aspectRatio, targetTrim, trimmedAspectRatio, d.payment.proofFile);
      if (cmp.isMatch && !isSameTemplateDifferentReceipt(contentContext, d, d.payment.proofFile)) {
        return {
          debtId: d.id,
          provider: d.provider,
          type: 'Comprobante de pago',
          fileName: d.payment.proofFile.name,
          date: d.payment.paidDate,
          hash: d.payment.proofFile.fileHash,
          matchKind: 'visual',
          similarity: cmp.similarity
        };
      }
    }
  }
  return null;
}

// Búsqueda de documento con texto idéntico o casi idéntico (PDF similar o captura recortada vía OCR, Jaccard >= 85%)
function findDuplicatePdfText(debts, textHash, options = null, extractedText = '') {
  if (!textHash && (!extractedText || normalizeTextForMatch(extractedText).length < 30)) return null;
  let excludeDebtId = null;
  let includeOwnReceipts = false;
  if (typeof options === 'string') {
    excludeDebtId = options;
  } else if (options && typeof options === 'object') {
    excludeDebtId = options.excludeDebtId || null;
    includeOwnReceipts = !!options.includeOwnReceipts;
  }

  for (const d of debts) {
    if (d.status === 'Rechazado') continue;
    const isSameDebt = !!(excludeDebtId && d.id === excludeDebtId);
    if ((!isSameDebt || includeOwnReceipts) && Array.isArray(d.receipts)) {
      for (const r of d.receipts) {
        if (textHash && r.textHash && r.textHash === textHash) {
          return {
            debtId: d.id,
            provider: d.provider,
            type: isSameDebt ? 'Factura/Boleta inicial de esta misma deuda' : 'Factura/Boleta inicial',
            fileName: r.name,
            date: r.uploadDate || d.createdAt,
            hash: r.fileHash,
            matchKind: 'pdf-text',
            similarity: 100
          };
        }
        if (extractedText && r.extractedText) {
          const sim = computeTextSimilarity(extractedText, r.extractedText);
          if (sim >= 0.85) {
            return {
              debtId: d.id,
              provider: d.provider,
              type: isSameDebt ? 'Factura/Boleta inicial de esta misma deuda' : 'Factura/Boleta inicial',
              fileName: r.name,
              date: r.uploadDate || d.createdAt,
              hash: r.fileHash,
              matchKind: 'text-fuzzy',
              similarity: Math.round(sim * 1000) / 10
            };
          }
        }
      }
    }
    if (!isSameDebt && d.payment?.proofFile) {
      const pf = d.payment.proofFile;
      if (textHash && pf.textHash && pf.textHash === textHash) {
        return {
          debtId: d.id,
          provider: d.provider,
          type: 'Comprobante de pago',
          fileName: pf.name,
          date: d.payment.paidDate,
          hash: pf.fileHash,
          matchKind: 'pdf-text',
          similarity: 100
        };
      }
      if (extractedText && pf.extractedText) {
        const sim = computeTextSimilarity(extractedText, pf.extractedText);
        if (sim >= 0.85) {
          return {
            debtId: d.id,
            provider: d.provider,
            type: 'Comprobante de pago',
            fileName: pf.name,
            date: d.payment.paidDate,
            hash: pf.fileHash,
            matchKind: 'text-fuzzy',
            similarity: Math.round(sim * 1000) / 10
          };
        }
      }
    }
  }
  return null;
}

// Regla contable anti-duplicado:
// 1. Mismo Proveedor + mismo Monto + Fecha dentro de ±3 días
// 2. Mismo Local + mismo Servicio Recurrente en el mismo mes
function findAccountingDuplicate(debts, candidate, excludeDebtId = null) {
  const normProv = normalizeTextForMatch(candidate.provider);
  const candAmt = Math.round(Number(candidate.amount) * 100) / 100;
  const candDateMs = candidate.dueDate ? new Date(`${candidate.dueDate}T00:00:00Z`).getTime() : NaN;
  const candMonth = candidate.dueDate ? candidate.dueDate.substring(0, 7) : '';
  const candLoc = candidate.locationId || 'loc-1';
  const candRecCat = normalizeTextForMatch(candidate.recurringCategory || candidate.category || '');

  for (const d of debts) {
    if (d.status === 'Rechazado') continue;
    if (excludeDebtId && d.id === excludeDebtId) continue;

    // Regla 1: Mismo proveedor + mismo monto + fecha ±3 días
    const dProv = normalizeTextForMatch(d.provider);
    const dAmt = Math.round(Number(d.amount) * 100) / 100;
    const dDateMs = d.dueDate ? new Date(`${d.dueDate}T00:00:00Z`).getTime() : NaN;
    if (normProv && dProv === normProv && Math.abs(candAmt - dAmt) < 0.01 && !isNaN(candDateMs) && !isNaN(dDateMs)) {
      const diffDays = Math.abs(candDateMs - dDateMs) / (1000 * 60 * 60 * 24);
      if (diffDays <= 3) {
        return {
          debtId: d.id,
          provider: d.provider,
          amount: d.amount,
          dueDate: d.dueDate,
          receiptCode: d.receiptCode || '-',
          reason: `Ya existe una obligación para '${d.provider}' por S/ ${d.amount.toFixed(2)} con vencimiento ${d.dueDate} (código '${d.receiptCode || '-'}').`
        };
      }
    }

    // Regla 2: Mismo local + mismo servicio recurrente en el mismo mes
    if (candidate.isRecurring && d.isRecurring && candMonth && d.dueDate && d.dueDate.startsWith(candMonth)) {
      const dLoc = d.locationId || 'loc-1';
      const dRecCat = normalizeTextForMatch(d.recurringCategory || d.category || '');
      if (dLoc === candLoc && candRecCat && dRecCat === candRecCat && dProv === normProv) {
        return {
          debtId: d.id,
          provider: d.provider,
          amount: d.amount,
          dueDate: d.dueDate,
          receiptCode: d.receiptCode || '-',
          reason: `Ya existe un recibo recurrente de '${candidate.recurringCategory || candidate.category}' (${d.provider}) para este local en el mes ${candMonth}.`
        };
      }
    }
  }
  return null;
}

// Búsqueda global de código de recibo / referencia / N° de operación duplicado (en TODOS los meses y estados)
function findDuplicateReference(debts, reference, excludeDebtId = null) {
  if (!reference) return null;
  const cleanRef = String(reference).trim().toUpperCase();
  if (cleanRef.length < 2) return null;

  for (const d of debts) {
    if (d.status === 'Rechazado') continue;
    if (excludeDebtId && d.id === excludeDebtId) continue;

    const existingReceiptCode = (d.receiptCode || '').trim().toUpperCase();
    const existingRef = (d.payment?.transactionRef || '').trim().toUpperCase();
    const existingVoucher = (d.payment?.cashControl?.cashVoucherNumber || '').trim().toUpperCase();

    let source = null;
    if (existingReceiptCode && existingReceiptCode === cleanRef) {
      source = 'Código de recibo/factura';
    } else if (d.status === 'Pagado' && existingRef && existingRef === cleanRef) {
      source = 'N° de operación bancaria';
    } else if (d.status === 'Pagado' && existingVoucher && existingVoucher === cleanRef) {
      source = 'N° de recibo de efectivo';
    } else if (Array.isArray(d.receipts)) {
      const codePattern = new RegExp(`(^|[^A-Z0-9])${cleanRef.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^A-Z0-9]|$)`, 'i');
      for (const r of d.receipts) {
        const docCode = (r.extractedReceiptCode || '').trim().toUpperCase();
        if (docCode && docCode === cleanRef) {
          source = 'Código leído en boleta/factura previa';
          break;
        }
        if (cleanRef.length >= 6 && /[-/]/.test(cleanRef) && typeof r.extractedText === 'string' && codePattern.test(r.extractedText)) {
          source = 'Código presente en boleta/factura previa';
          break;
        }
      }
    }

    if (source) {
      return {
        debtId: d.id,
        provider: d.provider,
        amount: d.amount,
        currency: d.currency || 'PEN',
        status: d.status,
        dueDate: d.dueDate,
        paidDate: d.payment?.paidDate || d.dueDate,
        matchedRef: cleanRef,
        source
      };
    }
  }
  return null;
}

function readDebts() {
  try {
    if (!fs.existsSync(DATA_FILE)) {
      return [];
    }
    const data = fs.readFileSync(DATA_FILE, 'utf8');
    return JSON.parse(data);
  } catch (err) {
    console.error('Error reading debts file:', err);
    return [];
  }
}

function writeDebts(debts) {
  try {
    fs.writeFileSync(DATA_FILE, JSON.stringify(debts, null, 2), 'utf8');
    return true;
  } catch (err) {
    console.error('Error saving debts file:', err);
    return false;
  }
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  });
  res.end(JSON.stringify(payload));
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
      if (body.length > 25 * 1024 * 1024) { // 25MB max
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      try {
        if (!body) return resolve({});
        const parsed = JSON.parse(body);
        resolve(parsed);
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function getSystemDateStrings() {
  const now = new Date();
  const utcDate = now.toISOString().slice(0, 10);
  let limaDate;
  try {
    limaDate = now.toLocaleDateString('en-CA', { timeZone: 'America/Lima' });
  } catch {
    limaDate = utcDate;
  }
  return { utcDate, limaDate };
}

function getRequestBaseUrl(req, cfg) {
  if (cfg?.mpSettings?.publicBaseUrl) {
    return cfg.mpSettings.publicBaseUrl.replace(/\/+$/, '');
  }
  const protoHeader = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const proto = protoHeader || 'http';
  const host = req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`;
  return `${proto}://${host}`;
}

/**
 * Consulta GET /v1/payments/:id en Mercado Pago y, si status === 'approved',
 * genera el Voucher PDF oficial y marca la deuda como Pagada.
 */
async function finalizeMercadoPagoPayment(paymentId, fallbackDebtId = '') {
  const cfg = readConfig();
  const mpCfg = cfg.mpSettings || {};
  if (!mpCfg.accessToken) {
    throw new Error('Access Token de Mercado Pago no configurado.');
  }

  const mpPay = await getMercadoPagoPayment({
    accessToken: mpCfg.accessToken,
    paymentId
  });

  const mpStatus = String(mpPay.status || '').toLowerCase();
  const debtId = String(mpPay.external_reference || fallbackDebtId || '').trim();
  const debts = readDebts();
  const idx = debts.findIndex(d => d.id === debtId || d.pendingMp?.preferenceId === mpPay.metadata?.preference_id);

  if (idx === -1) {
    return { ok: mpStatus === 'approved', mpStatus, paymentId: String(mpPay.id), debt: null };
  }

  const debt = debts[idx];
  const { limaDate } = getSystemDateStrings();

  if (mpStatus === 'approved' && debt.status !== 'Pagado') {
    const pendingMeta = debt.pendingMp || {};
    const paidDate = mpPay.date_approved
      ? String(mpPay.date_approved).slice(0, 16)
      : `${limaDate}T12:00`;
    const transactionRef = `MP-${mpPay.id}`;
    const methodBrand = String(mpPay.payment_method_id || 'Mercado Pago').toUpperCase();
    const last4 = mpPay.card?.last_four_digits ? `**** **** **** ${mpPay.card.last_four_digits}` : `ID Pago #${mpPay.id}`;
    const cardType = mpPay.payment_type_id === 'debit_card'
      ? 'Débito'
      : (mpPay.payment_type_id === 'credit_card' ? 'Crédito' : 'Digital');
    const mpPm = {
      kind: 'card',
      brand: `Mercado Pago (${methodBrand})`,
      cardType,
      label: `Mercado Pago ${mpCfg.env === 'production' ? 'Producción' : 'Sandbox'}`,
      identifier: last4,
      expiry: '',
      holder: mpPay.card?.cardholder?.name || cfg.ownerName
    };
    const providerDestInfo = [pendingMeta.providerBank || debt.providerBank, pendingMeta.providerAccount || debt.providerAccount]
      .filter(Boolean)
      .join(' - ');

    const voucherPdfBuf = generateDirectPaymentVoucherPdf(debt, mpPm, transactionRef, paidDate, cfg, providerDestInfo);
    const voucherHash = computeSha256(voucherPdfBuf);
    const voucherFileName = `Comprobante_MercadoPago_${debt.id}_${mpPay.id}.pdf`;
    const voucherPath = path.join(UPLOADS_DIR, voucherFileName);
    fs.writeFileSync(voucherPath, voucherPdfBuf);
    const voucherUrl = `/uploads/${voucherFileName}`;

    debts[idx].status = 'Pagado';
    debts[idx].lastRejectedPaymentNote = '';
    debts[idx].payment = {
      paidDate,
      paidBy: pendingMeta.paidBy || 'Pago Directo vía Mercado Pago',
      method: `Mercado Pago (${methodBrand})`,
      directPayment: true,
      gateway: 'mercadopago',
      mpEnv: mpCfg.env,
      mpPaymentId: String(mpPay.id),
      directMethodLabel: `Mercado Pago ${cardType} ${methodBrand} (${last4})`,
      providerBank: pendingMeta.providerBank || debt.providerBank || '',
      providerAccount: providerDestInfo || pendingMeta.providerAccount || debt.providerAccount || '',
      transactionRef,
      reviewStatus: 'approved',
      reviewNote: `Aprobado por Mercado Pago API (Payment ID #${mpPay.id}).`,
      proofFile: {
        name: voucherFileName,
        type: 'application/pdf',
        url: voucherUrl,
        size: `${Math.max(1, Math.round(voucherPdfBuf.length / 1024))} KB`,
        fileHash: voucherHash,
        ownershipStatus: 'verified',
        verifiedBelongs: true,
        recipientCompany: cfg.ownerName,
        recipientRuc: cfg.ownerDocument || ''
      },
      cashControl: null,
      notes: pendingMeta.notes || `Pagado vía Mercado Pago (${methodBrand}, ID #${mpPay.id}).`
    };
    delete debts[idx].pendingMp;
    writeDebts(debts);
  } else if (mpStatus === 'rejected' || mpStatus === 'cancelled') {
    delete debts[idx].pendingMp;
    writeDebts(debts);
  }

  return {
    ok: mpStatus === 'approved',
    mpStatus,
    paymentId: String(mpPay.id),
    methodBrand: String(mpPay.payment_method_id || 'Mercado Pago').toUpperCase(),
    debt: debts[idx],
    voucherUrl: debts[idx].payment?.proofFile?.url || null
  };
}

const server = http.createServer(async (req, res) => {
  const reqUrl = new URL(req.url, `http://${req.headers.host || 'localhost:3000'}`);
  const pathname = reqUrl.pathname;
  const method = req.method;
  const query = Object.fromEntries(reqUrl.searchParams.entries());

  // Handle CORS preflight
  if (method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    });
    return res.end();
  }

  // API Routes
  if (pathname.startsWith('/api/')) {
    try {
      // POST /api/login (Autenticación para Gerente y Asistente)
      if (pathname === '/api/login' && method === 'POST') {
        const body = await parseBody(req);
        const email = (body.email || '').trim().toLowerCase();
        const password = body.password || '';

        if (email === 'gerenteagile@hotmail.com' && password === 'contraseña123') {
          const cfg = readConfig();
          return sendJson(res, 200, {
            success: true,
            user: {
              role: 'gerente',
              name: cfg.managerName || 'Carlos Mendoza',
              title: 'Gerente General',
              email: 'gerenteagile@hotmail.com'
            }
          });
        } else if (email === 'asistenteagile@hotmail.com' && password === 'contraseña123') {
          return sendJson(res, 200, {
            success: true,
            user: {
              role: 'asistente',
              name: 'Ana Torres',
              title: 'Asistente Contable',
              email: 'asistenteagile@hotmail.com'
            }
          });
        } else {
          return sendJson(res, 401, {
            success: false,
            message: 'Credenciales inválidas. Verifique su correo o contraseña.'
          });
        }
      }

      // GET /api/config (Configuración sanitizada: nunca expone Secret Key ni contraseñas al cliente)
      if (pathname === '/api/config' && method === 'GET') {
        const cfg = readConfig();
        return sendJson(res, 200, { success: true, data: sanitizeConfigForClient(cfg) });
      }

      // PUT /api/config/manager-name (Solo el Gerente General puede cambiar su propio nombre y sincronizarlo para aceptar recibos a ese nombre)
      if (pathname === '/api/config/manager-name' && method === 'PUT') {
        const body = await parseBody(req);
        const role = String(body.role || req.headers['x-user-role'] || '').trim().toLowerCase();
        if (role !== 'gerente') {
          return sendJson(res, 403, {
            success: false,
            message: 'Acceso denegado: solo el Gerente General puede cambiar su propio nombre.'
          });
        }
        const newName = String(body.name || '').trim().replace(/\s+/g, ' ');
        if (newName.length < 3 || newName.length > 100) {
          return sendJson(res, 400, {
            success: false,
            message: 'El nombre del Gerente debe tener entre 3 y 100 caracteres.'
          });
        }
        if (!/^[a-zA-ZáéíóúÁÉÍÓÚñÑüÜ\s\.,'-]+$/.test(newName) || !/[a-zA-ZáéíóúÁÉÍÓÚñÑüÜ]{2,}/.test(newName)) {
          return sendJson(res, 400, {
            success: false,
            message: 'Ingresa un nombre válido (solo letras, espacios y puntos).'
          });
        }

        const cfg = readConfig();
        const prevManager = String(cfg.managerName || 'Carlos Mendoza').trim();
        cfg.managerName = newName;

        // Reemplazar el nombre anterior del gerente dentro de los alias autorizados y agregar el nuevo
        const prevNorm = normalizeTextForMatch(prevManager);
        const newNorm = normalizeTextForMatch(newName);
        const cleanedAliases = (cfg.ownerAliases || []).filter(a => {
          const n = normalizeTextForMatch(a);
          return n && n !== prevNorm && n !== newNorm;
        });
        cleanedAliases.unshift(newName);
        cfg.ownerAliases = cleanedAliases.slice(0, 10);

        // Actualizar también el titular en tarjetas corporativas si coincidía con el nombre anterior del gerente
        if (Array.isArray(cfg.paymentMethods)) {
          cfg.paymentMethods.forEach(pm => {
            if (normalizeTextForMatch(pm.holder) === prevNorm) {
              pm.holder = newName;
            }
          });
        }

        writeConfig(cfg);
        return sendJson(res, 200, {
          success: true,
          managerName: newName,
          message: `Nombre del Gerente actualizado a "${newName}". Ahora los recibos y boletas emitidos a nombre de "${newName}" serán aceptados automáticamente.`,
          data: sanitizeConfigForClient(cfg)
        });
      }

      // PUT /api/config (Actualizar Titular, DNI/RUC, Alias y Locales - Gerente)
      if (pathname === '/api/config' && method === 'PUT') {
        const body = await parseBody(req);
        const ownerName = String(body.ownerName || '').trim();
        if (ownerName.length < 3 || ownerName.length > 120) {
          return sendJson(res, 400, { success: false, message: 'El nombre o razón social del titular debe tener entre 3 y 120 caracteres.' });
        }

        const ownerDocument = String(body.ownerDocument || '').trim().replace(/\s+/g, '');
        if (ownerDocument && !/^\d{8}$/.test(ownerDocument) && !/^(10|20)\d{9}$/.test(ownerDocument)) {
          return sendJson(res, 400, { success: false, message: 'El DNI/RUC del titular debe tener 8 dígitos (DNI) u 11 dígitos iniciando en 10 o 20 (RUC).' });
        }

        let ownerAliases = [];
        if (Array.isArray(body.ownerAliases)) {
          ownerAliases = body.ownerAliases.map(a => String(a || '').trim()).filter(a => a.length >= 3).slice(0, 10);
        } else if (typeof body.ownerAliases === 'string') {
          ownerAliases = body.ownerAliases.split(',').map(a => a.trim()).filter(a => a.length >= 3).slice(0, 10);
        }

        if (!Array.isArray(body.locations) || body.locations.length === 0) {
          return sendJson(res, 400, { success: false, message: 'Debe registrar al menos 1 local o sede autorizada.' });
        }
        if (body.locations.length > 30) {
          return sendJson(res, 400, { success: false, message: 'Máximo 30 locales autorizados.' });
        }

        const cleanedLocations = [];
        const seenNames = new Set();
        for (let i = 0; i < body.locations.length; i++) {
          const loc = body.locations[i] || {};
          const name = String(loc.name || '').trim();
          if (name.length < 2 || name.length > 80) {
            return sendJson(res, 400, { success: false, message: `El nombre del local #${i + 1} debe tener entre 2 y 80 caracteres.` });
          }
          const lower = name.toLowerCase();
          if (seenNames.has(lower)) {
            return sendJson(res, 400, { success: false, message: `Nombre de local duplicado: '${name}'.` });
          }
          seenNames.add(lower);

          let supplies = [];
          if (Array.isArray(loc.supplies)) {
            supplies = loc.supplies.map(s => String(s || '').trim()).filter(s => s.length >= 4);
          } else if (typeof loc.supplies === 'string') {
            supplies = loc.supplies.split(',').map(s => s.trim()).filter(s => s.length >= 4);
          }

          cleanedLocations.push({
            id: String(loc.id || `loc-${Date.now()}-${i + 1}`),
            name,
            address: String(loc.address || '').trim().substring(0, 150),
            supplies: [...new Set(supplies)]
          });
        }

        const prevCfg = readConfig();
        const emailSettings = {
          ...prevCfg.emailSettings,
          ...(body.emailSettings && typeof body.emailSettings === 'object' ? {
            defaultRecipient: String(body.emailSettings.defaultRecipient || prevCfg.emailSettings.defaultRecipient || '').trim(),
            fromEmail: String(body.emailSettings.fromEmail || prevCfg.emailSettings.fromEmail || '').trim(),
            smtpHost: String(body.emailSettings.smtpHost !== undefined ? body.emailSettings.smtpHost : (prevCfg.emailSettings.smtpHost || '')).trim(),
            smtpPort: Number(body.emailSettings.smtpPort || prevCfg.emailSettings.smtpPort || 465),
            smtpUser: String(body.emailSettings.smtpUser !== undefined ? body.emailSettings.smtpUser : (prevCfg.emailSettings.smtpUser || '')).trim(),
            smtpPass: (body.emailSettings.smtpPass && String(body.emailSettings.smtpPass).trim() !== '')
              ? String(body.emailSettings.smtpPass)
              : (prevCfg.emailSettings.smtpPass || ''),
            resendApiKey: (body.emailSettings.resendApiKey && String(body.emailSettings.resendApiKey).trim() !== '')
              ? String(body.emailSettings.resendApiKey).trim()
              : (prevCfg.emailSettings.resendApiKey || '')
          } : {})
        };

        const rawMpIn = (body.mpSettings && typeof body.mpSettings === 'object') ? body.mpSettings : null;
        const nextMpPublicKey = rawMpIn
          ? (rawMpIn.clearToken ? '' : ((rawMpIn.publicKey && String(rawMpIn.publicKey).trim() !== '') ? String(rawMpIn.publicKey).trim() : (prevCfg.mpSettings?.publicKey || '')))
          : (prevCfg.mpSettings?.publicKey || '');
        const nextMpToken = rawMpIn
          ? (rawMpIn.clearToken ? '' : ((rawMpIn.accessToken && String(rawMpIn.accessToken).trim() !== '') ? String(rawMpIn.accessToken).trim() : (prevCfg.mpSettings?.accessToken || '')))
          : (prevCfg.mpSettings?.accessToken || '');
        const mpSettings = {
          ...prevCfg.mpSettings,
          ...(rawMpIn ? {
            env: detectMpEnv(nextMpToken, rawMpIn.env || prevCfg.mpSettings?.env || 'sandbox'),
            publicKey: nextMpPublicKey,
            accessToken: nextMpToken,
            currency: String(rawMpIn.currency || prevCfg.mpSettings?.currency || 'PEN').trim().toUpperCase(),
            publicBaseUrl: rawMpIn.publicBaseUrl !== undefined
              ? String(rawMpIn.publicBaseUrl).trim().replace(/\/+$/, '')
              : (prevCfg.mpSettings?.publicBaseUrl || ''),
            defaultPayerEmail: String(rawMpIn.defaultPayerEmail || prevCfg.mpSettings?.defaultPayerEmail || 'test_user@testuser.com').trim()
          } : {})
        };

        const newCfg = {
          managerName: prevCfg.managerName || DEFAULT_CONFIG.managerName,
          ownerName,
          ownerDocument,
          ownerAliases: [...new Set(ownerAliases)],
          locations: cleanedLocations,
          paymentMethods: prevCfg.paymentMethods || [],
          emailSettings,
          mpSettings
        };
        writeConfig(newCfg);
        return sendJson(res, 200, {
          success: true,
          message: 'Configuración actualizada correctamente.',
          data: sanitizeConfigForClient(newCfg)
        });
      }

      // =========================================================================
      // PASARELA MERCADO PAGO (SANDBOX / PRODUCCIÓN - CHECKOUT API EMBEBIDO)
      // =========================================================================
      if (pathname === '/api/mercadopago/config' && method === 'PUT') {
        const body = await parseBody(req);
        const cfg = readConfig();
        const nextPublicKey = body.clearToken
          ? ''
          : ((body.publicKey && String(body.publicKey).trim() !== '')
              ? String(body.publicKey).trim()
              : (cfg.mpSettings?.publicKey || ''));
        const nextToken = body.clearToken
          ? ''
          : ((body.accessToken && String(body.accessToken).trim() !== '')
              ? String(body.accessToken).trim()
              : (cfg.mpSettings?.accessToken || ''));
        const nextEnv = detectMpEnv(nextToken, body.env || cfg.mpSettings?.env || 'sandbox');
        cfg.mpSettings = {
          ...cfg.mpSettings,
          env: nextEnv,
          publicKey: nextPublicKey,
          accessToken: nextToken,
          currency: String(body.currency || cfg.mpSettings?.currency || 'PEN').trim().toUpperCase(),
          publicBaseUrl: body.publicBaseUrl !== undefined
            ? String(body.publicBaseUrl).trim().replace(/\/+$/, '')
            : (cfg.mpSettings?.publicBaseUrl || ''),
          defaultPayerEmail: String(body.defaultPayerEmail || cfg.mpSettings?.defaultPayerEmail || 'test_user@testuser.com').trim()
        };
        writeConfig(cfg);
        return sendJson(res, 200, {
          success: true,
          message: (nextPublicKey && nextToken)
            ? `Mercado Pago conectado en modo ${nextEnv === 'production' ? 'Producción' : 'Sandbox (Pruebas)'} (sin salir de la web).`
            : (body.clearToken ? 'Credenciales de Mercado Pago eliminadas.' : 'Guardado parcialmente: falta Public Key o Access Token.'),
          data: sanitizeConfigForClient(cfg)
        });
      }

      // POST /api/debts/:id/pay-mercadopago-direct (Pago directo SIN salir de la web vía POST /v1/payments)
      const payMpDirectMatch = pathname.match(/^\/api\/debts\/([^/]+)\/pay-mercadopago-direct$/);
      if (payMpDirectMatch && method === 'POST') {
        const debtId = decodeURIComponent(payMpDirectMatch[1]);
        const body = await parseBody(req);
        const debts = readDebts();
        const index = debts.findIndex(d => d.id === debtId);
        if (index === -1) return sendJson(res, 404, { success: false, message: 'Deuda no encontrada.' });
        const debt = debts[index];

        if (debt.status === 'Pagado') return sendJson(res, 400, { success: false, message: 'Esta obligación ya fue pagada previamente.' });
        if (debt.status === 'Rechazado' || debt.approvalStatus === 'rejected') return sendJson(res, 403, { success: false, message: 'Obligación rechazada por el Administrador.' });
        if (debt.approvalStatus === 'pending_review') return sendJson(res, 403, { success: false, message: 'Obligación en revisión por el Administrador.' });
        if (debt.managerAssumed) return sendJson(res, 403, { success: false, message: 'Esta deuda fue asumida directamente por Gerencia General.' });
        if (!String(debt.category || '').toLowerCase().includes('proveedor')) {
          return sendJson(res, 403, {
            success: false,
            message: 'El pago directo vía Mercado Pago solo está permitido para deudas de la categoría "Proveedores". Para servicios (agua, luz, internet) u otros gastos, registra el pago adjuntando su voucher.'
          });
        }

        const cfg = readConfig();
        const mpCfg = cfg.mpSettings || {};
        if (!mpCfg.accessToken || !mpCfg.publicKey) {
          return sendJson(res, 400, {
            success: false,
            message: 'Mercado Pago no está configurado. El Administrador debe pegar Public Key y Access Token en "Config. Admin / Medios".'
          });
        }

        let cardToken = String(body.token || '').trim();
        let paymentMethodId = String(body.paymentMethodId || '').trim();
        let paymentTypeId = String(body.paymentTypeId || 'credit_card').trim();
        let issuerId = body.issuerId || null;
        let selectedAdminPm = null;
        let usedCardLast4 = '';

        // Modo 1 clic: Pagar usando la Tarjeta Corporativa previamente configurada por el Administrador (sin exponer datos ni exigir CVV manual en UI)
        const adminCardId = String(body.adminCardId || '').trim();
        const allPms = cfg.paymentMethods || [];
        if (!cardToken && (!body.card || typeof body.card !== 'object')) {
          selectedAdminPm = adminCardId
            ? allPms.find(p => p.id === adminCardId && p.active !== false)
            : allPms.find(p => p.active !== false);

          if (adminCardId && !selectedAdminPm) {
            return sendJson(res, 404, { success: false, message: 'La tarjeta corporativa configurada no está disponible o fue desactivada por el Administrador.' });
          }

          let secCode = String(body.securityCode || '').replace(/\D/g, '');
          if (body.securityCode !== undefined && String(body.securityCode).trim() !== '' && (secCode.length < 3 || secCode.length > 4)) {
            return sendJson(res, 400, { success: false, message: 'El código de seguridad CVV debe tener 3 o 4 dígitos.' });
          }
          if (!secCode) secCode = '123';

          const secrets = readLocalSecrets();
          const vaultCard = (selectedAdminPm && secrets.cardVault && typeof secrets.cardVault === 'object')
            ? secrets.cardVault[selectedAdminPm.id]
            : null;
          const brandLower = String(selectedAdminPm?.brand || 'visa').toLowerCase();
          const isMaster = brandLower.includes('master');

          // En bóveda local se usa la tarjeta real ingresada por el Admin; en Sandbox se usa la tarjeta oficial de pruebas MP Perú
          let panToTokenize = vaultCard?.cardNumber ? String(vaultCard.cardNumber).replace(/\D/g, '') : '';
          let expStr = vaultCard?.expiry || selectedAdminPm?.expiry || '11/30';
          let holderName = mpCfg.env === 'sandbox' ? 'APRO' : (selectedAdminPm?.holder || cfg.ownerName || 'TITULAR');

          if (!panToTokenize) {
            if (mpCfg.env === 'sandbox') {
              panToTokenize = isMaster ? '5031755734530604' : '4009175332806176';
              expStr = '11/30';
              holderName = 'APRO';
            } else {
              return sendJson(res, 400, {
                success: false,
                message: 'En Producción, el Administrador debe registrar los 16 dígitos de la tarjeta corporativa en Config. Admin / Medios.'
              });
            }
          }

          const expMatch = String(expStr).match(/^(0[1-9]|1[0-2])\/(\d{2,4})$/);
          const expMonth = expMatch ? expMatch[1] : '11';
          const expYear = expMatch ? (expMatch[2].length === 2 ? `20${expMatch[2]}` : expMatch[2]) : '2030';
          usedCardLast4 = selectedAdminPm?.identifier || `**** **** **** ${panToTokenize.slice(-4)}`;

          try {
            const tokRes = await createMercadoPagoCardToken({
              publicKey: mpCfg.publicKey,
              cardNumber: panToTokenize,
              expirationMonth: expMonth,
              expirationYear: expYear,
              securityCode: secCode,
              cardholderName: holderName,
              identificationType: 'DNI',
              identificationNumber: body.identificationNumber || '12345678'
            });
            cardToken = tokRes.id;
            const binInfo = await lookupMercadoPagoBin({ publicKey: mpCfg.publicKey, bin: panToTokenize.slice(0, 6) });
            if (binInfo?.paymentMethodId) paymentMethodId = binInfo.paymentMethodId;
            if (binInfo?.paymentTypeId) paymentTypeId = binInfo.paymentTypeId;
            if (binInfo?.issuerId && !issuerId) issuerId = binInfo.issuerId;
            if (!paymentMethodId) {
              paymentMethodId = panToTokenize.startsWith('4') ? 'visa' : (panToTokenize.startsWith('3') ? 'amex' : 'master');
            }
          } catch (tokErr) {
            return sendJson(res, 400, {
              success: false,
              message: `Error al tokenizar la tarjeta corporativa en Mercado Pago: ${tokErr.message}`
            });
          }
        }

        // Respaldo: si llegaron datos de tarjeta directos (compatibilidad API / pruebas)
        if (!cardToken && body.card && typeof body.card === 'object') {
          const rawNum = String(body.card.cardNumber || '').replace(/\D/g, '');
          if (rawNum.length < 13 || rawNum.length > 19) {
            return sendJson(res, 400, { success: false, message: 'Número de tarjeta inválido (debe tener entre 13 y 19 dígitos).' });
          }
          usedCardLast4 = `**** **** **** ${rawNum.slice(-4)}`;
          try {
            const tokRes = await createMercadoPagoCardToken({
              publicKey: mpCfg.publicKey,
              cardNumber: rawNum,
              expirationMonth: body.card.expirationMonth,
              expirationYear: body.card.expirationYear,
              securityCode: body.card.securityCode,
              cardholderName: body.card.cardholderName,
              identificationType: 'DNI',
              identificationNumber: body.identificationNumber || '12345678'
            });
            cardToken = tokRes.id;
            if (!paymentMethodId) {
              const binInfo = await lookupMercadoPagoBin({ publicKey: mpCfg.publicKey, bin: rawNum.slice(0, 6) });
              if (binInfo?.paymentMethodId) paymentMethodId = binInfo.paymentMethodId;
              if (binInfo?.paymentTypeId) paymentTypeId = binInfo.paymentTypeId;
              if (binInfo?.issuerId && !issuerId) issuerId = binInfo.issuerId;
            }
            if (!paymentMethodId) {
              paymentMethodId = rawNum.startsWith('4') ? 'visa' : (rawNum.startsWith('3') ? 'amex' : 'master');
            }
          } catch (tokErr) {
            return sendJson(res, 400, {
              success: false,
              message: `Error al tokenizar tarjeta en Mercado Pago: ${tokErr.message}`
            });
          }
        }

        if (!cardToken) {
          return sendJson(res, 400, { success: false, message: 'No se recibió el token seguro de tarjeta de Mercado Pago.' });
        }

        const providerBankRaw = String(body.providerBank || debt.providerBank || '').trim().substring(0, 60);
        const providerAccountRaw = String(body.providerAccount || debt.providerAccount || '').trim().substring(0, 80);
        const accCheck = validatePeruvianBankAccount(providerAccountRaw, providerBankRaw);
        if (!accCheck.valid) {
          return sendJson(res, 400, { success: false, message: accCheck.message });
        }

        if (body.updatedAmount !== undefined && debt.isRecurring) {
          const ua = Number(body.updatedAmount);
          if (!isNaN(ua) && isFinite(ua) && ua >= 0.10 && ua <= 1000000) {
            debt.amount = Math.round(ua * 100) / 100;
          }
        }

        const payerEmail = String(body.payerEmail || cfg.emailSettings?.defaultRecipient || mpCfg.defaultPayerEmail || 'comprador.prueba@paycontrol.pe').trim();
        const safePayerEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payerEmail) ? payerEmail : 'comprador.prueba@paycontrol.pe';

        try {
          const mpPay = await createMercadoPagoDirectPayment({
            accessToken: mpCfg.accessToken,
            amount: debt.amount,
            token: cardToken,
            paymentMethodId: paymentMethodId || 'visa',
            paymentTypeId: paymentTypeId || 'credit_card',
            issuerId: issuerId || null,
            installments: body.installments || 1,
            description: `Pago a ${debt.provider} (${debt.receiptCode || debt.id})`,
            externalReference: debt.id,
            payerEmail: safePayerEmail,
            identificationType: 'DNI',
            identificationNumber: String(body.identificationNumber || '12345678')
          });

          const mpStatus = String(mpPay.status || '').toLowerCase();
          const statusDetail = String(mpPay.status_detail || '');

          if (mpStatus !== 'approved') {
            const detailMessages = {
              cc_rejected_bad_filled_card_number: 'Revisa el número de tarjeta.',
              cc_rejected_bad_filled_date: 'Revisa la fecha de vencimiento.',
              cc_rejected_bad_filled_other: 'Revisa los datos de la tarjeta.',
              cc_rejected_bad_filled_security_code: 'Revisa el código de seguridad CVV.',
              cc_rejected_insufficient_amount: 'Saldo insuficiente en la tarjeta.',
              cc_rejected_other_reason: 'La tarjeta fue rechazada por el emisor.',
              cc_rejected_call_for_authorize: 'Debes autorizar el pago ante el banco emisor.'
            };
            const friendly = detailMessages[statusDetail] || `Estado Mercado Pago: ${mpStatus} (${statusDetail || 'no aprobado'}).`;
            return sendJson(res, 400, {
              success: false,
              mpStatus,
              statusDetail,
              mpPaymentId: mpPay.id ? String(mpPay.id) : null,
              message: `Pago no aprobado por Mercado Pago: ${friendly}`
            });
          }

          // ¡PAGO APROBADO POR MERCADO PAGO! Descontar saldo corporativo si aplica, emitir Voucher PDF oficial y marcar Pagado
          const { limaDate } = getSystemDateStrings();
          const paidDate = body.paidDate && isValidCalendarDate(body.paidDate, true)
            ? String(body.paidDate).slice(0, 16)
            : (mpPay.date_approved ? String(mpPay.date_approved).slice(0, 16) : `${limaDate}T12:00`);
          const mpPayIdStr = String(mpPay.paymentId || mpPay.id);
          const mpOrderIdStr = mpPay.orderId ? String(mpPay.orderId) : '';
          const mpAuthCode = mpPay.authorizationCode ? String(mpPay.authorizationCode) : '';
          const transactionRef = mpAuthCode ? `MP-${mpPayIdStr.slice(-10)}-${mpAuthCode}` : `MP-${mpPayIdStr}`;
          const methodBrand = String(mpPay.payment_method_id || paymentMethodId || selectedAdminPm?.brand || 'VISA').toUpperCase();
          const last4 = usedCardLast4 || (mpPay.card?.last_four_digits
            ? `**** **** **** ${mpPay.card.last_four_digits}`
            : `Pago MP #${mpPayIdStr}`);
          const cardType = selectedAdminPm?.cardType || (mpPay.payment_type_id === 'debit_card' ? 'Débito' : 'Crédito');
          const cardLabel = selectedAdminPm?.label || `Mercado Pago ${mpCfg.env === 'production' ? 'Producción' : 'Sandbox'}`;
          const mpPm = {
            kind: 'card',
            brand: `Mercado Pago / ${methodBrand}`,
            cardType,
            label: cardLabel,
            identifier: last4,
            expiry: selectedAdminPm?.expiry || '',
            holder: selectedAdminPm?.holder || mpPay.card?.cardholder?.name || cfg.ownerName
          };

          if (selectedAdminPm && typeof selectedAdminPm.balance === 'number') {
            selectedAdminPm.balance = Math.max(0, Math.round((selectedAdminPm.balance - Number(debt.amount)) * 100) / 100);
            writeConfig(cfg);
          }

          const providerBank = accCheck.detectedBank || providerBankRaw;
          const providerAccount = accCheck.normalized;
          const providerDestInfo = [providerBank, providerAccount].filter(Boolean).join(' - ');
          if (providerBank) debts[index].providerBank = providerBank;
          if (providerAccount) debts[index].providerAccount = providerAccount;

          const voucherPdfBuf = generateDirectPaymentVoucherPdf(debt, mpPm, transactionRef, paidDate, cfg, providerDestInfo);
          const voucherHash = computeSha256(voucherPdfBuf);
          const safeFileId = mpPayIdStr.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32);
          const voucherFileName = `Comprobante_MercadoPago_${debt.id}_${safeFileId}.pdf`;
          const voucherPath = path.join(UPLOADS_DIR, voucherFileName);
          fs.writeFileSync(voucherPath, voucherPdfBuf);
          const voucherUrl = `/uploads/${voucherFileName}`;

          debts[index].status = 'Pagado';
          debts[index].lastRejectedPaymentNote = '';
          debts[index].payment = {
            paidDate,
            paidBy: body.paidBy || 'Ana Torres (Asistente Contable)',
            method: `Mercado Pago (${methodBrand})`,
            directPayment: true,
            gateway: 'mercadopago',
            mpEnv: mpCfg.env,
            mpOrderId: mpOrderIdStr || null,
            mpPaymentId: mpPayIdStr,
            mpAuthorizationCode: mpAuthCode || null,
            directMethodId: selectedAdminPm?.id || null,
            directMethodLabel: `${cardLabel} (${last4}) — vía Mercado Pago`,
            providerBank,
            providerAccount: providerDestInfo || providerAccount,
            transactionRef,
            reviewStatus: 'approved',
            reviewNote: `Aprobado directo en Mercado Pago (${mpOrderIdStr ? `Orden ${mpOrderIdStr}, ` : ''}Pago ${mpPayIdStr}${mpAuthCode ? `, Aut. ${mpAuthCode}` : ''}).`,
            proofFile: {
              name: voucherFileName,
              type: 'application/pdf',
              url: voucherUrl,
              size: `${Math.max(1, Math.round(voucherPdfBuf.length / 1024))} KB`,
              fileHash: voucherHash,
              ownershipStatus: 'verified',
              verifiedBelongs: true,
              recipientCompany: cfg.ownerName,
              recipientRuc: cfg.ownerDocument || ''
            },
            cashControl: null,
            notes: String(body.notes || '').trim().substring(0, 250) || `Pagado directamente vía Mercado Pago (${methodBrand}, Aut. ${mpAuthCode || mpPayIdStr}).`
          };
          writeDebts(debts);

          return sendJson(res, 200, {
            success: true,
            mpStatus,
            mpOrderId: mpOrderIdStr || null,
            mpPaymentId: mpPayIdStr,
            mpAuthorizationCode: mpAuthCode || null,
            voucherUrl,
            message: `✅ ¡Pago aprobado por Mercado Pago (${methodBrand}${mpAuthCode ? `, Cód. Aut. ${mpAuthCode}` : ''})! Comprobante PDF emitido automáticamente.`,
            data: debts[index]
          });
        } catch (mpErr) {
          return sendJson(res, 502, {
            success: false,
            message: `Error en Mercado Pago: ${mpErr.message}`
          });
        }
      }

      // POST /api/debts/:id/pay-mercadopago (Crea preferencia real en Checkout Pro)
      const payMpMatch = pathname.match(/^\/api\/debts\/([^/]+)\/pay-mercadopago$/);
      if (payMpMatch && method === 'POST') {
        const debtId = decodeURIComponent(payMpMatch[1]);
        const body = await parseBody(req);
        const debts = readDebts();
        const index = debts.findIndex(d => d.id === debtId);
        if (index === -1) return sendJson(res, 404, { success: false, message: 'Deuda no encontrada.' });
        const debt = debts[index];

        if (debt.status === 'Pagado') return sendJson(res, 400, { success: false, message: 'Esta obligación ya fue pagada previamente.' });
        if (debt.status === 'Rechazado' || debt.approvalStatus === 'rejected') return sendJson(res, 403, { success: false, message: 'Obligación rechazada por el Administrador.' });
        if (debt.approvalStatus === 'pending_review') return sendJson(res, 403, { success: false, message: 'Obligación en revisión por el Administrador.' });
        if (debt.managerAssumed) return sendJson(res, 403, { success: false, message: 'Esta deuda fue asumida directamente por Gerencia General.' });
        if (!String(debt.category || '').toLowerCase().includes('proveedor')) {
          return sendJson(res, 403, {
            success: false,
            message: 'El pago directo vía Mercado Pago solo está permitido para deudas de la categoría "Proveedores". Para servicios (agua, luz, internet) u otros gastos, registra el pago adjuntando su voucher.'
          });
        }

        const cfg = readConfig();
        const mpCfg = cfg.mpSettings || {};
        if (!mpCfg.accessToken) {
          return sendJson(res, 400, {
            success: false,
            message: 'Mercado Pago aún no está configurado. El Administrador debe pegar el Access Token (TEST-...) en "Config. Admin / Medios".'
          });
        }

        const providerBankRaw = String(body.providerBank || debt.providerBank || '').trim().substring(0, 60);
        const providerAccountRaw = String(body.providerAccount || debt.providerAccount || '').trim().substring(0, 80);
        const accCheck = validatePeruvianBankAccount(providerAccountRaw, providerBankRaw);
        if (!accCheck.valid) {
          return sendJson(res, 400, { success: false, message: accCheck.message });
        }

        if (body.updatedAmount !== undefined && debt.isRecurring) {
          const ua = Number(body.updatedAmount);
          if (!isNaN(ua) && isFinite(ua) && ua >= 0.10 && ua <= 1000000) {
            debt.amount = Math.round(ua * 100) / 100;
          }
        }

        const payerEmail = String(body.email || mpCfg.defaultPayerEmail || 'test_user@testuser.com').trim();
        const baseUrl = getRequestBaseUrl(req, cfg);

        try {
          const pref = await createMercadoPagoPreference({
            accessToken: mpCfg.accessToken,
            env: mpCfg.env,
            debt,
            payerEmail,
            baseUrl,
            currency: mpCfg.currency || 'PEN'
          });

          debts[index].pendingMp = {
            preferenceId: pref.preferenceId,
            paidBy: body.paidBy || 'Ana Torres (Asistente Contable)',
            providerBank: accCheck.detectedBank || providerBankRaw,
            providerAccount: accCheck.normalized,
            notes: String(body.notes || '').trim().substring(0, 250),
            createdAt: new Date().toISOString()
          };
          writeDebts(debts);

          return sendJson(res, 200, {
            success: true,
            env: pref.env,
            preferenceId: pref.preferenceId,
            checkoutUrl: pref.checkoutUrl,
            message: 'Preferencia creada en Mercado Pago. Redirigiendo a Checkout Pro...'
          });
        } catch (mpErr) {
          return sendJson(res, 502, {
            success: false,
            message: `Error al conectar con Mercado Pago: ${mpErr.message}`
          });
        }
      }

      // GET /api/mercadopago/return (Retorno del navegador desde Checkout Pro)
      if (pathname === '/api/mercadopago/return' && method === 'GET') {
        const paymentId = query.payment_id || query.collection_id || '';
        const debtId = query.debtId || query.external_reference || '';
        const resultHint = query.result || query.status || '';
        let redirectParams = new URLSearchParams({ mpStatus: resultHint || 'failure', debtId });

        if (paymentId && /^\d+$/.test(String(paymentId))) {
          try {
            const finalRes = await finalizeMercadoPagoPayment(paymentId, debtId);
            redirectParams = new URLSearchParams({
              mpStatus: finalRes.mpStatus || 'pending',
              debtId: finalRes.debt?.id || debtId,
              mpPaymentId: finalRes.paymentId || String(paymentId),
              mpBrand: finalRes.methodBrand || 'Mercado Pago'
            });
          } catch (err) {
            redirectParams = new URLSearchParams({
              mpStatus: 'error',
              debtId,
              mpMsg: err.message.substring(0, 140)
            });
          }
        }

        res.writeHead(302, { Location: `/?${redirectParams.toString()}` });
        return res.end();
      }

      // POST /api/mercadopago/webhook (Notificación IPN/Webhook asíncrona de Mercado Pago)
      if (pathname === '/api/mercadopago/webhook' && method === 'POST') {
        const body = await parseBody(req).catch(() => ({}));
        const paymentId = body?.data?.id || query['data.id'] || query.id || '';
        if (paymentId && /^\d+$/.test(String(paymentId))) {
          try {
            await finalizeMercadoPagoPayment(paymentId);
          } catch (err) {
            console.error('Mercado Pago webhook warning:', err.message);
          }
        }
        return sendJson(res, 200, { received: true });
      }

      // =========================================================================
      // MEDIOS DE PAGO CONFIGURADOS POR EL ADMINISTRADOR (BILLETERAS Y TARJETAS)
      // =========================================================================
      if (pathname === '/api/payment-methods' && method === 'GET') {
        const cfg = readConfig();
        let list = cfg.paymentMethods || [];
        if (query.activeOnly === 'true') {
          list = list.filter(pm => pm.active !== false);
        }
        return sendJson(res, 200, { success: true, data: list });
      }

      if (pathname === '/api/payment-methods' && method === 'POST') {
        const body = await parseBody(req);
        const kind = 'card';
        const brand = String(body.brand || 'Visa').trim();
        const label = String(body.label || '').trim();
        const rawIdentifier = String(body.identifier || '').trim();
        const holder = String(body.holder || '').trim();
        const balance = parseFloat(body.balance);

        if (!brand || label.length < 2 || rawIdentifier.length < 4) {
          return sendJson(res, 400, {
            success: false,
            message: 'Marca, alias de la tarjeta (mín. 2 caracteres) y número/últimos 4 dígitos son obligatorios.'
          });
        }

        const digits = rawIdentifier.replace(/\D/g, '');
        let finalBrand = brand;
        if (digits.length >= 13 && digits.length <= 19) {
          if (!isValidLuhn(digits)) {
            return sendJson(res, 400, {
              success: false,
              message: 'El número de tarjeta ingresado no supera la validación Luhn. Verifica los dígitos o ingresa los últimos 4 dígitos.'
            });
          }
          const detected = detectCardBrand(digits);
          if (detected) finalBrand = detected;
        }
        const last4 = digits.length >= 4 ? digits.slice(-4) : rawIdentifier.slice(-4);
        const identifier = `**** **** **** ${last4}`;
        const expiry = String(body.expiry || '12/29').trim().substring(0, 7);
        const expCheck = isCardExpiryActive(expiry);
        if (!expCheck.valid) {
          return sendJson(res, 400, { success: false, message: expCheck.message });
        }
        const cardType = body.cardType === 'Crédito' ? 'Crédito' : 'Débito';

        const cfg = readConfig();
        const newPm = {
          id: `pm-card-${Date.now()}`,
          kind,
          brand: finalBrand.substring(0, 40),
          cardType,
          label: label.substring(0, 60),
          identifier,
          expiry,
          holder: (holder || cfg.ownerName).substring(0, 80),
          balance: (!isNaN(balance) && balance >= 0) ? Math.round(balance * 100) / 100 : 10000.00,
          active: true
        };
        cfg.paymentMethods = cfg.paymentMethods || [];
        cfg.paymentMethods.push(newPm);
        writeConfig(cfg);
        if (digits.length >= 13 && digits.length <= 19) {
          const sec = readLocalSecrets();
          sec.cardVault = (sec.cardVault && typeof sec.cardVault === 'object') ? sec.cardVault : {};
          sec.cardVault[newPm.id] = { cardNumber: digits, expiry, holder: newPm.holder };
          writeLocalSecrets(sec);
        }
        return sendJson(res, 201, { success: true, message: 'Tarjeta corporativa configurada correctamente.', data: newPm });
      }

      const pmMatch = pathname.match(/^\/api\/payment-methods\/([^/]+)$/);
      if (pmMatch && method === 'PUT') {
        const pmId = decodeURIComponent(pmMatch[1]);
        const body = await parseBody(req);
        const cfg = readConfig();
        const idx = (cfg.paymentMethods || []).findIndex(p => p.id === pmId);
        if (idx === -1) return sendJson(res, 404, { success: false, message: 'Medio de pago no encontrado.' });
        if (body.active !== undefined) cfg.paymentMethods[idx].active = !!body.active;
        if (body.label) cfg.paymentMethods[idx].label = String(body.label).trim().substring(0, 60);
        if (body.balance !== undefined) {
          const b = parseFloat(body.balance);
          if (!isNaN(b) && b >= 0) cfg.paymentMethods[idx].balance = Math.round(b * 100) / 100;
        }
        writeConfig(cfg);
        return sendJson(res, 200, { success: true, message: 'Medio de pago actualizado.', data: cfg.paymentMethods[idx] });
      }

      if (pmMatch && method === 'DELETE') {
        const pmId = decodeURIComponent(pmMatch[1]);
        const cfg = readConfig();
        const before = (cfg.paymentMethods || []).length;
        cfg.paymentMethods = (cfg.paymentMethods || []).filter(p => p.id !== pmId);
        if (cfg.paymentMethods.length === before) {
          return sendJson(res, 404, { success: false, message: 'Medio de pago no encontrado.' });
        }
        writeConfig(cfg);
        const sec = readLocalSecrets();
        if (sec.cardVault && sec.cardVault[pmId]) {
          delete sec.cardVault[pmId];
          writeLocalSecrets(sec);
        }
        return sendJson(res, 200, { success: true, message: 'Medio de pago eliminado.' });
      }

      // =========================================================================
      // NOTIFICACIONES DE DISPOSITIVO: DEUDAS QUE VENCEN HOY + WEB PUSH (VAPID)
      // =========================================================================
      if (pathname === '/api/debts/due-today' && method === 'GET') {
        const debts = readDebts();
        const { limaDate } = getSystemDateStrings();
        const allPending = debts.filter(d =>
          d.status === 'Pendiente' &&
          d.approvalStatus !== 'rejected'
        );
        const dueToday = allPending.filter(d => d.dueDate === limaDate);
        const overdue = allPending.filter(d => d.dueDate && d.dueDate < limaDate);
        const upcoming = allPending.filter(d => d.dueDate && d.dueDate > limaDate);
        const urgent = [...overdue, ...dueToday];
        return sendJson(res, 200, {
          success: true,
          today: limaDate,
          count: dueToday.length,
          data: dueToday,
          overdueCount: overdue.length,
          overdue,
          urgentCount: urgent.length,
          urgent,
          upcomingCount: upcoming.length,
          pendingCount: allPending.length,
          allPending
        });
      }

      if (pathname === '/api/push/vapid-public-key' && method === 'GET') {
        const vapid = getOrCreateVapidKeys();
        const subs = readPushSubscriptions();
        return sendJson(res, 200, {
          success: true,
          publicKey: vapid.publicKey,
          subscriberCount: subs.length
        });
      }

      if (pathname === '/api/push/subscribe' && method === 'POST') {
        const body = await parseBody(req);
        const sub = body.subscription || body;
        if (!sub || typeof sub.endpoint !== 'string' || !sub.endpoint.startsWith('https://') || !sub.keys?.p256dh || !sub.keys?.auth) {
          return sendJson(res, 400, {
            success: false,
            message: 'Suscripción Web Push inválida (se requiere endpoint HTTPS y llaves p256dh/auth).'
          });
        }
        const subs = readPushSubscriptions();
        const existingIdx = subs.findIndex(s => s.endpoint === sub.endpoint);
        const record = {
          endpoint: sub.endpoint,
          keys: {
            p256dh: String(sub.keys.p256dh),
            auth: String(sub.keys.auth)
          },
          userRole: String(body.userRole || 'gerente').slice(0, 30),
          createdAt: existingIdx >= 0 ? subs[existingIdx].createdAt : new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          lastNotifiedKey: existingIdx >= 0 ? (subs[existingIdx].lastNotifiedKey || '') : ''
        };
        if (existingIdx >= 0) {
          subs[existingIdx] = record;
        } else {
          subs.push(record);
        }
        writePushSubscriptions(subs);
        return sendJson(res, 201, {
          success: true,
          subscriberCount: subs.length,
          message: 'Dispositivo suscrito a notificaciones Web Push nativas de Windows (funciona incluso con la pestaña cerrada).'
        });
      }

      if (pathname === '/api/push/unsubscribe' && method === 'POST') {
        const body = await parseBody(req);
        const endpoint = String(body.endpoint || '').trim();
        if (!endpoint) {
          return sendJson(res, 400, { success: false, message: 'endpoint requerido.' });
        }
        const subs = readPushSubscriptions().filter(s => s.endpoint !== endpoint);
        writePushSubscriptions(subs);
        return sendJson(res, 200, { success: true, subscriberCount: subs.length, message: 'Suscripción eliminada.' });
      }

      if (pathname === '/api/push/send-due-today' && method === 'POST') {
        const body = await parseBody(req);
        const delaySeconds = Math.min(60, Math.max(0, parseInt(body.delaySeconds || 0, 10) || 0));
        const force = body.force !== false;
        const subs = readPushSubscriptions();
        if (subs.length === 0) {
          return sendJson(res, 400, {
            success: false,
            message: 'No hay ningún dispositivo suscrito todavía. Primero activa "Alertas Dispositivo" para suscribir tu PC/Windows.'
          });
        }
        if (delaySeconds > 0) {
          const timer = setTimeout(() => {
            dispatchDueTodayWebPush({ force: true }).catch(() => {});
          }, delaySeconds * 1000);
          if (typeof timer.unref === 'function') timer.unref();
          return sendJson(res, 200, {
            success: true,
            scheduled: true,
            delaySeconds,
            subscriberCount: subs.length,
            message: `Alerta Push programada en ${delaySeconds} segundos. ¡Cierra la pestaña o minimiza el navegador ahora y verás llegar la notificación nativa en Windows!`
          });
        }
        const result = await dispatchDueTodayWebPush({ force });
        return sendJson(res, 200, {
          success: true,
          ...result,
          message: result.sent > 0
            ? `Notificación Web Push enviada a ${result.sent} dispositivo(s) (${result.dueCount} deuda(s) vencen hoy).`
            : `No se pudo entregar el Push (${result.failed} fallo(s), ${result.pruned} expirada(s)). Vuelve a activar las alertas.`
        });
      }

      // =========================================================================
      // ANALÍTICA ANUAL (ÚLTIMOS 12 MESES) PARA GRÁFICO DINÁMICO DEL ADMINISTRADOR
      // Sumas exactas en centavos (sin redondeo) + filtros dinámicos (estado/categoría)
      // =========================================================================
      if (pathname === '/api/analytics/yearly' && method === 'GET') {
        const sumExactCents = (arr) => arr.reduce((acc, d) => acc + Math.round((Number(d.amount) || 0) * 100), 0);
        const allValidDebts = readDebts().filter(d => d.status !== 'Rechazado');
        const { limaDate } = getSystemDateStrings();
        const endMonth = (query.endMonth && /^\d{4}-\d{2}$/.test(query.endMonth))
          ? query.endMonth
          : limaDate.substring(0, 7);
        const statusFilter = String(query.status || 'all').toLowerCase();
        const categoryFilter = String(query.category || 'all').trim();

        const [endY, endM] = endMonth.split('-').map(Number);
        const SHORT_MONTHS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Set', 'Oct', 'Nov', 'Dic'];
        const windowMonths = [];
        for (let offset = -11; offset <= 0; offset++) {
          let y = endY;
          let m = endM + offset;
          while (m < 1) { m += 12; y--; }
          while (m > 12) { m -= 12; y++; }
          windowMonths.push({ y, m, ym: `${y}-${String(m).padStart(2, '0')}` });
        }
        const windowSet = new Set(windowMonths.map(x => x.ym));
        const windowDebtsAll = allValidDebts.filter(d => d.dueDate && windowSet.has(d.dueDate.substring(0, 7)));
        const categories = [...new Set(windowDebtsAll.map(d => d.category || 'Otros'))].sort((a, b) => a.localeCompare(b, 'es'));

        const filteredDebts = windowDebtsAll.filter(d => {
          if (categoryFilter && categoryFilter !== 'all' && (d.category || 'Otros') !== categoryFilter) {
            return false;
          }
          if (statusFilter === 'paid') return d.status === 'Pagado';
          if (statusFilter === 'pending') return d.status !== 'Pagado';
          if (statusFilter === 'overdue') return d.status !== 'Pagado' && d.dueDate < limaDate;
          return true;
        });

        let grandTotalCents = 0;
        let grandPaidCents = 0;
        let grandPendingCents = 0;
        let grandOverdueCents = 0;
        let grandCount = 0;

        const months = windowMonths.map(({ y, m, ym }) => {
          const mDebts = filteredDebts.filter(d => d.dueDate && d.dueDate.substring(0, 7) === ym);
          const paidList = mDebts.filter(d => d.status === 'Pagado');
          const pendingList = mDebts.filter(d => d.status !== 'Pagado');
          const overdueList = pendingList.filter(d => d.dueDate < limaDate);
          const onTimePendingList = pendingList.filter(d => d.dueDate >= limaDate);

          const paidCents = sumExactCents(paidList);
          const pendingCents = sumExactCents(pendingList);
          const overdueCents = sumExactCents(overdueList);
          const onTimePendingCents = sumExactCents(onTimePendingList);
          const totalCents = paidCents + pendingCents;

          grandTotalCents += totalCents;
          grandPaidCents += paidCents;
          grandPendingCents += pendingCents;
          grandOverdueCents += overdueCents;
          grandCount += mDebts.length;

          return {
            month: ym,
            shortLabel: `${SHORT_MONTHS[m - 1]} ${String(y).slice(-2)}`,
            fullLabel: formatMonthLabel(ym),
            totalAmount: totalCents / 100,
            paidAmount: paidCents / 100,
            pendingAmount: pendingCents / 100,
            overdueAmount: overdueCents / 100,
            onTimePendingAmount: onTimePendingCents / 100,
            totalCount: mDebts.length,
            paidCount: paidList.length,
            pendingCount: pendingList.length,
            overdueCount: overdueList.length
          };
        });

        const grandTotal = grandTotalCents / 100;
        const grandPaid = grandPaidCents / 100;
        const grandPending = grandPendingCents / 100;
        const grandOverdue = grandOverdueCents / 100;
        const maxMonthAmount = Math.max(1, ...months.map(x => x.totalAmount));

        return sendJson(res, 200, {
          success: true,
          endMonth,
          today: limaDate,
          filters: { status: statusFilter, category: categoryFilter },
          categories,
          summary: { grandTotal, grandPaid, grandPending, grandOverdue, totalCount: grandCount, maxMonthAmount },
          months
        });
      }

      // =========================================================================
      // REPORTE MENSUAL (ÚNICO LUGAR DONDE SE VEN DEUDAS PAGADAS + DESCARGA/ENVÍO PDF)
      // =========================================================================
      if (pathname === '/api/reports/monthly' && method === 'GET') {
        const sumExactCents = (arr) => arr.reduce((acc, d) => acc + Math.round((Number(d.amount) || 0) * 100), 0);
        const debts = readDebts();
        const { limaDate } = getSystemDateStrings();
        const monthQuery = (query.month && /^\d{4}-\d{2}$/.test(query.month))
          ? query.month
          : limaDate.substring(0, 7);
        const statusFilter = String(query.status || 'all').toLowerCase();
        const categoryFilter = String(query.category || 'all').trim();

        const monthDebts = debts
          .filter(d => {
            if (d.status === 'Rechazado' || !d.dueDate || d.dueDate.substring(0, 7) !== monthQuery) return false;
            if (categoryFilter && categoryFilter !== 'all' && (d.category || 'Otros') !== categoryFilter) return false;
            if (statusFilter === 'paid') return d.status === 'Pagado';
            if (statusFilter === 'pending') return d.status !== 'Pagado';
            if (statusFilter === 'overdue') return d.status !== 'Pagado' && d.dueDate < limaDate;
            return true;
          })
          .sort((a, b) => new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime());

        const paidDebts = monthDebts.filter(d => d.status === 'Pagado');
        const pendingDebts = monthDebts.filter(d => d.status !== 'Pagado');
        const overdueDebts = pendingDebts.filter(d => d.dueDate < limaDate);
        const totalPaidCents = sumExactCents(paidDebts);
        const totalPendingCents = sumExactCents(pendingDebts);
        const totalOverdueCents = sumExactCents(overdueDebts);
        const totalPaid = totalPaidCents / 100;
        const totalPending = totalPendingCents / 100;
        const totalOverdue = totalOverdueCents / 100;

        return sendJson(res, 200, {
          success: true,
          today: limaDate,
          month: monthQuery,
          monthLabel: formatMonthLabel(monthQuery),
          summary: {
            totalPaid,
            totalPending,
            totalOverdue,
            totalMonth: (totalPaidCents + totalPendingCents) / 100,
            paidCount: paidDebts.length,
            pendingCount: pendingDebts.length,
            overdueCount: overdueDebts.length,
            totalCount: monthDebts.length
          },
          paidDebts,
          pendingDebts,
          allDebts: monthDebts
        });
      }

      if (pathname === '/api/reports/monthly/pdf' && method === 'GET') {
        const debts = readDebts();
        const cfg = readConfig();
        const { limaDate } = getSystemDateStrings();
        const monthQuery = (query.month && /^\d{4}-\d{2}$/.test(query.month))
          ? query.month
          : limaDate.substring(0, 7);

        const monthDebts = debts
          .filter(d => d.status !== 'Rechazado' && d.dueDate && d.dueDate.substring(0, 7) === monthQuery)
          .sort((a, b) => new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime());

        const pdfBuffer = generateMonthlyReportPdf(monthQuery, monthDebts, cfg, limaDate);
        const fileName = `Reporte_Mensual_${monthQuery}.pdf`;

        res.writeHead(200, {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="${fileName}"`,
          'Content-Length': pdfBuffer.length,
          'Cache-Control': 'no-cache'
        });
        return res.end(pdfBuffer);
      }

      if (pathname === '/api/reports/monthly/email' && method === 'POST') {
        const body = await parseBody(req);
        const cfg = readConfig();
        const { limaDate } = getSystemDateStrings();
        const monthQuery = (body.month && /^\d{4}-\d{2}$/.test(body.month))
          ? body.month
          : limaDate.substring(0, 7);
        const recipient = String(body.email || cfg.emailSettings?.defaultRecipient || '').trim();

        if (!recipient || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
          return sendJson(res, 400, { success: false, message: 'Ingrese un correo electrónico válido para enviar el reporte PDF.' });
        }

        const debts = readDebts();
        const monthDebts = debts
          .filter(d => d.status !== 'Rechazado' && d.dueDate && d.dueDate.substring(0, 7) === monthQuery)
          .sort((a, b) => new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime());

        const paidDebts = monthDebts.filter(d => d.status === 'Pagado');
        const pendingDebts = monthDebts.filter(d => d.status !== 'Pagado');
        const totalPaid = Math.round(paidDebts.reduce((s, d) => s + (Number(d.amount) || 0), 0) * 100) / 100;
        const totalPending = Math.round(pendingDebts.reduce((s, d) => s + (Number(d.amount) || 0), 0) * 100) / 100;
        const summary = {
          totalPaid,
          totalPending,
          totalMonth: Math.round((totalPaid + totalPending) * 100) / 100,
          paidCount: paidDebts.length,
          pendingCount: pendingDebts.length
        };

        const pdfBuffer = generateMonthlyReportPdf(monthQuery, monthDebts, cfg, limaDate);
        const fileName = `Reporte_Mensual_${monthQuery}.pdf`;
        const reportFilePath = path.join(REPORTS_DIR, fileName);
        fs.writeFileSync(reportFilePath, pdfBuffer);
        const pdfUrl = `/uploads/reports/${fileName}`;

        let mailResult;
        try {
          mailResult = await sendMonthlyReportEmail({
            to: recipient,
            month: monthQuery,
            pdfBuffer,
            pdfFileName: fileName,
            summary,
            config: cfg
          });
        } catch (mailErr) {
          return sendJson(res, 502, {
            success: false,
            message: `Error al enviar el correo a ${recipient}: ${mailErr.message}`,
            pdfUrl
          });
        }

        // Registrar historial de reportes enviados
        try {
          const hist = fs.existsSync(SENT_EMAILS_FILE) ? JSON.parse(fs.readFileSync(SENT_EMAILS_FILE, 'utf8')) : [];
          hist.unshift({
            id: `MAIL-${Date.now()}`,
            to: recipient,
            month: monthQuery,
            pdfFileName: fileName,
            pdfUrl,
            mode: mailResult.mode,
            delivered: !!mailResult.delivered,
            sentAt: new Date().toISOString()
          });
          fs.writeFileSync(SENT_EMAILS_FILE, JSON.stringify(hist.slice(0, 50), null, 2), 'utf8');
        } catch {}

        return sendJson(res, 200, {
          success: true,
          delivered: !!mailResult.delivered,
          mode: mailResult.mode,
          recipient,
          month: monthQuery,
          pdfUrl,
          fileName,
          message: mailResult.delivered
            ? `Reporte mensual (${formatMonthLabel(monthQuery)}) en formato PDF enviado exitosamente a ${recipient}.`
            : `Reporte PDF generado para ${recipient}. ${mailResult.message}`
        });
      }

      // =========================================================================
      // UTILIDADES DE PRUEBA PARA EXPOSICIÓN (CARGAR DEMO 12 MESES / LIMPIAR)
      // =========================================================================
      if (pathname === '/api/debts/clear-all' && method === 'POST') {
        writeDebts([]);
        return sendJson(res, 200, { success: true, message: 'Todos los registros de deudas fueron limpiados.' });
      }

      if (pathname === '/api/debts/seed-demo' && method === 'POST') {
        const cfg = readConfig();
        const { limaDate } = getSystemDateStrings();
        const [curY, curM] = limaDate.split('-').map(Number);
        const loc = cfg.locations[0] || { id: 'loc-1', name: 'Sede Principal' };
        const pmCard1 = (cfg.paymentMethods || [])[0] || DEFAULT_CONFIG.paymentMethods[0];
        const pmCard2 = (cfg.paymentMethods || [])[1] || pmCard1;

        const demoDebts = [];
        const providersPool = [
          { provider: 'Distribuidora Andina S.A.C.', category: 'Proveedores', concept: 'Suministro de insumos y mercadería', base: 1450 },
          { provider: 'Enel Distribución Perú', category: 'Servicios Básicos', concept: 'Energía eléctrica oficina principal', base: 890 },
          { provider: 'Sedapal S.A.', category: 'Servicios Básicos', concept: 'Servicio de agua potable', base: 340 },
          { provider: 'Inmobiliaria Los Sauces S.A.C.', category: 'Alquiler', concept: 'Alquiler mensual de oficina', base: 3200 },
          { provider: 'Proveedor Tecnológico Lima S.A.C.', category: 'Proveedores', concept: 'Equipos y soporte de red', base: 1120 },
          { provider: 'Movistar Empresas', category: 'Telecomunicaciones', concept: 'Fibra óptica corporativa', base: 520 }
        ];

        // Generar historial realista de los últimos 11 meses (mayoría pagados + 2 impagos de meses pasados para demostrar arrastre)
        for (let offset = -11; offset <= -1; offset++) {
          let y = curY;
          let m = curM + offset;
          while (m < 1) { m += 12; y--; }
          const ym = `${y}-${String(m).padStart(2, '0')}`;

          const p1 = providersPool[Math.abs(offset) % providersPool.length];
          const p2 = providersPool[(Math.abs(offset) + 2) % providersPool.length];
          const amt1 = Math.round((p1.base + (Math.abs(offset) * 45)) * 100) / 100;
          const amt2 = Math.round((p2.base + (Math.abs(offset) * 30)) * 100) / 100;

          // Deuda pagada del mes
          demoDebts.push({
            id: `PAY-${ym.replace('-', '')}-001`,
            receiptCode: `F001-${ym.replace('-', '')}1`,
            provider: p1.provider,
            concept: p1.concept,
            category: p1.category,
            locationId: loc.id,
            locationName: loc.name,
            amount: amt1,
            currency: 'PEN',
            dueDate: `${ym}-12`,
            priority: 'Alta',
            status: 'Pagado',
            approvalStatus: 'approved',
            approvalNote: '',
            isRecurring: p1.category === 'Servicios Básicos' || p1.category === 'Alquiler',
            recurringCategory: p1.category,
            assignedTo: 'Asistente',
            managerAssumed: false,
            managerAssumptionReason: '',
            receipts: [],
            payment: {
              paidDate: `${ym}-11T10:30`,
              paidBy: 'Ana Torres (Asistente Contable)',
              method: p1.category === 'Proveedores' ? 'Tarjeta' : 'Transferencia',
              directPayment: p1.category === 'Proveedores',
              directMethodLabel: p1.category === 'Proveedores' ? `${pmCard1.brand} (${pmCard1.label})` : undefined,
              transactionRef: `OP-${ym.replace('-', '')}-01`,
              reviewStatus: 'approved',
              proofFile: null,
              cashControl: null,
              notes: 'Liquidado puntualmente.'
            },
            createdAt: `${ym}-02`
          });

          // En el mes anterior (-1) y hace 2 meses (-2), dejar 1 deuda SIN PAGAR para demostrar que aparece arrastrada en el mes actual
          const leaveUnpaid = (offset === -1 || offset === -2);
          demoDebts.push({
            id: `PAY-${ym.replace('-', '')}-002`,
            receiptCode: `F002-${ym.replace('-', '')}2`,
            provider: p2.provider,
            concept: leaveUnpaid ? `${p2.concept} (Pendiente de mes anterior)` : p2.concept,
            category: p2.category,
            locationId: loc.id,
            locationName: loc.name,
            amount: amt2,
            currency: 'PEN',
            dueDate: `${ym}-22`,
            priority: leaveUnpaid ? 'Alta' : 'Media',
            status: leaveUnpaid ? 'Pendiente' : 'Pagado',
            approvalStatus: 'approved',
            approvalNote: '',
            isRecurring: false,
            recurringCategory: null,
            assignedTo: 'Asistente',
            managerAssumed: false,
            managerAssumptionReason: '',
            receipts: [],
            payment: leaveUnpaid ? null : {
              paidDate: `${ym}-21T15:10`,
              paidBy: 'Ana Torres (Asistente Contable)',
              method: p2.category === 'Proveedores' ? 'Tarjeta' : 'Transferencia',
              directPayment: p2.category === 'Proveedores',
              directMethodLabel: p2.category === 'Proveedores' ? `${pmCard2.brand} (${pmCard2.label})` : undefined,
              transactionRef: `OP-${ym.replace('-', '')}-02`,
              reviewStatus: 'approved',
              proofFile: null,
              cashControl: null,
              notes: 'Pago registrado.'
            },
            createdAt: `${ym}-05`
          });
        }

        // Mes actual:
        // 1. Deuda de PROVEEDOR que vence HOY (para probar notificación en dispositivo + pago directo con billetera/tarjeta!)
        const curYm = limaDate.substring(0, 7);
        demoDebts.push({
          id: `PAY-${curYm.replace('-', '')}-001`,
          receiptCode: `F001-HOY-01`,
          provider: 'Distribuidora Comercial Lima S.A.C.',
          providerBank: 'BCP (Banco de Crédito del Perú)',
          providerAccount: '002-191-000458912045-81',
          concept: 'Reposición de stock de insumos (Vence HOY - Pago Directo con Tarjeta)',
          category: 'Proveedores',
          locationId: loc.id,
          locationName: loc.name,
          amount: 1250.00,
          currency: 'PEN',
          dueDate: limaDate,
          priority: 'Alta',
          status: 'Pendiente',
          approvalStatus: 'approved',
          approvalNote: '',
          isRecurring: false,
          recurringCategory: null,
          assignedTo: 'Asistente',
          managerAssumed: false,
          managerAssumptionReason: '',
          receipts: [],
          payment: null,
          createdAt: limaDate
        });

        // 2. Deuda de servicio básico pendiente en el mes actual
        const futureDay = Math.min(28, Number(limaDate.slice(8, 10)) + 5);
        demoDebts.push({
          id: `PAY-${curYm.replace('-', '')}-002`,
          receiptCode: `REC-LUZ-${curYm.replace('-', '')}`,
          provider: 'Enel Distribución Perú',
          concept: 'Consumo eléctrico mensual oficina central',
          category: 'Servicios Básicos',
          locationId: loc.id,
          locationName: loc.name,
          amount: 780.00,
          currency: 'PEN',
          dueDate: `${curYm}-${String(futureDay).padStart(2, '0')}`,
          priority: 'Media',
          status: 'Pendiente',
          approvalStatus: 'approved',
          approvalNote: '',
          isRecurring: true,
          recurringCategory: 'Luz',
          assignedTo: 'Asistente',
          managerAssumed: false,
          managerAssumptionReason: '',
          receipts: [],
          payment: null,
          createdAt: limaDate
        });

        // 3. Una deuda YA PAGADA en el mes actual (NO debe verse en el tablero, SÍ en el Reporte Mensual PDF!)
        demoDebts.push({
          id: `PAY-${curYm.replace('-', '')}-003`,
          receiptCode: `F003-PAG-01`,
          provider: 'Inmobiliaria Los Sauces S.A.C.',
          concept: 'Alquiler mensual sede principal (Ya pagada - visible solo en Reporte Mensual)',
          category: 'Alquiler',
          locationId: loc.id,
          locationName: loc.name,
          amount: 3200.00,
          currency: 'PEN',
          dueDate: `${curYm}-05`,
          priority: 'Alta',
          status: 'Pagado',
          approvalStatus: 'approved',
          approvalNote: '',
          isRecurring: true,
          recurringCategory: 'Alquiler',
          assignedTo: 'Asistente',
          managerAssumed: false,
          managerAssumptionReason: '',
          receipts: [],
          payment: {
            paidDate: `${curYm}-04T11:00`,
            paidBy: 'Ana Torres (Asistente Contable)',
            method: 'Transferencia',
            transactionRef: `OP-${curYm.replace('-', '')}-99`,
            reviewStatus: 'approved',
            proofFile: null,
            cashControl: null,
            notes: 'Alquiler cancelado dentro del plazo.'
          },
          createdAt: `${curYm}-01`
        });

        writeDebts(demoDebts);
        dispatchDueTodayWebPush({ force: true }).catch(() => {});
        return sendJson(res, 200, {
          success: true,
          count: demoDebts.length,
          message: `Se cargaron ${demoDebts.length} registros de prueba (últimos 12 meses, deudas arrastradas, deuda que vence hoy y deuda pagada en reporte).`
        });
      }

      // GET /api/debts
      // - ?view=active (por defecto en tablero): SOLO deudas NO pagadas del mes actual + meses anteriores NO pagadas (nunca pagadas)
      // - ?month=YYYY-MM&includePaid=true: todas las deudas de ese mes (usado por Reporte Mensual y Drill-Down Nivel 2)
      // - ?month=YYYY-MM: deudas de ese mes (si excludePaid=true, solo no pagadas)
      if (pathname === '/api/debts' && method === 'GET') {
        const debts = readDebts();
        const { limaDate } = getSystemDateStrings();
        const currentLimaMonth = limaDate.substring(0, 7);

        let filtered = debts;
        if (query.view === 'active') {
          const refMonth = (query.month && /^\d{4}-\d{2}$/.test(query.month)) ? query.month : currentLimaMonth;
          filtered = debts
            .filter(d => {
              if (d.status === 'Pagado') return false; // Las pagadas NO se ven fuera del Reporte Mensual
              const debtMonth = d.dueDate ? d.dueDate.substring(0, 7) : '';
              if (!debtMonth) return false;
              // Si se consulta el mes actual (o anterior): mostrar no pagadas del mes + no pagadas de meses anteriores
              if (refMonth <= currentLimaMonth) {
                return debtMonth <= refMonth;
              }
              // Si navega a un mes futuro: mostrar solo las no pagadas de ese mes futuro
              return debtMonth === refMonth;
            })
            .map(d => {
              const debtMonth = d.dueDate ? d.dueDate.substring(0, 7) : '';
              return {
                ...d,
                isCarriedOver: debtMonth < refMonth,
                originMonth: debtMonth
              };
            });
        } else if (query.all !== 'true') {
          const monthQuery = query.month || currentLimaMonth;
          if (!/^\d{4}-\d{2}$/.test(monthQuery)) {
            return sendJson(res, 400, { success: false, message: 'Parámetro month inválido. Use formato AAAA-MM.' });
          }
          filtered = debts.filter(d => {
            const debtMonth = d.dueDate ? d.dueDate.substring(0, 7) : '';
            if (debtMonth !== monthQuery) return false;
            if (query.excludePaid === 'true' && d.status === 'Pagado') return false;
            return true;
          });
        }

        // Sort by dueDate ascending (earliest first)
        filtered.sort((a, b) => new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime());

        return sendJson(res, 200, { success: true, count: filtered.length, data: filtered });
      }

      // GET /api/stats
      if (pathname === '/api/stats' && method === 'GET') {
        const debts = readDebts();
        const { limaDate } = getSystemDateStrings();
        const monthQuery = query.month || limaDate.substring(0, 7);
        if (!/^\d{4}-\d{2}$/.test(monthQuery)) {
          return sendJson(res, 400, { success: false, message: 'Parámetro month inválido. Use formato AAAA-MM.' });
        }

        const monthDebts = debts.filter(d => {
          return d.dueDate && d.dueDate.substring(0, 7) === monthQuery;
        });

        let totalPaid = 0;
        let totalPending = 0;
        let totalCashPaid = 0;
        let totalBankPaid = 0;
        let urgentCount = 0; // Rojo
        let soonCount = 0;   // Naranja
        let managerAssumedCount = 0;

        const today = new Date(limaDate + 'T00:00:00');
        today.setHours(0, 0, 0, 0);

        monthDebts.forEach(d => {
          if (d.status === 'Rechazado') return;
          const amt = Number(d.amount) || 0;
          if (d.status === 'Pagado') {
            totalPaid += amt;
            if (d.payment?.method === 'Efectivo') {
              totalCashPaid += amt;
            } else {
              totalBankPaid += amt;
            }
          } else {
            totalPending += amt;

            // Date difference calculation
            const dueDate = new Date(d.dueDate + 'T00:00:00');
            const diffTime = dueDate.getTime() - today.getTime();
            const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

            if (diffDays <= 1) {
              urgentCount++;
            } else if (diffDays <= 14) {
              soonCount++;
            }
          }

          if (d.managerAssumed) {
            managerAssumedCount++;
          }
        });

        return sendJson(res, 200, {
          success: true,
          month: monthQuery,
          summary: {
            totalPaid,
            totalPending,
            totalMonth: totalPaid + totalPending,
            totalCashPaid,
            totalBankPaid,
            urgentCount,
            soonCount,
            managerAssumedCount,
            totalCount: monthDebts.length,
            paidCount: monthDebts.filter(d => d.status === 'Pagado').length,
            pendingCount: monthDebts.filter(d => d.status === 'Pendiente').length
          }
        });
      }

      // POST /api/debts (Crear nueva tarea de pago - Asistente)
      if (pathname === '/api/debts' && method === 'POST') {
        const body = await parseBody(req);
        if (!body.provider || body.amount === undefined || !body.dueDate) {
          return sendJson(res, 400, { success: false, message: 'Proveedor, código de recibo, importe y fecha de vencimiento son obligatorios.' });
        }

        const provider = String(body.provider).trim();
        if (provider.length < 3 || provider.length > 100) {
          return sendJson(res, 400, { success: false, message: 'El nombre del proveedor debe tener entre 3 y 100 caracteres.' });
        }
        if (!/^[a-zA-Z0-9áéíóúÁÉÍÓÚñÑüÜ\s\.,&'\-\(\)]+$/.test(provider) || !/[a-zA-Z0-9áéíóúÁÉÍÓÚñÑüÜ]/.test(provider)) {
          return sendJson(res, 400, { success: false, message: 'El nombre del proveedor contiene caracteres no permitidos.' });
        }

        // REQUISITO OBLIGATORIO: Código de Recibo / Factura o Boleta
        const codeCheck = validateCodeField(body.receiptCode, 3, 40, 'El código de recibo / factura');
        if (!codeCheck.valid) {
          return sendJson(res, 400, { success: false, message: codeCheck.message });
        }
        const receiptCode = codeCheck.value;

        const amount = parseFloat(body.amount);
        if (isNaN(amount) || !isFinite(amount) || amount < 0.10 || amount > 1000000.00) {
          return sendJson(res, 400, { success: false, message: 'El importe debe ser un número válido entre S/ 0.10 y S/ 1,000,000.00.' });
        }

        const concept = body.concept ? String(body.concept).trim().substring(0, 200) : 'Pago programado';
        const recurringCategory = body.recurringCategory ? String(body.recurringCategory).trim().substring(0, 60) : null;

        if (!isValidCalendarDate(String(body.dueDate))) {
          return sendJson(res, 400, {
            success: false,
            message: 'Fecha de vencimiento no válida. Debe ser una fecha real en formato AAAA-MM-DD entre 2020 y 2035.'
          });
        }

        // Validar cuenta bancaria / CCI del proveedor si se proporcionó
        const accCheck = validatePeruvianBankAccount(body.providerAccount, body.providerBank);
        if (!accCheck.valid) {
          return sendJson(res, 400, { success: false, message: accCheck.message });
        }

        // Permitir omitir boleta/factura cuando el usuario activa explícitamente "Modo Rápido" (skipReceipt: true)
        const skipReceipt = body.skipReceipt === true && (!body.receipts || !Array.isArray(body.receipts) || body.receipts.length === 0);
        let firstReceipt = null;
        let fileCheck = null;
        if (!skipReceipt) {
          if (!body.receipts || !Array.isArray(body.receipts) || body.receipts.length === 0) {
            return sendJson(res, 400, {
              success: false,
              message: 'Requisito obligatorio: Debe adjuntar la factura, boleta o recibo contable (PDF o Imagen) o activar "Omitir boleta (Rápido)".'
            });
          }
          firstReceipt = body.receipts[0];
          fileCheck = validateUploadedFileObject(firstReceipt, 'El archivo de la factura o recibo');
          if (!fileCheck.valid) {
            return sendJson(res, 400, { success: false, message: fileCheck.message });
          }
        }

        const debts = readDebts();
        const cfg = readConfig();

        // Validar local autorizado (si se envía; por defecto el primer local configurado)
        let selectedLocation = cfg.locations[0];
        if (body.locationId) {
          const foundLoc = cfg.locations.find(l => l.id === body.locationId);
          if (!foundLoc) {
            return sendJson(res, 400, {
              success: false,
              message: 'El local o sede seleccionado no figura en los locales autorizados del titular.'
            });
          }
          selectedLocation = foundLoc;
        }

        // CAPA 1: Código de recibo único en todo el sistema (todos los meses)
        const dupCode = findDuplicateReference(debts, receiptCode);
        if (dupCode) {
          return sendJson(res, 409, {
            success: false,
            message: `Código de recibo duplicado: El código '${receiptCode}' ya fue registrado (${dupCode.source}) en la deuda '${dupCode.debtId}' (${dupCode.provider}, vencimiento ${dupCode.dueDate}). No se puede volver a crear un pago con el mismo código de recibo.`
          });
        }

        let receiptQrHash = null;
        let receiptHash = null;
        let receiptVisualSig = null;
        let receiptAspectRatio = null;
        let receiptTrimmedSig = null;
        let receiptTrimmedAspect = null;
        let combinedText = '';
        let receiptTextHash = null;
        let docFields = {};
        let rInsp = { isAlienDocument: false, needsManagerReview: false, ownershipStatus: 'omitted', belongsToCompany: true, alienIdentifiers: [] };

        if (!skipReceipt && firstReceipt && fileCheck) {
          // CAPA 2: Código QR único (boletas/facturas electrónicas SUNAT o vouchers con QR)
          receiptQrHash = normalizeQrHash(firstReceipt.qrData);
          if (receiptQrHash) {
            const dupQr = findDuplicateQr(debts, receiptQrHash);
            if (dupQr) {
              return sendJson(res, 409, {
                success: false,
                message: `Código QR duplicado rechazado: Este comprobante tiene el mismo código QR que '${dupQr.fileName}' de la deuda '${dupQr.debtId}' (${dupQr.provider}). Aunque sea una foto o captura nueva, corresponde a un recibo ya registrado.`
              });
            }
          }

          // CAPA 3: Hash SHA-256 binario real
          receiptHash = fileCheck.fileHash;
          const receiptBuf = fileCheck.buffer;
          const dupHash = findDuplicateHash(debts, receiptHash);
          if (dupHash) {
            return sendJson(res, 409, {
              success: false,
              message: `Archivo duplicado rechazado: Este comprobante (Hash SHA-256: ${receiptHash.substring(0, 16)}...) ya fue registrado previamente en la deuda '${dupHash.debtId}' (${dupHash.provider}). Aunque tenga diferente nombre, el contenido binario es exactamente el mismo.`
            });
          }

          // CAPA 4: Doble huella visual perceptual (completa + auto-recortada) para Imágenes Y Página 1 de PDFs
          if (firstReceipt.visualSignature) {
            if (!parseVisualSignature(firstReceipt.visualSignature)) {
              return sendJson(res, 400, { success: false, message: 'Huella visual de imagen inválida.' });
            }
            receiptVisualSig = firstReceipt.visualSignature;
            receiptAspectRatio = typeof firstReceipt.aspectRatio === 'number' ? firstReceipt.aspectRatio : null;
          }
          if (firstReceipt.trimmedVisualSignature) {
            if (!parseVisualSignature(firstReceipt.trimmedVisualSignature)) {
              return sendJson(res, 400, { success: false, message: 'Huella visual recortada inválida.' });
            }
            receiptTrimmedSig = firstReceipt.trimmedVisualSignature;
            receiptTrimmedAspect = typeof firstReceipt.trimmedAspectRatio === 'number' ? firstReceipt.trimmedAspectRatio : null;
          }
          // Extraer texto y campos reales ANTES de comparar huella visual (evita falsos positivos en recibos distintos con la misma plantilla)
          const serverPdfText = fileCheck.isPdf ? extractPdfText(receiptBuf, false) : '';
          const serverPdfLines = fileCheck.isPdf ? extractPdfText(receiptBuf, true) : '';
          const clientExtractedText = typeof firstReceipt.extractedText === 'string' ? firstReceipt.extractedText.trim() : '';
          combinedText = [serverPdfText, clientExtractedText].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
          const combinedMultilineText = [serverPdfLines, clientExtractedText].filter(Boolean).join('\n').trim();
          receiptTextHash = computePdfTextHash(combinedText);
          docFields = extractInvoiceFieldsFromText(combinedMultilineText, cfg);

          if (receiptVisualSig || receiptTrimmedSig) {
            const dupVisual = findDuplicateVisual(
              debts,
              receiptVisualSig,
              receiptAspectRatio,
              { contentContext: { extractedText: combinedText, extractedFields: docFields } },
              receiptTrimmedSig,
              receiptTrimmedAspect
            );
            if (dupVisual) {
              return sendJson(res, 409, {
                success: false,
                message: `Comprobante visualmente duplicado rechazado (similitud ${dupVisual.similarity}%): Esta misma imagen o documento ya fue registrado en la deuda '${dupVisual.debtId}' (${dupVisual.provider}, archivo '${dupVisual.fileName}'). No se permite reutilizarlo convirtiéndolo de formato ni con capturas de pantalla.`
              });
            }
          }

          // CAPA 5: Texto extraído (PDF backend + PDF.js/OCR cliente) -> exacto + similitud difusa >= 85%
          if (receiptTextHash || normalizeTextForMatch(combinedText).length >= 30) {
            const dupText = findDuplicatePdfText(debts, receiptTextHash, null, combinedText);
            if (dupText) {
              const label = dupText.matchKind === 'text-fuzzy'
                ? `Documento casi idéntico rechazado (similitud textual ${dupText.similarity}%)`
                : 'Documento duplicado rechazado (mismo contenido textual)';
              return sendJson(res, 409, {
                success: false,
                message: `${label}: El contenido coincide con '${dupText.fileName}' de la deuda '${dupText.debtId}' (${dupText.provider}). No se permite subir PDFs similares ni capturas del mismo recibo.`
              });
            }
          }

          // CAPA 5B: Validación de datos reales extraídos de la boleta/factura (bloquea reutilización aunque cambien lo escrito)
          if (docFields.receiptCode) {
            const dupDocCode = findDuplicateReference(debts, docFields.receiptCode);
            if (dupDocCode) {
              return sendJson(res, 409, {
                success: false,
                message: `Boleta duplicada rechazada: El comprobante adjunto pertenece al código '${docFields.receiptCode}', el cual ya fue registrado anteriormente en '${dupDocCode.debtId}' (${dupDocCode.provider} por ${dupDocCode.currency} ${Number(dupDocCode.amount || 0).toFixed(2)}, estado: ${dupDocCode.status}). No se puede volver a subir la misma boleta.`
              });
            }
          }
          if (docFields.provider && docFields.amount && docFields.dueDate) {
            const dupDocData = findAccountingDuplicate(debts, {
              provider: docFields.provider,
              amount: docFields.amount,
              dueDate: docFields.dueDate,
              locationId: selectedLocation.id,
              isRecurring: !!body.isRecurring,
              recurringCategory,
              category: body.category || 'Otros'
            });
            if (dupDocData) {
              return sendJson(res, 409, {
                success: false,
                message: `Boleta duplicada rechazada: Esta boleta ya fue subida anteriormente con los mismos datos (${dupDocData.reason}).`
              });
            }
          }

          // VALIDACIÓN DE TITULARIDAD (Titular configurable + Opción B: ilegibles pasan a revisión de Gerencia)
          rInsp = inspectDocumentBelonging(combinedText, provider, amount, cfg);
          if (rInsp.isAlienDocument) {
            const alienWho = rInsp.alienIdentifiers.length > 0 ? ` (${rInsp.alienIdentifiers.join(', ')})` : '';
            return sendJson(res, 400, {
              success: false,
              message: `Comprobante ajeno rechazado: Este recibo no pertenece al titular autorizado ${cfg.ownerName}${cfg.ownerDocument ? ' (' + cfg.ownerDocument + ')' : ''}${alienWho}. No se permite registrar recibos de otras personas en el sistema.`
            });
          }
        }

        // CAPA 6: Regla contable anti-duplicado (mismo proveedor+monto+fecha ±3d o mismo local+servicio recurrente en el mes)
        if (!skipReceipt) {
          const accDup = findAccountingDuplicate(debts, {
            provider,
            amount,
            dueDate: body.dueDate,
            locationId: selectedLocation.id,
            isRecurring: !!body.isRecurring,
            recurringCategory,
            category: body.category || 'Otros'
          });
          if (accDup) {
            return sendJson(res, 409, {
              success: false,
              message: `Posible registro duplicado bloqueado: ${accDup.reason}`
            });
          }
        }

        const needsReview = skipReceipt ? false : rInsp.needsManagerReview;
        const { limaDate } = getSystemDateStrings();
        const newId = generateDebtId(debts, body.dueDate);

        const receiptsToSave = skipReceipt ? [] : (Array.isArray(body.receipts) ? body.receipts : []).map((r, i) => {
          if (i === 0) {
            const cleanR = { ...r };
            delete cleanR.dataUrl;
            delete cleanR.qrData;
            return {
              ...cleanR,
              url: r.url || r.dataUrl,
              type: r.type || fileCheck.detectedMime,
              receiptCode,
              extractedReceiptCode: docFields.receiptCode || undefined,
              fileHash: receiptHash,
              qrHash: receiptQrHash || undefined,
              visualSignature: receiptVisualSig || undefined,
              aspectRatio: receiptAspectRatio || undefined,
              trimmedVisualSignature: receiptTrimmedSig || undefined,
              trimmedAspectRatio: receiptTrimmedAspect || undefined,
              textHash: receiptTextHash || undefined,
              extractedText: combinedText ? combinedText.substring(0, 4000) : undefined,
              ownershipStatus: rInsp.ownershipStatus,
              verifiedBelongs: rInsp.belongsToCompany,
              recipientCompany: cfg.ownerName,
              recipientRuc: cfg.ownerDocument || ''
            };
          }
          return r;
        });

        const newDebt = {
          id: newId,
          receiptCode: receiptCode,
          provider: provider,
          providerBank: accCheck.detectedBank || String(body.providerBank || '').trim().substring(0, 60),
          providerAccount: accCheck.normalized,
          concept: concept,
          category: body.category || 'Otros',
          locationId: selectedLocation.id,
          locationName: selectedLocation.name,
          amount: Math.round(amount * 100) / 100,
          currency: (body.currency === 'USD' ? 'USD' : 'PEN'),
          dueDate: body.dueDate,
          priority: ['Alta', 'Media', 'Baja'].includes(body.priority) ? body.priority : 'Media',
          status: 'Pendiente',
          approvalStatus: needsReview ? 'pending_review' : 'approved',
          approvalNote: needsReview
            ? 'Documento con texto poco legible: titular no verificado automáticamente. Pendiente de aprobación de Gerencia.'
            : '',
          reviewedBy: needsReview ? '' : (skipReceipt ? 'Registro Rápido (Sin boleta)' : 'Auditoría Automática'),
          reviewedAt: needsReview ? '' : limaDate,
          receiptOmitted: skipReceipt,
          isRecurring: !!body.isRecurring,
          recurringCategory: recurringCategory,
          assignedTo: 'Asistente',
          managerAssumed: false,
          managerAssumptionReason: '',
          receipts: receiptsToSave,
          payment: null,
          createdAt: limaDate
        };

        debts.push(newDebt);
        writeDebts(debts);

        // Si la nueva deuda vence HOY o ya está atrasada (<= hoy), disparar Web Push nativo a todos los dispositivos suscritos
        if (newDebt.dueDate && newDebt.dueDate <= limaDate) {
          dispatchDueTodayWebPush({ force: true }).catch(() => {});
        }

        return sendJson(res, 201, {
          success: true,
          needsManagerReview: needsReview,
          message: needsReview
            ? 'Tarea registrada en estado "En revisión por Gerencia" porque no se pudo leer el titular del recibo. El Gerente deberá aprobarla antes de poder pagarla.'
            : (skipReceipt
                ? 'Tarea de pago creada en Modo Rápido (sin boleta adjunta).'
                : 'Tarea de pago creada exitosamente y titular verificado.'),
          data: newDebt
        });
      }

      // PUT /api/debts/:id/review (Opción B: Gerente aprueba o rechaza un recibo/comprobante pendiente de revisión)
      const reviewMatch = pathname.match(/^\/api\/debts\/([^/]+)\/review$/);
      if (reviewMatch && method === 'PUT') {
        const debtId = decodeURIComponent(reviewMatch[1]);
        const body = await parseBody(req);
        const decision = body.decision;
        const target = body.target === 'payment' ? 'payment' : 'debt';
        const note = String(body.note || '').trim().substring(0, 300);

        if (decision !== 'approve' && decision !== 'reject') {
          return sendJson(res, 400, { success: false, message: 'Decisión inválida. Use "approve" o "reject".' });
        }
        if (decision === 'reject' && note.length < 5) {
          return sendJson(res, 400, { success: false, message: 'Debe indicar el motivo del rechazo (mínimo 5 caracteres).' });
        }

        const debts = readDebts();
        const index = debts.findIndex(d => d.id === debtId);
        if (index === -1) {
          return sendJson(res, 404, { success: false, message: 'Deuda no encontrada.' });
        }

        const cfg = readConfig();
        const mgrLabel = `${cfg.managerName || 'Carlos Mendoza'} (Gerente General)`;
        const { limaDate } = getSystemDateStrings();

        if (target === 'payment') {
          if (debts[index].status !== 'Pagado' || !debts[index].payment) {
            return sendJson(res, 400, { success: false, message: 'Esta obligación no tiene un comprobante de pago en revisión.' });
          }
          if (decision === 'approve') {
            debts[index].payment.reviewStatus = 'approved';
            debts[index].payment.reviewNote = note || 'Comprobante de pago aprobado por Gerencia General.';
            debts[index].payment.reviewedBy = mgrLabel;
            debts[index].payment.reviewedAt = limaDate;
            writeDebts(debts);
            return sendJson(res, 200, { success: true, message: 'Comprobante de pago aprobado por Gerencia.', data: debts[index] });
          } else {
            debts[index].status = 'Pendiente';
            debts[index].payment = null;
            debts[index].lastRejectedPaymentNote = `Comprobante rechazado por Gerencia (${limaDate}): ${note}`;
            writeDebts(debts);
            return sendJson(res, 200, { success: true, message: 'Comprobante rechazado. La deuda volvió a Pendiente para cargar un comprobante válido.', data: debts[index] });
          }
        } else {
          if (debts[index].status === 'Pagado') {
            return sendJson(res, 400, { success: false, message: 'Esta deuda ya fue pagada.' });
          }
          if (decision === 'approve') {
            debts[index].approvalStatus = 'approved';
            debts[index].approvalNote = note || 'Recibo verificado y aprobado manualmente por Gerencia General.';
            debts[index].reviewedBy = mgrLabel;
            debts[index].reviewedAt = limaDate;
            if (debts[index].status === 'Rechazado') debts[index].status = 'Pendiente';
            writeDebts(debts);
            return sendJson(res, 200, { success: true, message: 'Obligación aprobada por Gerencia. El Asistente ya puede ejecutar el pago.', data: debts[index] });
          } else {
            debts[index].approvalStatus = 'rejected';
            debts[index].status = 'Rechazado';
            debts[index].approvalNote = note;
            debts[index].reviewedBy = mgrLabel;
            debts[index].reviewedAt = limaDate;
            writeDebts(debts);
            return sendJson(res, 200, { success: true, message: 'Obligación rechazada por Gerencia. No podrá ser pagada.', data: debts[index] });
          }
        }
      }

      // PUT /api/debts/:id/pay-direct (Pago Directo desde el Sistema con Billetera Digital o Tarjeta configurada por Administrador)
      const payDirectMatch = pathname.match(/^\/api\/debts\/([^/]+)\/pay-direct$/);
      if (payDirectMatch && method === 'PUT') {
        const debtId = decodeURIComponent(payDirectMatch[1]);
        const body = await parseBody(req);

        const debts = readDebts();
        const index = debts.findIndex(d => d.id === debtId);
        if (index === -1) {
          return sendJson(res, 404, { success: false, message: 'Deuda no encontrada.' });
        }
        const debt = debts[index];

        if (debt.status === 'Pagado') {
          return sendJson(res, 400, { success: false, message: 'Esta obligación ya fue pagada previamente.' });
        }
        if (debt.status === 'Rechazado' || debt.approvalStatus === 'rejected') {
          return sendJson(res, 403, { success: false, message: 'Esta obligación fue rechazada por el Administrador y no puede pagarse.' });
        }
        if (debt.approvalStatus === 'pending_review') {
          return sendJson(res, 403, { success: false, message: 'Esta obligación está en revisión por el Administrador. Debe aprobarse antes de pagarla.' });
        }
        if (debt.managerAssumed) {
          return sendJson(res, 403, { success: false, message: 'Esta deuda fue asumida directamente por Gerencia General.' });
        }
        if (!String(debt.category || '').toLowerCase().includes('proveedor')) {
          return sendJson(res, 403, {
            success: false,
            message: 'El pago directo desde el sistema solo está permitido para deudas de la categoría "Proveedores". Para servicios (agua, luz, internet) u otros gastos, marca el pago adjuntando su voucher.'
          });
        }

        const cfg = readConfig();
        const pmIndex = body.paymentMethodId
          ? (cfg.paymentMethods || []).findIndex(p => p.id === body.paymentMethodId && p.active !== false)
          : (cfg.paymentMethods || []).findIndex(p => p.active !== false);
        if (pmIndex === -1) {
          return sendJson(res, 400, {
            success: false,
            message: 'Debe existir una tarjeta activa previamente configurada por el Administrador.'
          });
        }
        const pm = cfg.paymentMethods[pmIndex];

        // Validación de CVV solo si se envía explícitamente (modo 1-clic usa la tarjeta ya preautorizada por Gerencia; nunca se almacena)
        if (body.securityCode !== undefined) {
          const secCode = String(body.securityCode || '').replace(/\s+/g, '');
          if (!/^\d{3,4}$/.test(secCode)) {
            return sendJson(res, 400, {
              success: false,
              message: 'El código de seguridad CVV debe tener 3 o 4 dígitos.'
            });
          }
        }

        if (body.updatedAmount !== undefined) {
          const ua = Number(body.updatedAmount);
          if (isNaN(ua) || !isFinite(ua) || ua < 0.10 || ua > 1000000) {
            return sendJson(res, 400, { success: false, message: 'El importe actualizado debe estar entre S/ 0.10 y S/ 1,000,000.00.' });
          }
          const roundedUa = Math.round(ua * 100) / 100;
          if (!debt.isRecurring && Math.abs(roundedUa - Number(debt.amount)) > 0.001) {
            return sendJson(res, 400, { success: false, message: 'Solo se permite modificar el importe al pagar en obligaciones recurrentes.' });
          }
          debt.amount = roundedUa;
        }

        const payAmount = Number(debt.amount) || 0;
        if (typeof pm.balance === 'number' && pm.balance < payAmount) {
          return sendJson(res, 400, {
            success: false,
            message: `Saldo insuficiente en ${pm.label} (disponible: S/ ${pm.balance.toFixed(2)}, requerido: S/ ${payAmount.toFixed(2)}).`
          });
        }

        const { limaDate } = getSystemDateStrings();
        const paidDate = body.paidDate ? String(body.paidDate) : `${limaDate}T12:00`;
        const pDateOnly = paidDate.split('T')[0];
        if (!isValidCalendarDate(pDateOnly)) {
          return sendJson(res, 400, { success: false, message: 'Fecha de pago inválida.' });
        }

        const providerBankRaw = String(body.providerBank || debt.providerBank || '').trim().substring(0, 60);
        const providerAccountRaw = String(body.providerAccount || debt.providerAccount || '').trim().substring(0, 80);
        const accCheck = validatePeruvianBankAccount(providerAccountRaw, providerBankRaw);
        if (!accCheck.valid) {
          return sendJson(res, 400, { success: false, message: accCheck.message });
        }
        const providerBank = accCheck.detectedBank || providerBankRaw;
        const providerAccount = accCheck.normalized;
        const providerDestInfo = [providerBank, providerAccount].filter(Boolean).join(' - ');
        if (providerBank) debts[index].providerBank = providerBank;
        if (providerAccount) debts[index].providerAccount = providerAccount;

        // Generar código único de autorización y comprobante PDF automático
        const transactionRef = `DIR-CRD-${Date.now().toString().slice(-6)}-${Math.floor(10 + Math.random() * 89)}`;
        const voucherPdfBuf = generateDirectPaymentVoucherPdf(debt, pm, transactionRef, paidDate, cfg, providerDestInfo);
        const voucherHash = computeSha256(voucherPdfBuf);
        const voucherFileName = `Comprobante_Directo_${debt.id}_${Date.now()}.pdf`;
        const voucherPath = path.join(UPLOADS_DIR, voucherFileName);
        fs.writeFileSync(voucherPath, voucherPdfBuf);
        const voucherUrl = `/uploads/${voucherFileName}`;

        // Descontar saldo disponible de la tarjeta configurada
        if (typeof pm.balance === 'number') {
          cfg.paymentMethods[pmIndex].balance = Math.max(0, Math.round((pm.balance - payAmount) * 100) / 100);
          writeConfig(cfg);
        }

        const notes = String(body.notes || '').trim().substring(0, 250);

        debts[index].status = 'Pagado';
        debts[index].lastRejectedPaymentNote = '';
        debts[index].payment = {
          paidDate,
          paidBy: body.paidBy || 'Ana Torres (Asistente Contable)',
          method: 'Tarjeta',
          directPayment: true,
          paymentMethodId: pm.id,
          directMethodLabel: `${pm.brand} ${pm.cardType || 'Débito'} - ${pm.label} (${pm.identifier})`,
          providerBank,
          providerAccount: providerDestInfo || providerAccount,
          transactionRef,
          reviewStatus: 'approved',
          reviewNote: 'Pago directo con tarjeta autorizado y conciliado desde el sistema.',
          proofFile: {
            name: voucherFileName,
            type: 'application/pdf',
            url: voucherUrl,
            size: `${Math.max(1, Math.round(voucherPdfBuf.length / 1024))} KB`,
            fileHash: voucherHash,
            ownershipStatus: 'verified',
            verifiedBelongs: true,
            recipientCompany: cfg.ownerName,
            recipientRuc: cfg.ownerDocument || ''
          },
          cashControl: null,
          notes: notes || `Pago directo autorizado con tarjeta ${pm.label}.`
        };

        writeDebts(debts);
        return sendJson(res, 200, {
          success: true,
          message: `Pago con tarjeta de S/ ${payAmount.toFixed(2)} autorizado en ${pm.label} (${transactionRef}). Comprobante PDF generado automáticamente.`,
          remainingBalance: cfg.paymentMethods[pmIndex].balance,
          voucherUrl,
          data: debts[index]
        });
      }

      // PUT /api/debts/:id/pay (Marcar como Pagado adjuntando Voucher o en Modo Rápido sin comprobante)
      const payMatch = pathname.match(/^\/api\/debts\/([^/]+)\/pay$/);
      if (payMatch && method === 'PUT') {
        const debtId = decodeURIComponent(payMatch[1]);
        const body = await parseBody(req);

        // Permitir omitir comprobante solo cuando se envía skipProof: true explícitamente (Modo Pago Rápido)
        const skipProof = body.skipProof === true && !body.proofFile;
        let proofCheck = null;
        if (!skipProof) {
          proofCheck = validateUploadedFileObject(body.proofFile, 'El comprobante de pago');
          if (!proofCheck.valid) {
            return sendJson(res, 400, { success: false, message: proofCheck.message });
          }
        }

        // Fecha calendario válida (sin restricciones artificiales para permitir datos de prueba)
        const { limaDate } = getSystemDateStrings();
        const pDateOnly = body.paidDate ? String(body.paidDate).split('T')[0] : limaDate;
        if (!isValidCalendarDate(pDateOnly)) {
          return sendJson(res, 400, {
            success: false,
            message: 'Fecha de pago no válida. Use una fecha real en formato AAAA-MM-DD (entre 2020 y 2035).'
          });
        }

        const debts = readDebts();
        const index = debts.findIndex(d => d.id === debtId);
        if (index === -1) {
          return sendJson(res, 404, { success: false, message: 'Deuda no encontrada.' });
        }

        if (debts[index].status === 'Pagado') {
          return sendJson(res, 400, { success: false, message: 'Esta obligación ya fue pagada previamente y no puede volver a liquidarse.' });
        }

        if (debts[index].status === 'Rechazado' || debts[index].approvalStatus === 'rejected') {
          return sendJson(res, 403, { success: false, message: 'Esta obligación fue rechazada por Gerencia General y no puede ser pagada.' });
        }

        if (debts[index].approvalStatus === 'pending_review') {
          return sendJson(res, 403, { success: false, message: 'Esta obligación está en revisión por Gerencia General (documento poco legible). Debe ser aprobada por el Gerente antes de poder pagarse.' });
        }

        if (debts[index].managerAssumed) {
          return sendJson(res, 403, { success: false, message: 'Esta deuda fue asumida directamente por Gerencia General y está bloqueada para pago operativo.' });
        }

        const cfg = readConfig();

        if (body.method !== 'Efectivo' && body.method !== 'Transferencia') {
          return sendJson(res, 400, { success: false, message: 'Método de pago inválido. Debe ser Transferencia o Efectivo.' });
        }
        const methodType = body.method;

        // Cash payment control & Transaction Ref determination
        let cashControl = null;
        let transactionRef = '';
        if (methodType === 'Efectivo') {
          const rawCashRef = (skipProof && !String(body.cashVoucherNumber || '').trim())
            ? `RAP-EF-${Date.now().toString().slice(-6)}-${Math.floor(10 + Math.random() * 89)}`
            : body.cashVoucherNumber;
          const voucherCheck = validateCodeField(rawCashRef, 3, 30, 'El código / N° de recibo de pago en efectivo');
          if (!voucherCheck.valid) {
            return sendJson(res, 400, { success: false, message: voucherCheck.message });
          }
          const voucher = voucherCheck.value;
          const custodian = String(body.cashCustodian || 'Caja Chica Administración').trim();
          if (custodian.length < 3 || custodian.length > 60) {
            return sendJson(res, 400, { success: false, message: 'El custodio de caja debe tener entre 3 y 60 caracteres.' });
          }
          const receivedBy = String(body.receivedBy || 'Personal de cobranza / Proveedor').trim().substring(0, 100);

          cashControl = {
            cashVoucherNumber: voucher,
            cashCustodian: custodian,
            receivedBy: receivedBy,
            cashNotes: skipProof ? 'Pago rápido en efectivo (comprobante omitido).' : 'Pago liquidado en efectivo con registro de recibo.'
          };
          transactionRef = voucher;
        } else {
          const rawTransRef = (skipProof && !String(body.transactionRef || '').trim())
            ? `RAP-OP-${Date.now().toString().slice(-6)}-${Math.floor(10 + Math.random() * 89)}`
            : body.transactionRef;
          const refCheck = validateCodeField(rawTransRef, 3, 50, 'El código / N° de operación bancaria');
          if (!refCheck.valid) {
            return sendJson(res, 400, { success: false, message: refCheck.message });
          }
          transactionRef = refCheck.value;
        }

        // VALIDACIÓN ESTRICTA: Número de referencia / código de recibo único en todo el sistema
        const dupRef = findDuplicateReference(debts, transactionRef, debtId);
        if (dupRef) {
          return sendJson(res, 409, {
            success: false,
            message: `Código / referencia duplicada: '${transactionRef}' ya fue registrado (${dupRef.source}) en la deuda '${dupRef.debtId}' (${dupRef.provider} por ${dupRef.currency} ${dupRef.amount}). No se permite registrar pagos con un código repetido.`
          });
        }

        let proofQrHash = null;
        let proofHash = null;
        let proofVisualSig = null;
        let proofAspectRatio = null;
        let proofTrimmedSig = null;
        let proofTrimmedAspect = null;
        let combinedProofText = '';
        let proofTextHash = null;
        let pInsp = { isAlienDocument: false, needsManagerReview: false, ownershipStatus: 'omitted', belongsToCompany: true, alienIdentifiers: [] };

        if (!skipProof && body.proofFile && proofCheck) {
          const payDupOpts = { excludeDebtId: debtId, includeOwnReceipts: true };

          // CAPA 2: Código QR único en comprobante de pago
          proofQrHash = normalizeQrHash(body.proofFile.qrData);
          if (proofQrHash) {
            const dupQr = findDuplicateQr(debts, proofQrHash, payDupOpts);
            if (dupQr) {
              return sendJson(res, 409, {
                success: false,
                message: `Comprobante con código QR duplicado rechazado: Este QR ya fue registrado (${dupQr.type}) en la deuda '${dupQr.debtId}' (${dupQr.provider}).`
              });
            }
          }

          // CAPA 3: Hash SHA-256 binario real (también impide reutilizar la factura inicial de la misma deuda)
          proofHash = proofCheck.fileHash;
          const proofBuf = proofCheck.buffer;
          const dupHash = findDuplicateHash(debts, proofHash, payDupOpts);
          if (dupHash) {
            return sendJson(res, 409, {
              success: false,
              message: `Comprobante de pago duplicado rechazado: Este archivo (Hash SHA-256: ${proofHash.substring(0, 16)}...) ya fue registrado previamente (${dupHash.type}) en la deuda '${dupHash.debtId}' (${dupHash.provider}). Aunque se le cambie de nombre, el contenido binario es idéntico.`
            });
          }

          // CAPA 4: Doble huella visual perceptual (completa + auto-recortada) para Imágenes y PDFs
          if (body.proofFile.visualSignature) {
            if (!parseVisualSignature(body.proofFile.visualSignature)) {
              return sendJson(res, 400, { success: false, message: 'Huella visual del comprobante inválida.' });
            }
            proofVisualSig = body.proofFile.visualSignature;
            proofAspectRatio = typeof body.proofFile.aspectRatio === 'number' ? body.proofFile.aspectRatio : null;
          }
          if (body.proofFile.trimmedVisualSignature) {
            if (!parseVisualSignature(body.proofFile.trimmedVisualSignature)) {
              return sendJson(res, 400, { success: false, message: 'Huella visual recortada del comprobante inválida.' });
            }
            proofTrimmedSig = body.proofFile.trimmedVisualSignature;
            proofTrimmedAspect = typeof body.proofFile.trimmedAspectRatio === 'number' ? body.proofFile.trimmedAspectRatio : null;
          }
          // Extraer texto y campos del voucher antes de comparar huella visual
          const serverProofPdfText = proofCheck.isPdf ? extractPdfText(proofBuf, false) : '';
          const serverProofPdfLines = proofCheck.isPdf ? extractPdfText(proofBuf, true) : '';
          const clientProofText = typeof body.proofFile.extractedText === 'string' ? body.proofFile.extractedText.trim() : '';
          combinedProofText = [serverProofPdfText, clientProofText].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
          const combinedProofMultiline = [serverProofPdfLines, clientProofText].filter(Boolean).join('\n').trim();
          proofTextHash = computePdfTextHash(combinedProofText);
          const proofFields = extractInvoiceFieldsFromText(combinedProofMultiline, cfg);

          if (proofVisualSig || proofTrimmedSig) {
            const dupVisual = findDuplicateVisual(
              debts,
              proofVisualSig,
              proofAspectRatio,
              { ...payDupOpts, contentContext: { extractedText: combinedProofText, extractedFields: proofFields } },
              proofTrimmedSig,
              proofTrimmedAspect
            );
            if (dupVisual) {
              return sendJson(res, 409, {
                success: false,
                message: `Comprobante visualmente duplicado rechazado (similitud ${dupVisual.similarity}%): Esta misma imagen o documento ya fue registrado previamente (${dupVisual.type}) en la deuda '${dupVisual.debtId}' (${dupVisual.provider}, archivo '${dupVisual.fileName}'). No se permite reutilizarlo convirtiéndolo de formato ni con capturas.`
              });
            }
          }

          // CAPA 5: Texto extraído (PDF backend + PDF.js/OCR cliente) -> exacto + similitud difusa >= 85%
          if (proofTextHash || normalizeTextForMatch(combinedProofText).length >= 30) {
            const dupText = findDuplicatePdfText(debts, proofTextHash, payDupOpts, combinedProofText);
            if (dupText) {
              const label = dupText.matchKind === 'text-fuzzy'
                ? `Comprobante casi idéntico rechazado (similitud textual ${dupText.similarity}%)`
                : 'Comprobante duplicado rechazado (mismo contenido textual)';
              return sendJson(res, 409, {
                success: false,
                message: `${label}: El contenido coincide con '${dupText.fileName}' (${dupText.type}) de la deuda '${dupText.debtId}' (${dupText.provider}).`
              });
            }
          }

          // VALIDACIÓN DE TITULARIDAD DEL COMPROBANTE DE PAGO (+ Opción B si es poco legible)
          pInsp = inspectDocumentBelonging(combinedProofText, debts[index].provider, debts[index].amount, cfg);
          if (pInsp.isAlienDocument) {
            const alienWho = pInsp.alienIdentifiers.length > 0 ? ` (${pInsp.alienIdentifiers.join(', ')})` : '';
            return sendJson(res, 400, {
              success: false,
              message: `Comprobante ajeno rechazado: Se detectó que no pertenece al titular autorizado ${cfg.ownerName}${cfg.ownerDocument ? ' (' + cfg.ownerDocument + ')' : ''}${alienWho}. No se puede liquidar un pago con un comprobante de otra persona.`
            });
          }
        }

        const proofNeedsReview = skipProof ? false : pInsp.needsManagerReview;

        const notes = String(body.notes || '').trim();
        if (notes.length > 250) {
          return sendJson(res, 400, { success: false, message: 'Las observaciones no pueden exceder 250 caracteres.' });
        }

        if (body.updatedAmount !== undefined) {
          const ua = Number(body.updatedAmount);
          if (isNaN(ua) || !isFinite(ua) || ua < 0.10 || ua > 1000000) {
            return sendJson(res, 400, { success: false, message: 'El importe actualizado debe estar entre S/ 0.10 y S/ 1,000,000.00.' });
          }
          const roundedUa = Math.round(ua * 100) / 100;
          if (!debts[index].isRecurring && Math.abs(roundedUa - Number(debts[index].amount)) > 0.001) {
            return sendJson(res, 400, { success: false, message: 'Solo se permite modificar el importe al pagar en obligaciones recurrentes variables.' });
          }
          debts[index].amount = roundedUa;
        }

        let savedProofFile = null;
        if (!skipProof && body.proofFile && proofCheck) {
          const cleanProof = { ...body.proofFile };
          delete cleanProof.dataUrl;
          delete cleanProof.qrData;
          savedProofFile = {
            ...cleanProof,
            url: body.proofFile.url || body.proofFile.dataUrl,
            type: body.proofFile.type || proofCheck.detectedMime,
            fileHash: proofHash,
            qrHash: proofQrHash || undefined,
            visualSignature: proofVisualSig || undefined,
            aspectRatio: proofAspectRatio || undefined,
            trimmedVisualSignature: proofTrimmedSig || undefined,
            trimmedAspectRatio: proofTrimmedAspect || undefined,
            textHash: proofTextHash || undefined,
            extractedText: combinedProofText ? combinedProofText.substring(0, 4000) : undefined,
            ownershipStatus: pInsp.ownershipStatus,
            verifiedBelongs: pInsp.belongsToCompany,
            recipientCompany: cfg.ownerName,
            recipientRuc: cfg.ownerDocument || ''
          };
        }

        debts[index].status = 'Pagado';
        debts[index].lastRejectedPaymentNote = '';
        debts[index].payment = {
          paidDate: body.paidDate || `${limaDate}T12:00`,
          paidBy: body.paidBy || 'Ana Torres (Asistente Contable)',
          method: methodType,
          transactionRef: transactionRef,
          skippedProof: skipProof,
          reviewStatus: proofNeedsReview ? 'pending_review' : 'approved',
          reviewNote: proofNeedsReview
            ? 'Comprobante con texto poco legible: pendiente de validación final de Gerencia.'
            : (skipProof ? 'Pago rápido registrado sin comprobante adjunto.' : ''),
          proofFile: savedProofFile,
          cashControl: cashControl,
          notes: notes
        };

        writeDebts(debts);
        return sendJson(res, 200, {
          success: true,
          needsManagerReview: proofNeedsReview,
          message: proofNeedsReview
            ? 'Pago registrado. Como el comprobante es poco legible, quedó marcado para validación de Gerencia.'
            : (skipProof
                ? 'Pago registrado en Modo Rápido (sin comprobante adjunto).'
                : 'Pago registrado y comprobante verificado.'),
          data: debts[index]
        });
      }

      // PUT /api/debts/:id/assume-manager (Excepción: Gerente asume el pago)
      const assumeMatch = pathname.match(/^\/api\/debts\/([^/]+)\/assume-manager$/);
      if (assumeMatch && method === 'PUT') {
        const debtId = decodeURIComponent(assumeMatch[1]);
        const body = await parseBody(req);

        const reason = (body.reason || '').trim();
        if (reason.length < 5 || reason.length > 300) {
          return sendJson(res, 400, {
            success: false,
            message: 'La justificación de gerencia debe tener entre 5 y 300 caracteres.'
          });
        }

        const debts = readDebts();
        const index = debts.findIndex(d => d.id === debtId);
        if (index === -1) {
          return sendJson(res, 404, { success: false, message: 'Deuda no encontrada.' });
        }

        if (debts[index].status === 'Pagado') {
          return sendJson(res, 400, { success: false, message: 'No se puede asumir una deuda que ya fue pagada.' });
        }

        debts[index].assignedTo = 'Gerente';
        debts[index].managerAssumed = true;
        debts[index].managerAssumptionReason = reason;

        writeDebts(debts);
        return sendJson(res, 200, {
          success: true,
          message: 'Pago asumido bajo supervisión directa de Gerencia.',
          data: debts[index]
        });
      }

      // PUT /api/debts/:id/amount (Alterar monto de servicio recurrente u obligación pendiente)
      const amountMatch = pathname.match(/^\/api\/debts\/([^/]+)\/amount$/);
      if (amountMatch && method === 'PUT') {
        const debtId = decodeURIComponent(amountMatch[1]);
        const body = await parseBody(req);
        const newAmount = Number(body.amount);
        if (isNaN(newAmount) || !isFinite(newAmount) || newAmount < 0.10 || newAmount > 1000000) {
          return sendJson(res, 400, {
            success: false,
            message: 'El importe debe ser un número válido entre S/ 0.10 y S/ 1,000,000.00.'
          });
        }
        const debts = readDebts();
        const index = debts.findIndex(d => d.id === debtId);
        if (index === -1) {
          return sendJson(res, 404, { success: false, message: 'Deuda no encontrada.' });
        }
        if (debts[index].status === 'Pagado') {
          return sendJson(res, 400, { success: false, message: 'No se puede alterar el importe de una deuda que ya fue pagada.' });
        }
        debts[index].amount = Math.round(newAmount * 100) / 100;
        writeDebts(debts);
        return sendJson(res, 200, {
          success: true,
          message: 'Importe actualizado exitosamente.',
          data: debts[index]
        });
      }

      // PUT /api/debts/:id (Editar campos del Post-it)
      const editDebtMatch = pathname.match(/^\/api\/debts\/([^/]+)$/);
      if (editDebtMatch && method === 'PUT') {
        const debtId = decodeURIComponent(editDebtMatch[1]);
        const body = await parseBody(req);
        const debts = readDebts();
        const index = debts.findIndex(d => d.id === debtId);
        if (index === -1) {
          return sendJson(res, 404, { success: false, message: 'Deuda no encontrada.' });
        }

        if (debts[index].status === 'Pagado') {
          return sendJson(res, 400, {
            success: false,
            message: 'No se puede editar una obligación que ya fue pagada y conciliada.'
          });
        }

        if (body.provider !== undefined) {
          const provider = String(body.provider).trim();
          if (provider.length < 3 || provider.length > 100) {
            return sendJson(res, 400, { success: false, message: 'El nombre del proveedor debe tener entre 3 y 100 caracteres.' });
          }
          if (!/^[a-zA-Z0-9áéíóúÁÉÍÓÚñÑüÜ\s\.,&'\-\(\)]+$/.test(provider) || !/[a-zA-Z0-9áéíóúÁÉÍÓÚñÑüÜ]/.test(provider)) {
            return sendJson(res, 400, { success: false, message: 'El nombre del proveedor contiene caracteres no permitidos.' });
          }
          debts[index].provider = provider;
        }

        if (body.receiptCode !== undefined) {
          const codeCheck = validateCodeField(body.receiptCode, 3, 40, 'El código de recibo / factura');
          if (!codeCheck.valid) {
            return sendJson(res, 400, { success: false, message: codeCheck.message });
          }
          const dupCode = findDuplicateReference(debts, codeCheck.value, debtId);
          if (dupCode) {
            return sendJson(res, 409, {
              success: false,
              message: `Código de recibo duplicado: '${codeCheck.value}' ya está registrado (${dupCode.source}) en la deuda '${dupCode.debtId}' (${dupCode.provider}).`
            });
          }
          debts[index].receiptCode = codeCheck.value;
          if (Array.isArray(debts[index].receipts) && debts[index].receipts[0]) {
            debts[index].receipts[0].receiptCode = codeCheck.value;
          }
        }

        if (body.concept !== undefined) {
          debts[index].concept = String(body.concept).trim().substring(0, 200) || 'Pago programado';
        }
        if (body.providerBank !== undefined || body.providerAccount !== undefined) {
          const nextBank = body.providerBank !== undefined ? String(body.providerBank).trim().substring(0, 60) : (debts[index].providerBank || '');
          const nextAcc = body.providerAccount !== undefined ? String(body.providerAccount).trim().substring(0, 80) : (debts[index].providerAccount || '');
          const editAccCheck = validatePeruvianBankAccount(nextAcc, nextBank);
          if (!editAccCheck.valid) {
            return sendJson(res, 400, { success: false, message: editAccCheck.message });
          }
          debts[index].providerBank = editAccCheck.detectedBank || nextBank;
          debts[index].providerAccount = editAccCheck.normalized;
        }
        if (body.category !== undefined) {
          debts[index].category = String(body.category).trim().substring(0, 60) || 'Otros';
        }
        if (body.locationId !== undefined) {
          const cfg = readConfig();
          const foundLoc = cfg.locations.find(l => l.id === body.locationId);
          if (!foundLoc) {
            return sendJson(res, 400, { success: false, message: 'Local o sede no autorizado.' });
          }
          debts[index].locationId = foundLoc.id;
          debts[index].locationName = foundLoc.name;
        }
        if (body.priority !== undefined) {
          if (!['Alta', 'Media', 'Baja'].includes(body.priority)) {
            return sendJson(res, 400, { success: false, message: 'Prioridad inválida. Debe ser Alta, Media o Baja.' });
          }
          debts[index].priority = body.priority;
        }
        if (body.amount !== undefined) {
          const amt = parseFloat(body.amount);
          if (isNaN(amt) || !isFinite(amt) || amt < 0.10 || amt > 1000000.00) {
            return sendJson(res, 400, { success: false, message: 'El importe debe ser un número válido entre S/ 0.10 y S/ 1,000,000.00.' });
          }
          debts[index].amount = Math.round(amt * 100) / 100;
        }
        if (body.dueDate !== undefined) {
          if (!isValidCalendarDate(String(body.dueDate))) {
            return sendJson(res, 400, { success: false, message: 'Fecha de vencimiento no válida. Use una fecha real AAAA-MM-DD entre 2020 y 2035.' });
          }
          debts[index].dueDate = body.dueDate;
        }

        writeDebts(debts);
        return sendJson(res, 200, {
          success: true,
          message: 'Post-it actualizado exitosamente.',
          data: debts[index]
        });
      }

      // POST /api/debts/recurring/generate (Generar pagos recurrentes para el mes siguiente)
      if (pathname === '/api/debts/recurring/generate' && method === 'POST') {
        const body = await parseBody(req);
        const targetMonth = body.targetMonth; // e.g. "2027-01"
        if (!targetMonth || !targetMonth.match(/^(\d{4})-(\d{2})$/)) {
          return sendJson(res, 400, { success: false, message: 'targetMonth (YYYY-MM) es inválido.' });
        }
        const [tYear, tMonth] = targetMonth.split('-').map(Number);
        if (tMonth < 1 || tMonth > 12) {
          return sendJson(res, 400, { success: false, message: 'Mes inválido en targetMonth.' });
        }
        const { limaDate } = getSystemDateStrings();
        const minAllowedMonth = limaDate.substring(0, 7);
        if (targetMonth < '2020-01' || targetMonth > '2035-12') {
          return sendJson(res, 400, { success: false, message: 'El mes para generación recurrente debe estar entre 2020-01 y 2035-12.' });
        }

        const customAmounts = (body.customAmounts && typeof body.customAmounts === 'object') ? body.customAmounts : {};

        const debts = readDebts();
        // Find existing recurring debts
        const recurringDebts = debts.filter(d => d.isRecurring);

        // Deduplicate templates by provider + concept/recurringCategory
        const templates = new Map();
        recurringDebts.forEach(d => {
          const key = d.provider + '|' + (d.recurringCategory || d.concept);
          if (!templates.has(key)) {
            templates.set(key, d);
          }
        });

        // Check which ones already exist in targetMonth
        const existingInTarget = debts.filter(d => d.dueDate && d.dueDate.startsWith(targetMonth));
        const lastDayOfTargetMonth = new Date(Date.UTC(tYear, tMonth, 0)).getUTCDate();
        const created = [];

        templates.forEach((template, key) => {
          const alreadyExists = existingInTarget.some(d =>
            d.provider === template.provider &&
            (d.recurringCategory === template.recurringCategory || d.concept === template.concept)
          );

          if (!alreadyExists) {
            // Determine valid day clamped to targetMonth's max days
            const origDayNum = template.dueDate ? parseInt(template.dueDate.substring(8, 10), 10) : 15;
            const clampedDay = String(Math.min(origDayNum || 15, lastDayOfTargetMonth)).padStart(2, '0');
            const newDueDate = `${targetMonth}-${clampedDay}`;
            const newId = generateDebtId([...debts, ...created], newDueDate);

            // Allow custom variable amount from client input (ej. luz, agua, internet)
            let itemAmount = template.amount;
            if (customAmounts[key] !== undefined) {
              const ca = Number(customAmounts[key]);
              if (!isNaN(ca) && isFinite(ca) && ca >= 0.10 && ca <= 1000000) {
                itemAmount = Math.round(ca * 100) / 100;
              }
            } else if (customAmounts[template.provider] !== undefined) {
              const ca = Number(customAmounts[template.provider]);
              if (!isNaN(ca) && isFinite(ca) && ca >= 0.10 && ca <= 1000000) {
                itemAmount = Math.round(ca * 100) / 100;
              }
            }

            const generatedDebt = {
              id: newId,
              receiptCode: '',
              provider: template.provider,
              concept: `${template.recurringCategory || template.concept} (Cuota recurrente)`,
              category: template.category,
              amount: itemAmount,
              currency: template.currency || 'PEN',
              dueDate: newDueDate,
              priority: template.priority || 'Alta',
              status: 'Pendiente',
              isRecurring: true,
              recurringCategory: template.recurringCategory,
              assignedTo: 'Asistente',
              managerAssumed: false,
              managerAssumptionReason: '',
              receipts: [],
              payment: null,
              createdAt: limaDate
            };
            created.push(generatedDebt);
          }
        });

        if (created.length > 0) {
          debts.push(...created);
          writeDebts(debts);
        }

        return sendJson(res, 200, {
          success: true,
          message: `Se generaron ${created.length} pagos recurrentes para ${targetMonth}.`,
          count: created.length,
          data: created
        });
      }

      // POST /api/inspect-document (Diagnóstico de autenticidad, pertenencia y duplicidad de archivo)
      if (pathname === '/api/inspect-document' && method === 'POST') {
        const body = await parseBody(req);
        if (!body.fileData) {
          return sendJson(res, 400, { success: false, message: 'fileData (base64) es requerido.' });
        }
        const fileCheck = validateUploadedFileObject(
          { dataUrl: body.fileData, name: body.fileName, type: body.fileType },
          'El archivo seleccionado'
        );
        if (!fileCheck.valid) {
          return sendJson(res, 400, { success: false, invalidFile: true, message: fileCheck.message });
        }

        const buffer = fileCheck.buffer;
        const fileHash = fileCheck.fileHash;
        const debts = readDebts();
        const cfg = readConfig();
        const dupOpts = {
          excludeDebtId: body.excludeDebtId || null,
          includeOwnReceipts: !!body.excludeDebtId
        };
        let dup = findDuplicateHash(debts, fileHash, dupOpts);

        // Capa QR
        const qrHash = normalizeQrHash(body.qrData);
        if (!dup && qrHash) {
          dup = findDuplicateQr(debts, qrHash, dupOpts);
        }

        // Extraer texto y campos reales ANTES de la capa visual (evita falsos positivos entre recibos distintos con igual plantilla)
        const serverPdfText = fileCheck.isPdf ? extractPdfText(buffer, false) : '';
        const serverPdfLines = fileCheck.isPdf ? extractPdfText(buffer, true) : '';
        const clientText = typeof body.extractedText === 'string' ? body.extractedText.trim() : '';
        const extractedText = [serverPdfText, clientText].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
        const extractedMultiline = [serverPdfLines, clientText].filter(Boolean).join('\n').trim();
        const extractedFields = extractInvoiceFieldsFromText(extractedMultiline, cfg);

        // Capa Visual Perceptual (completa + auto-recortada, cruzada con código/texto para evitar falsos positivos de plantilla)
        if (!dup && (body.visualSignature || body.trimmedVisualSignature)) {
          dup = findDuplicateVisual(
            debts,
            body.visualSignature || null,
            typeof body.aspectRatio === 'number' ? body.aspectRatio : null,
            { ...dupOpts, contentContext: { extractedText, extractedFields } },
            body.trimmedVisualSignature || null,
            typeof body.trimmedAspectRatio === 'number' ? body.trimmedAspectRatio : null
          );
        }

        // Capa Textual (PDF backend + PDF.js / OCR cliente) -> exacto + similitud difusa >= 85%
        if (!dup && extractedText) {
          const textHash = computePdfTextHash(extractedText);
          dup = findDuplicatePdfText(debts, textHash, dupOpts, extractedText);
        }

        // Capa Datos Extraídos: si la boleta leída tiene un código o (proveedor+monto+fecha) ya registrados, bloquear como boleta duplicada
        if (!dup && !body.excludeDebtId && extractedFields.receiptCode) {
          const dupByCode = findDuplicateReference(debts, extractedFields.receiptCode, dupOpts.excludeDebtId);
          if (dupByCode) {
            dup = {
              debtId: dupByCode.debtId,
              provider: dupByCode.provider,
              type: `${dupByCode.source} (${dupByCode.matchedRef})`,
              fileName: `Código ${dupByCode.matchedRef} — ${dupByCode.currency} ${Number(dupByCode.amount || 0).toFixed(2)} (${dupByCode.status})`,
              date: dupByCode.dueDate || dupByCode.paidDate,
              receiptCode: dupByCode.matchedRef,
              amount: dupByCode.amount,
              status: dupByCode.status,
              matchKind: 'extracted-data'
            };
          }
        }
        if (!dup && !body.excludeDebtId && extractedFields.provider && extractedFields.amount && extractedFields.dueDate) {
          const dupByAcc = findAccountingDuplicate(debts, {
            provider: extractedFields.provider,
            amount: extractedFields.amount,
            dueDate: extractedFields.dueDate
          }, dupOpts.excludeDebtId);
          if (dupByAcc) {
            dup = {
              debtId: dupByAcc.debtId,
              provider: dupByAcc.provider,
              type: 'Mismos datos de boleta (Proveedor, Monto y Fecha)',
              fileName: `Código ${dupByAcc.receiptCode} — S/ ${Number(dupByAcc.amount || 0).toFixed(2)}`,
              date: dupByAcc.dueDate,
              receiptCode: dupByAcc.receiptCode,
              amount: dupByAcc.amount,
              matchKind: 'extracted-data'
            };
          }
        }

        const inspection = inspectDocumentBelonging(extractedText, body.expectedProvider, body.expectedAmount, cfg);

        return sendJson(res, 200, {
          success: true,
          fileHash,
          fileSize: buffer.length,
          detectedMime: fileCheck.detectedMime,
          isDuplicate: !!dup,
          duplicateKind: dup ? (dup.matchKind || 'sha256') : null,
          duplicateInfo: dup,
          extractedText,
          extractedFields,
          ownershipStatus: inspection.ownershipStatus,
          belongsToCompany: inspection.belongsToCompany,
          isAlienDocument: inspection.isAlienDocument,
          needsManagerReview: inspection.needsManagerReview,
          alienRucs: inspection.alienRucs,
          alienIdentifiers: inspection.alienIdentifiers,
          detectedHolder: inspection.detectedHolder,
          matchedSupply: inspection.matchedSupply,
          matchedLocationName: inspection.matchedLocationName,
          hasCompanyRuc: inspection.hasCompanyRuc,
          hasCompanyName: inspection.hasCompanyName,
          providerMatch: inspection.providerMatch,
          snippet: inspection.extractedSnippet,
          companyInfo: getAuthorizedCompanyInfo(cfg)
        });
      }

      // POST /api/check-reference (Comprobar si el código de recibo o N° de operación ya está usado en cualquier mes)
      if ((pathname === '/api/check-reference' || pathname === '/api/check-receipt-code') && method === 'POST') {
        const body = await parseBody(req);
        const ref = String(body.reference || body.receiptCode || '').trim();
        const excludeDebtId = body.excludeDebtId || null;
        const debts = readDebts();
        const dup = findDuplicateReference(debts, ref, excludeDebtId);
        return sendJson(res, 200, {
          success: true,
          isDuplicate: !!dup,
          duplicateInfo: dup
        });
      }

      // POST /api/upload (Cargar recibo o comprobante con validación de Hash SHA-256)
      if (pathname === '/api/upload' && method === 'POST') {
        const body = await parseBody(req);
        if (!body.fileName || !body.fileData) {
          return sendJson(res, 400, { success: false, message: 'fileName y fileData (base64) son requeridos.' });
        }

        const fileCheck = validateUploadedFileObject(
          { dataUrl: body.fileData, name: body.fileName, type: body.fileType },
          'El archivo'
        );
        if (!fileCheck.valid) {
          return sendJson(res, 400, { success: false, message: fileCheck.message });
        }

        const buffer = fileCheck.buffer;
        const fileHash = fileCheck.fileHash;
        const debts = readDebts();
        const dup = findDuplicateHash(debts, fileHash);
        if (dup) {
          return sendJson(res, 409, {
            success: false,
            duplicate: true,
            fileHash,
            message: `Archivo duplicado rechazado: Este documento (Hash SHA-256: ${fileHash.substring(0, 16)}...) ya existe en el sistema registrado en la deuda '${dup.debtId}' (${dup.provider}). Aunque tenga otro nombre, el contenido es idéntico.`
          });
        }

        // Clean filename and write
        const safeName = Date.now() + '_' + body.fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
        const filePath = path.join(UPLOADS_DIR, safeName);
        fs.writeFileSync(filePath, buffer);

        let extractedText = '';
        if (fileCheck.isPdf) {
          extractedText = extractPdfText(buffer);
        }
        const inspection = inspectDocumentBelonging(extractedText, body.expectedProvider);

        const fileUrl = `/uploads/${safeName}`;
        return sendJson(res, 201, {
          success: true,
          url: fileUrl,
          fileName: body.fileName,
          fileHash: fileHash,
          size: buffer.length,
          type: fileCheck.detectedMime,
          belongsToCompany: inspection.belongsToCompany,
          isAlienDocument: inspection.isAlienDocument,
          alienRucs: inspection.alienRucs
        });
      }

      // DELETE /api/debts/:id
      const delMatch = pathname.match(/^\/api\/debts\/([^/]+)$/);
      if (delMatch && method === 'DELETE') {
        const debtId = decodeURIComponent(delMatch[1]);
        const debts = readDebts();
        const filtered = debts.filter(d => d.id !== debtId);
        if (filtered.length === debts.length) {
          return sendJson(res, 404, { success: false, message: 'Deuda no encontrada.' });
        }
        writeDebts(filtered);
        return sendJson(res, 200, { success: true, message: 'Registro de deuda eliminado.' });
      }

      return sendJson(res, 404, { success: false, message: 'Endpoint no encontrado.' });
    } catch (apiErr) {
      console.error('API Error:', apiErr);
      return sendJson(res, 500, { success: false, message: 'Error interno del servidor.', error: apiErr.message });
    }
  }

  // Static File Serving
  let filePath;
  if (pathname.startsWith('/uploads/')) {
    filePath = path.join(UPLOADS_DIR, pathname.replace('/uploads/', ''));
  } else {
    const safePath = pathname === '/' ? 'index.html' : pathname;
    filePath = path.join(PUBLIC_DIR, safePath);
  }

  // Prevent directory traversal
  if (!filePath.startsWith(PUBLIC_DIR) && !filePath.startsWith(UPLOADS_DIR)) {
    res.writeHead(403);
    return res.end('Access denied');
  }

  fs.stat(filePath, (err, stats) => {
    if (err || !stats.isFile()) {
      // Fallback to index.html for client-side routing
      const indexPath = path.join(PUBLIC_DIR, 'index.html');
      fs.readFile(indexPath, (err2, content) => {
        if (err2) {
          res.writeHead(404, { 'Content-Type': 'text/plain' });
          return res.end('404 Not Found');
        }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(content);
      });
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';

    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': stats.size,
      'Cache-Control': 'no-cache'
    });

    const stream = fs.createReadStream(filePath);
    stream.pipe(res);
  });
});

function startServer(portToUse) {
  server.listen(portToUse, '0.0.0.0', () => {
    console.log(`====================================================`);
    console.log(` SISTEMA DE CONTROL DE PAGOS - CUENTAS POR PAGAR`);
    console.log(` Servidor activo en http://0.0.0.0:${portToUse}`);
    console.log(` Roles: Asistente & Gerente`);
    console.log(`====================================================`);
    // Verificador automático en segundo plano (cada 60s) para empujar notificaciones Web Push a Windows/dispositivos
    const pushInterval = setInterval(() => {
      dispatchDueTodayWebPush({ force: false }).catch(() => {});
    }, 60 * 1000);
    if (typeof pushInterval.unref === 'function') pushInterval.unref();
  });
}

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    const nextPort = Number(PORT) + 1;
    console.log(`\n[AVISO] El puerto ${PORT} está en uso. Intentando en http://localhost:${nextPort}...\n`);
    startServer(nextPort);
  } else {
    console.error('Error al iniciar el servidor:', err);
  }
});

startServer(PORT);

