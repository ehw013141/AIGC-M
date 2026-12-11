import { defineConfig } from "vitest/config"

// 纯逻辑测试：node 环境，避免引入 jsdom 等无关浏览器依赖。
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
  },
})
