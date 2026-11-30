/* ==========================================================================
 * 图片压缩 / 缩略图 / 下载工具（纯浏览器 DOM，无 Vue 依赖）
 * 从 App.vue 抽离，供工作台与子组件复用。
 * ========================================================================== */

/**
 * 将本地图片文件读取并按最长边压缩为 JPEG Data URL。
 * 读取或解码失败时 reject，交由调用方展示业务提示。
 */
export const compressImageFileToJpeg = (
  file: File,
  maxEdge = 1024
): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error("读取图片失败"))
    reader.onload = () => {
      const img = new Image()
      img.onerror = () => reject(new Error("图片解码失败"))
      img.onload = () => {
        let w = img.naturalWidth || img.width
        let h = img.naturalHeight || img.height
        if (w > maxEdge || h > maxEdge) {
          const ratio = Math.min(maxEdge / w, maxEdge / h)
          w = Math.max(1, Math.round(w * ratio))
          h = Math.max(1, Math.round(h * ratio))
        }
        const canvas = document.createElement("canvas")
        canvas.width = w
        canvas.height = h
        const ctx2d = canvas.getContext("2d")
        if (!ctx2d) {
          resolve(String(reader.result || ""))
          return
        }
        ctx2d.drawImage(img, 0, 0, w, h)
        resolve(canvas.toDataURL("image/jpeg", 0.86))
      }
      img.src = String(reader.result || "")
    }
    reader.readAsDataURL(file)
  })

/**
 * 将已有 Data URL 按最长边压缩为 JPEG 缩略图；解码失败时原样返回。
 */
export const compressDataUrlToThumb = (
  dataUrl: string,
  maxEdge = 360
): Promise<string> =>
  new Promise(resolve => {
    const img = new Image()
    img.onerror = () => resolve(dataUrl)
    img.onload = () => {
      let w = img.naturalWidth || img.width
      let h = img.naturalHeight || img.height
      if (w > maxEdge || h > maxEdge) {
        const ratio = Math.min(maxEdge / w, maxEdge / h)
        w = Math.max(1, Math.round(w * ratio))
        h = Math.max(1, Math.round(h * ratio))
      }
      const canvas = document.createElement("canvas")
      canvas.width = w
      canvas.height = h
      const ctx2d = canvas.getContext("2d")
      if (!ctx2d) {
        resolve(dataUrl)
        return
      }
      ctx2d.drawImage(img, 0, 0, w, h)
      resolve(canvas.toDataURL("image/jpeg", 0.84))
    }
    img.src = dataUrl
  })

/**
 * 生成下载文件名：优先使用后端归档文件名，否则按时间戳生成语义化名称。
 */
export const getDownloadFilename = (archivedFilename?: string): string => {
  if (archivedFilename) return archivedFilename
  const prefix = "photo"
  const d = new Date()
  const yy = String(d.getFullYear()).slice(-2)
  const mm = String(d.getMonth() + 1).padStart(2, "0")
  const dd = String(d.getDate()).padStart(2, "0")
  const hh = String(d.getHours()).padStart(2, "0")
  const mi = String(d.getMinutes()).padStart(2, "0")
  const rand4 = Math.random().toString(36).slice(2, 6)
  return `AIGC-M_${prefix}_${yy}${mm}${dd}_${hh}${mi}_${rand4}.png`
}

/**
 * 下载图片 URI（支持 Data URL 与远程 URL）。
 * 远程 URL 先转为 Blob 以避免浏览器直接打开；失败时回退新窗口打开。
 */
export const downloadImageUri = async (uri: string, filename: string): Promise<void> => {
  if (!uri) return
  try {
    if (uri.startsWith("data:")) {
      const a = document.createElement("a")
      a.href = uri
      a.download = filename
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      return
    }
    const res = await fetch(uri)
    const blob = await res.blob()
    const blobUrl = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = blobUrl
    a.download = filename
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(blobUrl)
  } catch {
    window.open(uri, "_blank")
  }
}
