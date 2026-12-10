import { chunkBaseName } from '@/atlas/protocol'
import type { EntryRow } from '@/data/types'

export const MODULE = 'runtime'
export const ENTITY = '运行时块'
export const NAME = '运行时块'
export const OPERATION_TERM = "确认块"
export const FIELDS = ["块标识", "包含清单", "更新标记", "登记编号", "负责人", "生效版本", "附注"]
export const REQUIRED_FIELDS = ["块标识", "包含清单", "更新标记"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"确认块": "已确认", "提交确认": "待确认", "撤回记录": "已撤回"}

const CHUNK_ID_RE = /^(runtime|webpack-runtime|manifest|chunk-)[a-zA-Z0-9_.-]{1,64}$/
const UPDATE_TAGS = ['稳定', '频繁更新', '偶尔更新', '冻结', '即将退役']

export function validate(values: Record<string, string>): string[] {
  const errors: string[] = []
  for (const field of REQUIRED_FIELDS) {
    if (!values[field]?.trim()) {
      errors.push(field)
    }
  }
  if (values['块标识']?.trim() && !CHUNK_ID_RE.test(values['块标识'].trim())) {
    errors.push('块标识格式不合法')
  }
  if (values['更新标记']?.trim() && !UPDATE_TAGS.includes(values['更新标记'].trim())) {
    errors.push(`更新标记必须为：${UPDATE_TAGS.join('、')}`)
  }
  if (values['登记编号']?.trim() && !/^RUNT-\d{4}$/.test(values['登记编号'].trim())) {
    errors.push('登记编号格式需为 RUNT-XXXX')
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
  const updateDist: Record<string, number> = {}
  for (const row of rows) {
    const tag = String(row['更新标记'] ?? '未指定')
    updateDist[tag] = (updateDist[tag] || 0) + 1
  }
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}状态记录`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus,
    updateDist,
  }
}

// 按更新标记分组统计
export function chunksByUpdateTag(rows: EntryRow[]): Record<string, number> {
  const dist: Record<string, number> = {}
  for (const row of rows) {
    const tag = String(row['更新标记'] ?? '未指定')
    dist[tag] = (dist[tag] || 0) + 1
  }
  return dist
}

// 解析包含清单，统计每个块包含的模块数
export function manifestSize(rows: EntryRow[]): { id: number; name: string; moduleCount: number }[] {
  return rows.map(r => {
    const manifest = String(r['包含清单'] ?? '')
    const count = manifest.split(/[,，;；\s]+/).filter(Boolean).length
    return { id: Number(r.id), name: String(r['块标识'] ?? ''), moduleCount: count }
  }).sort((a, b) => b.moduleCount - a.moduleCount)
}

// 按负责人统计
export function runtimeByOwner(rows: EntryRow[]): Record<string, number> {
  const dist: Record<string, number> = {}
  for (const row of rows) {
    const owner = String(row['负责人'] ?? '未知')
    dist[owner] = (dist[owner] || 0) + 1
  }
  return dist
}

// 按版本统计
export function runtimeByVersion(rows: EntryRow[]): Record<string, number> {
  const dist: Record<string, number> = {}
  for (const row of rows) {
    const version = String(row['生效版本'] ?? '未知')
    dist[version] = (dist[version] || 0) + 1
  }
  return dist
}

// 查找需要更新的运行时块
export function chunksNeedingUpdate(rows: EntryRow[]): EntryRow[] {
  return rows.filter(r => {
    const tag = String(r['更新标记'] ?? '')
    return tag === '频繁更新' || tag === '偶尔更新'
  })
}

// 检查运行时块包含清单中是否有已废弃的模块
export function checkManifestAgainstDeadCode(runtimeRows: EntryRow[], deadCodeRows: EntryRow[]): { chunk: string; deadModules: string[] }[] {
  const deadFiles = new Set(deadCodeRows.map(r => String(r['文件路径'] ?? '')))
  return runtimeRows
    .map(r => {
      const manifest = String(r['包含清单'] ?? '')
      const modules = manifest.split(/[,，;；\s]+/).filter(Boolean)
      const dead = modules.filter(m => deadFiles.has(m))
      return { chunk: String(r['块标识'] ?? ''), deadModules: dead }
    })
    .filter(r => r.deadModules.length > 0)
}

/**
 * 运行时块确认后要交接撤回的死码记录：
 * - 文件还在确认后的包含清单里，说明仍在线使用，死码认定属于误判，撤回以免误清理；
 * - 文件是当前发布图册会话声明的按需分片（不一定写进清单），同样仍在线使用，
 *   只保护生效版本属于本次发布的记录，旧发布的候选留给死码检测按真实访问结果认定。
 */
export function deadRowsToProtect(
  runtimeRow: EntryRow,
  deadRows: EntryRow[],
  liveLazyChunks: ReadonlySet<string>,
): EntryRow[] {
  const manifest = String(runtimeRow['包含清单'] ?? '')
  const modules = manifest.split(/[,，;；\s]+/).filter(Boolean)
  const release = String(runtimeRow['生效版本'] ?? '').trim()
  return deadRows.filter((row) => {
    if (row.status === '已撤回') return false
    const file = String(row['文件路径'] ?? '')
    if (modules.some((m) => file.includes(m))) return true
    if (!release || String(row['生效版本'] ?? '').trim() !== release) return false
    return liveLazyChunks.has(chunkBaseName(file))
  })
}