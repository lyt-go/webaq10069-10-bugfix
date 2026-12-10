/**
 * 生产图册（desk.html）与本地数据服务共用的访问协议。
 *
 * 图册窗口每次打开都会登记一条会话（带上打开时的发布版本），每次请求分片
 * （包括后来按需加载的分片）都会写一条访问记录。死码检测据此认定候选文件
 * 能否交付清理；运行时块据此把当前发布仍在线使用的脚本从死码候选里撤回。
 *
 * 注意：frontend/desk.js 是未打包的静态脚本，里面重复了同样的键名，
 * 改动这里时必须同步改动 desk.js。
 */

export const CURRENT_RELEASE_KEY = 'chunk-station:current-release'
export const ATLAS_SESSIONS_KEY = 'chunk-station:atlas-sessions'
export const ATLAS_ACCESS_KEY = 'chunk-station:atlas-access'
/** 演练开关：挂起图册的分片响应（模拟旧分片还没读完） */
export const ATLAS_HOLD_KEY = 'chunk-station:atlas-hold'
/** 演练开关：让图册的分片请求失败（模拟旧分片已无法取得） */
export const ATLAS_FAIL_KEY = 'chunk-station:atlas-fail'

/** 当前发布：最近一次确认的运行时块 */
export type CurrentRelease = {
  release: string
  chunk: string
  at: string
}

/** 一只打开着的图册窗口 */
export type AtlasSession = {
  id: string
  /** 窗口打开时的发布版本（原发布），之后切换当前发布不影响它 */
  release: string
  openedAt: string
  closedAt: string | null
  /** 该窗口可能请求的全部分片（入口 + 按需分片） */
  chunks: string[]
}

export type AtlasAccessState = 'requested' | 'loaded' | 'failed'

/** 图册对某个分片的一笔真实请求 */
export type AtlasAccess = {
  id: string
  sessionId: string
  release: string
  chunk: string
  state: AtlasAccessState
  requestedAt: string
  resolvedAt: string | null
  error?: string
}

function storage(): Storage | null {
  if (typeof window === 'undefined' || !window.localStorage) return null
  return window.localStorage
}

function readJSON<T>(key: string, fallback: T): T {
  const store = storage()
  if (!store) return fallback
  const raw = store.getItem(key)
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function writeJSON(key: string, value: unknown): void {
  const store = storage()
  if (!store) return
  store.setItem(key, JSON.stringify(value))
}

export function readCurrentRelease(): CurrentRelease | null {
  const value = readJSON<CurrentRelease | null>(CURRENT_RELEASE_KEY, null)
  if (!value || typeof value !== 'object' || !value.release) return null
  return value
}

export function writeCurrentRelease(current: CurrentRelease): void {
  writeJSON(CURRENT_RELEASE_KEY, current)
}

export function clearCurrentRelease(): void {
  const store = storage()
  if (!store) return
  store.removeItem(CURRENT_RELEASE_KEY)
}

export function readAtlasSessions(): AtlasSession[] {
  const value = readJSON<AtlasSession[]>(ATLAS_SESSIONS_KEY, [])
  return Array.isArray(value) ? value : []
}

export function readAtlasAccesses(): AtlasAccess[] {
  const value = readJSON<AtlasAccess[]>(ATLAS_ACCESS_KEY, [])
  return Array.isArray(value) ? value : []
}

/** 还打开着的图册会话（窗口没关，随时可能发起按需请求） */
export function liveAtlasSessions(sessions: AtlasSession[] = readAtlasSessions()): AtlasSession[] {
  return sessions.filter((session) => !session.closedAt)
}

/** 取文件路径的最后一段作为分片名，兼容登记时写全路径的习惯 */
export function chunkBaseName(path: string): string {
  const trimmed = path.trim()
  if (!trimmed) return ''
  const parts = trimmed.split('/').filter(Boolean)
  return parts[parts.length - 1] ?? ''
}
