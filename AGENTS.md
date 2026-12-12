# AIGC-M 项目级协同约定

## 已挂载的项目领域专家
- **智能体名称**：`wardrobe-director`（定义位于 `.opencode/agents/wardrobe_director.md`）
- **绑定技能**：`aigc-m-wardrobe-director`
- **触发范围**：凡涉及以下任一改动，均须启用 `wardrobe-director`：
  1. 新增或修订 `api/data/core/*.json`、`api/data/packs/*/{wardrobe,sets,scenes,manifest}.json`、`api/data/vault/*.json` 等穿搭 / 套装 / 场景资产数据；
  2. 修改 `frontend/src/prompt/builders/photography/colorDye.ts`、`frontend/src/prompt/lint.ts`、`frontend/src/config/promptEffects.ts`、`traces.ts` 等染色 / 校验 / 特效 / 痕迹造型逻辑；
  3. 调整纸娃娃六槽位穿搭、可视化染色、主题套装与配套场景联动、AB 反差 B 面锁衣等服饰审美相关交互；
  4. 排查服饰穿搭一致性、物理穿帮、配色失真或装扮风格冲突问题。

## 强制协同流程（前置定型 + 双轨终审）
1. **前置定型**：`team_lead` 在派发编码前，先调用 `wardrobe-director`（`MODE=DESIGN`），获取造型方案与不超过 15 行「穿搭核对锚点」。
2. **唯一实现**：`deepseek_engineer` 按造型方案落盘，并在交付报告中附实际落地的槽位 / 色号 / 遮挡与提示词段落映射。
3. **双轨终审**：`team_lead` 将实现结果同时送交 `code_auditor`（工程 / 安全 / 测试真实性）与 `wardrobe-director`（`MODE=REVIEW`，穿搭一致性 / 配色 / 物理穿帮）验收。
4. **合并退回**：任一方报 P0/P1 时，`team_lead` 将两份问题清单合并后**一次性**退回 `deepseek_engineer`，双方共享同一 2 轮返工熔断上限。
5. **反静默降级 P0 门禁**：`code_auditor` 验收时，凡发现未经任务单批准、私自对单品材质 / 透明度 / 露肤 / 版型做保守化降级改写，且未在交付报告显式披露的 → 定级 **P0 越权违规，强制打回**。
