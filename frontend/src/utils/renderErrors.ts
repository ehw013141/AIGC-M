/* ==========================================================================
 * 全方位渲染错误诊断目录与分类器（纯 TS，无 Vue 依赖）
 * 从 App.vue 抽离，供工作台与子组件复用。
 * ========================================================================== */

export type ErrorCodeType =
  | "INSUFFICIENT_BALANCE"
  | "TIMEOUT"
  | "SAFETY_BLOCKED"
  | "AUTH_INVALID"
  | "RATE_LIMITED"
  | "MODEL_UNAVAILABLE"
  | "IMAGE_INVALID"
  | "UPSTREAM_BUSY"
  | "NETWORK_ERROR"
  | "INVALID_PARAM"
  | "UNKNOWN_ERROR"

export interface RenderErrorState {
  code: ErrorCodeType
  icon: string
  badge: string
  title: string
  message: string
  tips: string[]
  detail?: string
  httpStatus?: number
}

export const ERROR_CATALOG: Record<
  ErrorCodeType,
  { icon: string; badge: string; title: string; defaultMsg: string; tips: string[] }
> = {
  INSUFFICIENT_BALANCE: {
    icon: "💰",
    badge: "402 · ARK BALANCE",
    title: "火山方舟账户余额或额度不足",
    defaultMsg:
      "当前火山方舟账户可用余额或资源包额度不足，上游拒绝了本次生图请求。",
    tips: [
      "前往火山引擎控制台（console.volcengine.com）核对账户余额、欠费状态与资源包用量。",
      "确认当前 ARK_API_KEY 所属账号已开通 Seedream 5.5 模型或对应推理接入点。",
      "可适当降低单次生成分辨率后点击「立即重试」。",
    ],
  },
  TIMEOUT: {
    icon: "⏳",
    badge: "504 · RENDER TIMEOUT",
    title: "视觉推理渲染超时",
    defaultMsg:
      "火山方舟上游推理节点在规定时间内未完成返回。高分辨率生图或多参考图融合耗时较长，请稍后重试。",
    tips: [
      "若当前模型响应较慢，可适当降低单次生成分辨率或稍后重试。",
      "减少单次上传的参考图数量（建议控制在 1～3 张以内）。",
      "点击下方「立即重试」重新提交请求。",
    ],
  },
  SAFETY_BLOCKED: {
    icon: "🛡️",
    badge: "403 · CONTENT SAFETY FILTER",
    title: "内容触发火山方舟安全审核拦截",
    defaultMsg:
      "火山方舟输入预检或输出图像安全审查拦截了本次生成请求（被拦截请求不计费）。",
    tips: [
      "避免在手动编辑中加入直白敏感词汇，优先保留系统内置的布料物理与光影描述。",
      "若上传了参考垫图，请确认参考图本身未包含违规或过度裸露元素。",
      "可尝试调整姿态或服装搭配后点击「立即重试」。",
    ],
  },
  AUTH_INVALID: {
    icon: "🔑",
    badge: "401 · ARK API KEY",
    title: "火山方舟 API Key 无效或无权限",
    defaultMsg:
      "原生火山方舟网关未能通过 Bearer Token 鉴权，可能是根目录 .env 中的 ARK_API_KEY 未配置、填写有误，或该 Key 未开通对应模型 / 推理接入点的调用权限。",
    tips: [
      "打开项目根目录 .env，确认 ARK_API_KEY 已设置为火山方舟原生 API Key。",
      "前往火山引擎控制台确认该账号已开通 Doubao Seedream 5.5，且 Key 具备调用权限。",
      "修改 .env 文件后请重启 start.bat（Python 后端）使其生效。",
    ],
  },
  RATE_LIMITED: {
    icon: "🚦",
    badge: "429 · RATE LIMIT EXCEEDED",
    title: "触发火山方舟 IPM 并发限流",
    defaultMsg:
      "当前账号短时间内发送的生图请求超过了火山方舟每分钟生成张数上限（IPM）。",
    tips: [
      "请稍候 5～10 秒后再点击「立即重试」。",
      "避免在上一张图片尚未渲染完成时连续多次触发生成请求。",
      "可在火山方舟控制台查看当前模型的 IPM 限流配额。",
    ],
  },
  MODEL_UNAVAILABLE: {
    icon: "🔌",
    badge: "404 · ARK MODEL",
    title: "火山方舟模型 ID 或接入点未开通",
    defaultMsg:
      "原生火山方舟未找到当前指定的模型 ID 或推理接入点，或该账号尚未开通其调用权限。",
    tips: [
      "确认当前原生模型为 doubao-seedream-5-5-261028，或填写已创建的推理接入点 ep-...。",
      "可点击顶栏「火山方舟」状态胶囊核验当前后端 Key 配置状态。",
      "核对 .env 中的 ARK_MODEL 是否拼写正确，或留空使用默认原生模型。",
    ],
  },
  IMAGE_INVALID: {
    icon: "🖼️",
    badge: "413 · PAYLOAD & IMAGE ERROR",
    title: "参考垫图体积超限或格式不受支持",
    defaultMsg:
      "上传的锁脸参考图 Base64 编码后请求体过大，或图片编码格式无法被上游视觉模型解析。",
    tips: [
      "建议使用标准 JPG / PNG 格式的人像参考图，单张文件大小控制在 4MB 以内。",
      "尝试在左栏底部移除部分参考图，仅保留最清晰的 1～2 张正面/四分之三侧面人像。",
      "清空参考图后可先测试纯文生图是否正常出图。",
    ],
  },
  UPSTREAM_BUSY: {
    icon: "🔥",
    badge: "502/503 · UPSTREAM BUSY",
    title: "火山方舟推理集群繁忙",
    defaultMsg:
      "火山方舟上游视觉模型算力集群当前负载较高，未能及时返回响应。",
    tips: [
      "这属于上游算力波动，未成功出图的请求不会被扣费。",
      "点击下方「立即重试」通常即可恢复正常。",
      "若当前模型持续繁忙，请稍后重试或适当降低分辨率。",
    ],
  },
  NETWORK_ERROR: {
    icon: "🌐",
    badge: "NETWORK · CONNECTION LOST",
    title: "本地后端或火山方舟网络连接中断",
    defaultMsg:
      "前端无法连接至本地 FastAPI 后端服务 (127.0.0.1:8000)，或后端无法访问原生火山方舟生图端点（默认 https://ark.cn-beijing.volces.com/api/v3/images/generations，可由 .env 的 ARK_BASE_URL 覆写）。",
    tips: [
      "请确认本地 start.bat 中的 Python 后端窗口正在运行且未报错退出（默认仅监听 127.0.0.1）。",
      "检查本机代理/分流规则，确保国内域名 volces.com 走直连通道。",
      "核对 .env 中的 ARK_BASE_URL：留空使用默认 https://ark.cn-beijing.volces.com/api/v3（自动补齐 /images/generations），自定义时填原生方舟根地址即可。",
    ],
  },
  INVALID_PARAM: {
    icon: "⚙️",
    badge: "400 · PARAMETER REJECTED",
    title: "请求参数组合不被该模型支持",
    defaultMsg:
      "火山方舟拒绝了当前的尺寸、格式或参考图参数组合（例如透明背景 transparent 必须配合 png 输出）。",
    tips: [
      "尝试将画幅比例切换为最通用的 3:4 或 1:1 后重试。",
      "检查参考图是否为标准 JPG/PNG/WebP 且单张不超过 30MB、最多 10 张。",
      "展开下方「查看原始技术详情」核对火山方舟返回的具体字段报错。",
    ],
  },
  UNKNOWN_ERROR: {
    icon: "⚠️",
    badge: "ERROR · RENDER FAILED",
    title: "图像生成遇到未预期的异常",
    defaultMsg: "生图流程未能返回有效图像数据，请查看下方详情或重试。",
    tips: [
      "点击「立即重试」重新发起请求。",
      "展开「查看原始技术详情」检查上游网关返回的具体状态。",
      "尝试切换模型或简化自定义输入内容。",
    ],
  },
}

export function buildRenderError(
  rawCode?: string,
  customMessage?: string,
  detail?: string,
  httpStatus?: number
): RenderErrorState {
  let code: ErrorCodeType = "UNKNOWN_ERROR"
  const upper = String(rawCode || "").toUpperCase()
  const combinedText = `${customMessage || ""} ${detail || ""}`.toLowerCase()

  if (upper in ERROR_CATALOG) {
    code = upper as ErrorCodeType
  } else if (
    httpStatus === 402 ||
    /quota|balance|余额|额度|欠费|insufficient/.test(combinedText)
  ) {
    code = "INSUFFICIENT_BALANCE"
  } else if (
    httpStatus === 504 ||
    /timeout|超时|timed out|aborted/.test(combinedText)
  ) {
    code = "TIMEOUT"
  } else if (
    /safety|sensitive|moderation|安全|审核|拦截|policy|nsfw|未返回图片数据/.test(
      combinedText
    )
  ) {
    code = "SAFETY_BLOCKED"
  } else if (
    httpStatus === 401 ||
    httpStatus === 403 ||
    /api key|鉴权|unauthorized|密钥/.test(combinedText)
  ) {
    code = "AUTH_INVALID"
  } else if (httpStatus === 429 || /rate limit|频繁|限流|too many/.test(combinedText)) {
    code = "RATE_LIMITED"
  } else if (httpStatus === 404 || /not found|不存在|channel/.test(combinedText)) {
    code = "MODEL_UNAVAILABLE"
  } else if (httpStatus === 413 || /too large|垫图|image_size/.test(combinedText)) {
    code = "IMAGE_INVALID"
  } else if (
    httpStatus === 502 ||
    httpStatus === 503 ||
    httpStatus === 500 ||
    /5xx|繁忙|busy/.test(combinedText)
  ) {
    code = "UPSTREAM_BUSY"
  } else if (/network|fetch|connect|网络|连接/.test(combinedText)) {
    code = "NETWORK_ERROR"
  } else if (httpStatus === 400) {
    code = "INVALID_PARAM"
  }

  const tpl = ERROR_CATALOG[code]
  return {
    code,
    icon: tpl.icon,
    badge: tpl.badge,
    title: tpl.title,
    message: customMessage || tpl.defaultMsg,
    tips: tpl.tips,
    detail: detail || "",
    httpStatus,
  }
}
