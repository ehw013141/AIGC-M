/* ==========================================================================
 * 后端基地址解析（与 App.vue 现有口径保持一致）
 *
 * - 开发模式（Vite DEV）默认指向 127.0.0.1:8000；
 * - 生产单端口托管模式走同源相对路径；
 * - 显式传入 apiBase（含空字符串）时以传入为准，便于测试与嵌入宿主覆盖。
 * ========================================================================== */

export function resolveApiBase(explicit?: string): string {
  if (explicit !== undefined) return explicit
  const env = (import.meta as any).env || {}
  return env.VITE_API_BASE || (env.DEV ? "http://127.0.0.1:8000" : "")
}
