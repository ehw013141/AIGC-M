export type PromptBuildResult = {
  prompt: string
  negative?: string
  meta?: {
    styleId: string
    version: string
    debug?: Record<string, any>
  }
}

export type BuildContext = {
  styleId: string
  form: Record<string, any>
  manifest: any
  assets: any
  hasImages: boolean
  /** 当前包的渲染档位（如 "cinema_set"），缺省/其它值回落写真引擎 */
  renderProfile?: string
}
