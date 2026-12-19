import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { settings } from '../config.js'
import { HttpError } from './errors.js'

/**
 * 与 Python 侧 crypto.py 完全兼容的 Fernet 实现。
 *
 * 关键点（spike 阶段踩过）：Python 的 base64.urlsafe_b64decode 要求带 padding，
 * 而 Buffer#toString('base64url') 会去掉 '='，必须用标准 base64 再替换字符表。
 */

const PREFIX = 'fernet:'

interface FernetKey {
  signingKey: Buffer
  encryptionKey: Buffer
}

function toUrlSafeBase64(buffer: Buffer): string {
  return buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_')
}

function splitKey(raw: Buffer): FernetKey {
  if (raw.length !== 32) {
    throw new HttpError(500, `凭据密钥长度错误：期望 32 字节，实际 ${raw.length} 字节`)
  }
  return { signingKey: raw.subarray(0, 16), encryptionKey: raw.subarray(16, 32) }
}

let cachedKey: FernetKey | null = null

function loadKey(): FernetKey {
  if (cachedKey) return cachedKey

  if (settings.credentialKey) {
    cachedKey = splitKey(Buffer.from(settings.credentialKey, 'base64url'))
    return cachedKey
  }

  const keyPath = path.join(settings.dataDir, '.credential.key')
  if (!existsSync(keyPath)) {
    throw new HttpError(500, '凭据密钥文件不存在，无法读取已加密的凭据')
  }
  cachedKey = splitKey(Buffer.from(readFileSync(keyPath, 'utf8').trim(), 'base64url'))
  return cachedKey
}

export function decryptToken(token: string): string {
  const key = loadKey()
  const data = Buffer.from(token, 'base64url')

  if (data.length < 57) throw new HttpError(500, '凭据密文长度不足')
  if (data[0] !== 0x80) throw new HttpError(500, '不支持的凭据密文版本')

  const iv = data.subarray(9, 25)
  const ciphertext = data.subarray(25, data.length - 32)
  const mac = data.subarray(data.length - 32)

  const expected = createHmac('sha256', key.signingKey)
    .update(data.subarray(0, data.length - 32))
    .digest()

  if (mac.length !== expected.length || !timingSafeEqual(mac, expected)) {
    throw new HttpError(500, '凭据解密失败，请重新填写密码或凭据')
  }

  const decipher = createDecipheriv('aes-128-cbc', key.encryptionKey, iv)
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8')
}

export function encryptToken(plain: string): string {
  const key = loadKey()
  const iv = randomBytes(16)
  const cipher = createCipheriv('aes-128-cbc', key.encryptionKey, iv)
  const ciphertext = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])

  const timestamp = Buffer.alloc(8)
  timestamp.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 1000)))

  const body = Buffer.concat([Buffer.from([0x80]), timestamp, iv, ciphertext])
  const mac = createHmac('sha256', key.signingKey).update(body).digest()
  return toUrlSafeBase64(Buffer.concat([body, mac]))
}

export function encryptSecret(value: string): string {
  if (!value) return ''
  return PREFIX + encryptToken(value)
}

export function decryptSecret(value: string): string {
  if (!value) return ''
  if (!value.startsWith(PREFIX)) return value
  return decryptToken(value.slice(PREFIX.length))
}
