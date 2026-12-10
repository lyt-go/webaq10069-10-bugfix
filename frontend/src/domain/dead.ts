import { chunkBaseName, type AtlasAccess, type AtlasSession } from '@/atlas/protocol'
import type { EntryRow } from '@/data/types'

export const MODULE = 'dead'
export const ENTITY = '死码检测'
export const NAME = '死码检测'
export const OPERATION_TERM = "确认死码"
export const FIELDS = ["文件路径", "函数名", "引用链", "登记编号", "负责人", "生效版本", "附注"]
export const REQUIRED_FIELDS = ["文件路径", "函数名", "引用链"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"确认死码": "已确认", "提交确认": "待确认", "撤回记录": "已撤回"}

const FILE_PATH_RE = /\.(ts|tsx|js|jsx|vue|css|scss|less)$/

export function validate(values: Record<string, string>): string[] {
  const errors: string[] = []
  for (const field of REQUIRED_FIELDS) {
    if (!values[field]?.trim()) {
      errors.push(field)
    }
  }
  if (values['文件路径']?.trim() && !FILE_PATH_RE.test(values['文件路径'].trim())) {
    errors.push('文件路径必须以 .ts/.tsx/.js/.jsx/.vue/.css/.scss/.less 结尾')
  }
  if (values['引用链']?.trim() && values['引用链'].trim().length < 5) {
    errors.push('引用链描述信息不足（至少5个字符）')
  }
  if (values['登记编号']?.trim() && !/^DEAD-\d{4}$/.test(values['登记编号'].trim())) {
    errors.push('登记编号格式需为 DEAD-XXXX')
  }
  return errors
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

export function domainSnapshot(rows: EntryRow[]) {
  const byStatus = Object.fromEntries(
    STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
  )
  const fileTypes: Record<string, number> = {}
  for (const row of rows) {
    const ext = String(row['文件路径'] ?? '').split('.').pop() || '未知'
    fileTypes[ext] = (fileTypes[ext] || 0) + 1
  }
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}状态记录`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus,
    fileTypes,
  }
}

// 按文件类型统计死码
export function deadCodeByFileType(rows: EntryRow[]): Record<string, number> {
  const dist: Record<string, number> = {}
  for (const row of rows) {
    const path = String(row['文件路径'] ?? '')
    const ext = path.includes('.') ? path.split('.').pop() || '未知' : '未知'
    dist[ext] = (dist[ext] || 0) + 1
  }
  return dist
}

// 按函数名出现频率排序
export function topDeadFunctions(rows: EntryRow[], topN = 5): { name: string; count: number }[] {
  const cnt = new Map<string, number>()
  for (const row of rows) {
    const fn = String(row['函数名'] ?? '')
    cnt.set(fn, (cnt.get(fn) || 0) + 1)
  }
  return [...cnt.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, topN)
    .map(([name, count]) => ({ name, count }))
}

// 检查引用链的深度（按 -> 或 箭头符号分割）
export function referenceChainDepth(rows: EntryRow[]): { file: string; depth: number }[] {
  return rows.map(r => {
    const chain = String(r['引用链'] ?? '')
    const depth = chain.split(/->|→|>|\s{2,}/).filter(Boolean).length
    return { file: String(r['文件路径'] ?? ''), depth }
  }).sort((a, b) => b.depth - a.depth)
}

// 按负责人统计
export function deadCodeByOwner(rows: EntryRow[]): Record<string, number> {
  const dist: Record<string, number> = {}
  for (const row of rows) {
    const owner = String(row['负责人'] ?? '未知')
    dist[owner] = (dist[owner] || 0) + 1
  }
  return dist
}

// 按版本统计死码数
export function deadCodeByVersion(rows: EntryRow[]): Record<string, number> {
  const dist: Record<string, number> = {}
  for (const row of rows) {
    const version = String(row['生效版本'] ?? '未知')
    dist[version] = (dist[version] || 0) + 1
  }
  return dist
}

// 跨模块：检查死码文件路径是否在 module 中登记
export function checkDeadInModules(filePath: string, moduleRows: EntryRow[]): boolean {
  return moduleRows.some(r => {
    const mp = String(r['模块路径'] ?? '')
    return mp.includes(filePath) || filePath.includes(mp)
  })
}

// 按目录分组的死码分布
export function deadCodeByDirectory(rows: EntryRow[]): Record<string, number> {
  const dist: Record<string, number> = {}
  for (const row of rows) {
    const path = String(row['文件路径'] ?? '')
    const parts = path.split('/')
    const dir = parts.length > 2 ? parts.slice(0, -1).join('/') : path
    dist[dir] = (dist[dir] || 0) + 1
  }
  return dist
}

// ===== 交付清理前的原发布访问核对 =====

export type CleanupGate =
  // 没有在线图册依赖这份文件，可以直接交付清理
  | { kind: 'independent' }
  // 原发布图册已经实际取得该分片，可以交付清理；evidence 是认定依据的那几笔访问
  | { kind: 'ready'; evidence: AtlasAccess[] }
  // 原发布图册还没读完该分片（未请求或请求未返回），本次不能确认，等真实访问结果
  | { kind: 'waiting'; pending: { sessionId: string; chunk: string }[] }
  // 原发布图册实际请求过但没取到，分片留在原单待核，不能算作本次可清理
  | { kind: 'blocked'; failed: AtlasAccess[] }

// 取某只图册会话对某个分片的最后一笔访问（会话内按写入顺序取最新）
function latestAccessOf(accesses: AtlasAccess[], sessionId: string, chunk: string): AtlasAccess | undefined {
  let latest: AtlasAccess | undefined
  for (const access of accesses) {
    if (access.sessionId === sessionId && chunkBaseName(String(access.chunk ?? '')) === chunk) {
      latest = access
    }
  }
  return latest
}

/**
 * 核对死码候选能否交付清理：
 * - 只认候选自己生效版本（原发布）的在线图册会话；
 * - 不同发布版本的同名响应不能充当旧图册已安全清理的事实；
 * - 已关闭的窗口不再挂起清理，它的访问也不再作为待核依据。
 */
export function evaluateCleanupGate(
  row: EntryRow,
  sessions: AtlasSession[],
  accesses: AtlasAccess[],
): CleanupGate {
  const release = String(row['生效版本'] ?? '').trim()
  const chunk = chunkBaseName(String(row['文件路径'] ?? ''))
  if (!release || !chunk) return { kind: 'independent' }
  const live = sessions.filter(
    (session) =>
      !session.closedAt &&
      session.release === release &&
      Array.isArray(session.chunks) &&
      session.chunks.some((name) => chunkBaseName(String(name)) === chunk),
  )
  if (live.length === 0) return { kind: 'independent' }
  const latest = live.map((session) => latestAccessOf(accesses, session.id, chunk))
  const failed = latest.filter((access): access is AtlasAccess => !!access && access.state === 'failed')
  if (failed.length > 0) return { kind: 'blocked', failed }
  if (latest.every((access) => !!access && access.state === 'loaded')) {
    return { kind: 'ready', evidence: latest as AtlasAccess[] }
  }
  return { kind: 'waiting', pending: live.map((session) => ({ sessionId: session.id, chunk })) }
}