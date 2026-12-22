/**
 * 导航页壁纸的本地图片存储。
 *
 * 放进 IndexedDB 而不是 localStorage：localStorage 只有几 MB 且只能存字符串，
 * 4K 壁纸必然要被压缩降质；IndexedDB 可以直接存原始 Blob（无损），容量也足够。
 */

const DB_NAME = 'monthdev-nav'
const DB_VERSION = 1
const STORE = 'wallpaper'
const KEY = 'current'
/** 单张壁纸的兜底上限：再大就提示换一张，避免把浏览器存储写爆 */
export const MAX_WALLPAPER_BYTES = 40 * 1024 * 1024

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('当前浏览器不支持 IndexedDB，无法保存本地壁纸'))
      return
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('打开本地壁纸库失败'))
  })
}

/** 保存原始图片（不压缩、不改分辨率）。 */
export async function saveWallpaperImage(file: File): Promise<void> {
  if (!file.type.startsWith('image/')) throw new Error('请选择图片文件')
  if (file.size > MAX_WALLPAPER_BYTES) {
    throw new Error('图片超过 40MB，请换一张小一点的图片')
  }

  const db = await openDb()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).put(file, KEY)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('保存壁纸失败'))
    tx.onabort = () => reject(tx.error ?? new Error('保存壁纸失败'))
  })
  db.close()
}

export async function loadWallpaperImage(): Promise<Blob | null> {
  try {
    const db = await openDb()
    const blob = await new Promise<Blob | null>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly')
      const request = tx.objectStore(STORE).get(KEY)
      request.onsuccess = () => resolve((request.result as Blob | undefined) ?? null)
      request.onerror = () => reject(request.error ?? new Error('读取壁纸失败'))
    })
    db.close()
    return blob
  } catch {
    return null
  }
}

export async function clearWallpaperImage(): Promise<void> {
  try {
    const db = await openDb()
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).delete(KEY)
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
      tx.onabort = () => resolve()
    })
    db.close()
  } catch {
    /* 删不掉不影响界面，下次保存会覆盖同一个 key */
  }
}
