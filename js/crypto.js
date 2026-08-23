/* crypto.js — 导出数据的加密/解密（纯逻辑，零依赖，基于浏览器原生 Web Crypto）。
 * 方案：PBKDF2-SHA-256（31 万次迭代 + 随机盐）派生 AES-256-GCM 密钥。
 * 容器格式（自描述 JSON）：
 *   { format: "memorydrill.encrypted", version: 1,
 *     kdf: { algo, hash, iterations, salt(base64) },
 *     cipher: { algo, iv(base64), data(base64) } }
 * 文本通道：单行 "MDENC1:" + base64(紧凑 JSON)。
 * 安全约定：密码绝不落盘、不进 localStorage、不写日志。修改格式前先读 AGENTS.md。 */
'use strict';

const CryptoModule = (() => {
  const FORMAT = 'memorydrill.encrypted';
  const FORMAT_VERSION = 1;
  const TEXT_PREFIX = 'MDENC1:';
  const ITERATIONS = 310000;
  const HASH = 'SHA-256';

  /* ---------- 编码工具 ---------- */

  function bytesToBase64(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    if (typeof btoa === 'function') return btoa(bin);
    return Buffer.from(bytes).toString('base64'); // Node
  }

  function base64ToBytes(b64) {
    if (typeof atob === 'function') {
      const bin = atob(b64);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    return new Uint8Array(Buffer.from(b64, 'base64')); // Node
  }

  function utf8Encode(str) {
    return new TextEncoder().encode(str);
  }

  function utf8Decode(bytes) {
    return new TextDecoder().decode(bytes);
  }

  function isSupported() {
    return !!(typeof crypto !== 'undefined' && crypto.subtle && crypto.getRandomValues);
  }

  /* ---------- 密钥派生与加解密 ---------- */

  async function deriveKey(password, saltBytes) {
    const material = await crypto.subtle.importKey(
      'raw', utf8Encode(String(password)), 'PBKDF2', false, ['deriveKey']
    );
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: saltBytes, iterations: ITERATIONS, hash: HASH },
      material,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }

  /** plaintext(string) + password → 加密信封对象 */
  async function encrypt(plaintext, password) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveKey(password, salt);
    const ct = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      key,
      utf8Encode(plaintext)
    );
    return {
      format: FORMAT,
      version: FORMAT_VERSION,
      kdf: { algo: 'PBKDF2', hash: HASH, iterations: ITERATIONS, salt: bytesToBase64(salt) },
      cipher: { algo: 'AES-GCM', iv: bytesToBase64(iv), data: bytesToBase64(new Uint8Array(ct)) },
    };
  }

  /** 加密信封对象 + password → 明文 string；密码错/数据被篡改时抛错 */
  async function decrypt(envelope, password) {
    if (!envelope || envelope.format !== FORMAT) throw new Error('不是加密数据格式');
    if (envelope.version > FORMAT_VERSION) throw new Error('加密格式版本过高，请先升级应用');
    const salt = base64ToBytes(envelope.kdf.salt);
    const iv = base64ToBytes(envelope.cipher.iv);
    const data = base64ToBytes(envelope.cipher.data);
    const key = await deriveKey(password, salt);
    try {
      const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, data);
      return utf8Decode(pt);
    } catch (err) {
      throw new Error('密码错误或文件已损坏');
    }
  }

  /* ---------- 文本通道与格式识别 ---------- */

  function envelopeToText(envelope) {
    return TEXT_PREFIX + bytesToBase64(utf8Encode(JSON.stringify(envelope)));
  }

  async function encryptToText(plaintext, password) {
    return envelopeToText(await encrypt(plaintext, password));
  }

  /**
   * detect(text) →
   *   'encrypted-text' | 'encrypted-json' | 'plain-json' | 'plain-text'
   */
  function detect(text) {
    const t = String(text == null ? '' : text).trim();
    if (t.indexOf(TEXT_PREFIX) === 0) return 'encrypted-text';
    if (t.charAt(0) === '{') {
      try {
        const o = JSON.parse(t);
        if (o && o.format === FORMAT) return 'encrypted-json';
      } catch (err) { /* 不是合法 JSON，按明文文本处理 */ }
      return 'plain-json';
    }
    return 'plain-text';
  }

  function envelopeFromText(text) {
    const t = String(text).trim();
    if (t.indexOf(TEXT_PREFIX) !== 0) throw new Error('不是加密文本格式');
    return JSON.parse(utf8Decode(base64ToBytes(t.slice(TEXT_PREFIX.length))));
  }

  /** 自动识别加密 JSON / 加密文本，解密为明文 string */
  async function decryptAny(text, password) {
    const fmt = detect(text);
    if (fmt === 'encrypted-json') return decrypt(JSON.parse(text), password);
    if (fmt === 'encrypted-text') return decrypt(envelopeFromText(text), password);
    throw new Error('该数据不是加密格式');
  }

  return {
    FORMAT,
    FORMAT_VERSION,
    TEXT_PREFIX,
    ITERATIONS,
    isSupported,
    encrypt,
    decrypt,
    encryptToText,
    envelopeToText,
    envelopeFromText,
    detect,
    decryptAny,
    bytesToBase64,
    base64ToBytes,
  };
})();

if (typeof window !== 'undefined') window.CryptoModule = CryptoModule;
if (typeof module !== 'undefined' && module.exports) module.exports = CryptoModule;
