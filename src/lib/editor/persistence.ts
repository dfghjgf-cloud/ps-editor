/**
 * persistence.ts — 会话持久化（整改任务书 2.2）
 * - IndexedDB：自动快照（防抖 3s 写入，保留最近 5 个时间点；启动时未正常关闭则提示恢复）
 * - localStorage：面板布局 / 工具参数 / 色板 / 工具预设 / 动作 / 最近文件（key 带版本号）
 * 纯浏览器 API；SSR/测试环境（无 indexedDB/localStorage）下全部安全降级为 no-op。
 */
import type { EditorStore } from './store'
import { serializeDoc } from './store'

const DB_NAME = 'ps-editor'
const STORE = 'autosave'
const UI_PREFIX = 'ps-editor.v2.'
const MAX_SNAPSHOTS = 5

export interface SessionPayload {
  docs: unknown[] // SerializedDoc[]（此处弱类型避免循环依赖 DOM 类型）
  activeDocId: string | null
  savedAt: number
}

export interface SnapshotRecord extends SessionPayload {
  id: number
}

// ---------- IndexedDB ----------
/** 连接缓存：每次 autosave 都重新 indexedDB.open 会累积句柄与开销 */
let dbPromise: Promise<IDBDatabase | null> | null = null

function _openDB(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' })
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

function openDB(): Promise<IDBDatabase | null> {
  if (dbPromise === null) dbPromise = _openDB()
  return dbPromise
}

async function idbAll(): Promise<SnapshotRecord[]> {
  const db = await openDB()
  if (!db) return []
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readonly')
      const req = tx.objectStore(STORE).getAll()
      req.onsuccess = () => resolve((req.result as SnapshotRecord[]) ?? [])
      req.onerror = () => resolve([])
    } catch {
      resolve([])
    }
  })
}

async function idbPut(record: SnapshotRecord): Promise<void> {
  const db = await openDB()
  if (!db) return
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).put(record)
      // 只保留最近 MAX_SNAPSHOTS 个时间点
      const cursorReq = tx.objectStore(STORE).getAll()
      cursorReq.onsuccess = () => {
        const all = (cursorReq.result as SnapshotRecord[]) ?? []
        const stale = all.sort((a, b) => a.id - b.id).slice(0, Math.max(0, all.length - MAX_SNAPSHOTS))
        for (const s of stale) tx.objectStore(STORE).delete(s.id)
      }
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    } catch {
      resolve()
    }
  })
}

export async function clearAutosave(): Promise<void> {
  const db = await openDB()
  if (!db) return
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).clear()
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    } catch {
      resolve()
    }
  })
}

/** 由 store（commit 后防抖调用）写入当前会话快照 */
export async function saveSessionSnapshot(get: () => EditorStore, _docId: string): Promise<void> {
  void _docId
  try {
    const st = get()
    if (st.docs.length === 0) return
    const payload: SnapshotRecord = {
      id: Date.now(),
      savedAt: Date.now(),
      activeDocId: st.activeDocId,
      docs: st.docs.map(d => serializeDoc(d)),
    }
    await idbPut(payload)
  } catch {
    // 自动保存失败静默（不影响编辑主流程）
  }
}

export async function loadSessionSnapshots(): Promise<SnapshotRecord[]> {
  const all = await idbAll()
  return all.sort((a, b) => b.id - a.id)
}

// ---------- 正常退出标记 ----------
const CLEAN_KEY = `${UI_PREFIX}cleanExit`
export function markCleanExit(): void {
  try { localStorage.setItem(CLEAN_KEY, '1') } catch { /* no-op */ }
}
export function clearCleanExit(): void {
  try { localStorage.removeItem(CLEAN_KEY) } catch { /* no-op */ }
}
export function wasCleanExit(): boolean {
  try { return localStorage.getItem(CLEAN_KEY) === '1' } catch { return false }
}

// ---------- UI 状态（localStorage） ----------
export interface UiState {
  panels?: Record<string, boolean>
  panelOrder?: string[]
  panelHeights?: Record<string, number>
  dockWidth?: number
  tool?: string
  brush?: Record<string, unknown>
  foreground?: string
  background?: string
  swatches?: string[]
  toolPresets?: unknown[]
  actions?: unknown[]
  recording?: boolean
  showRulers?: boolean
  showGuides?: boolean
}

export function saveUiState(st: EditorStore): void {
  try {
    const data: UiState = {
      panels: st.panels,
      panelOrder: st.panelOrder,
      panelHeights: st.panelHeights,
      dockWidth: st.dockWidth,
      tool: st.tool,
      brush: st.brush as unknown as Record<string, unknown>,
      foreground: st.foreground,
      background: st.background,
      swatches: st.swatches,
      toolPresets: st.toolPresets,
      actions: st.actions,
      recording: st.recording,
      showRulers: st.showRulers,
      showGuides: st.showGuides,
    }
    localStorage.setItem(`${UI_PREFIX}ui`, JSON.stringify(data))
  } catch { /* no-op */ }
}

export function loadUiState(): UiState | null {
  try {
    const raw = localStorage.getItem(`${UI_PREFIX}ui`)
    return raw ? (JSON.parse(raw) as UiState) : null
  } catch {
    return null
  }
}

// ---------- 最近文件 ----------
const RECENT_KEY = `${UI_PREFIX}recent`
export interface RecentFile { name: string; kind: 'project' | 'image'; at: number; path?: string }

export function addRecentFile(entry: RecentFile): void {
  try {
    const list = getRecentFiles().filter(r => !(r.kind === entry.kind && r.name === entry.name))
    list.unshift(entry)
    localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 10)))
  } catch { /* no-op */ }
}

export function getRecentFiles(): RecentFile[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY)
    return raw ? (JSON.parse(raw) as RecentFile[]) : []
  } catch {
    return []
  }
}

// ---------- 恢复提示 ----------
/**
 * 是否应提示「恢复上次会话」。
 * 注意：调用方必须在**判断之后**才 clearCleanExit()，否则 wasCleanExit() 恒为 false。
 */
export function shouldOfferRestore(hasDocs: boolean, cleanExit: boolean): boolean {
  return !hasDocs && !cleanExit
}
