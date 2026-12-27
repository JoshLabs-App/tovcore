# JoshLabs 全家族 MCP 市场上架大满贯总表（2026-11-28）

> 所有远程 MCP 端点均采用 Streamable HTTP JSON-RPC 2.0，只读工具免密钥，写操作采用两阶段本人确认机制（`MCP_CALLER_FORBIDDEN` 物理防越权），全部工具注解包含显式布尔 `readOnlyHint`、`destructiveHint`、`openWorldHint`。

## 五大生态 × 全家族状态（ChatGPT 一列 2026-12-17 更新）

| 产品 | 远程 MCP 端点 | Official MCP Registry | 公开仓库 & Gemini CLI | Cursor Marketplace | Anthropic Claude Directory | OpenAI / ChatGPT Plugins |
|---|---|---|---|---|---|---|
| **OpenCabinet (Cabinet-X)** | `https://opencabinetai.com/api/sales-mcp` | **已上线 `active`**<br>`com.opencabinetai/opencabinet@1.5.2` | `JoshLabs-App/opencabinet` | **已提交审核** | **已提交审核** | **已发布 `Published`** |
| **TovCore** | `https://tovcore.com/api/mcp`（13 工具） | **已上线 `active`**<br>`com.tovcore/tovcore@2.1.11` | `JoshLabs-App/tovcore-mcp` | **已提交（HTTP 200）** | **已公开发布上线！**<br>https://claude.ai/directory/tovcore<br>Plugin 申诉 `CASE-DEA1FD1B` | **已发布 `2.1.12`（2026-12-17）**<br>https://chatgpt.com/plugins/plugin_asdk_app_6b0a60ef3448819180a4d9da947ebbd7 |
| **AskBible** | `https://askbible.me/api/mcp`（10 工具） | **已上线 `active`**<br>`me.askbible/askbible@2.0.0` | `JoshLabs-App/askbible-mcp` | **已提交（HTTP 200）** | **已公开发布上线！**<br>https://claude.ai/directory/askbible | 2.0.1 因隐私政策被拒；**2.0.2 于 2026-12-17 提交，`In review`**，预计 `Dec 26, 2026`（寻到 D-529） |
| **TingDao** | `https://tingdao-sync.joshlabs.app/mcp`（14 工具） | **已上线 `active`**<br>`app.joshlabs/tingdao@1.0.0` | `JoshLabs-App/tingdao-mcp` | **已提交（HTTP 200）** | **已提交审阅中**<br>https://claude.ai/directory/manage/tingdao | 1.0.1 因隐私政策被拒；1.0.2 `In review`（2026-12-17 提交，预计 12-26） |
| **VOLT CEC 2024** | `https://volt.joshlabs.app/mcp`（7 工具） | **已上线 `active`**<br>`app.joshlabs/volt@1.0.0` | `JoshLabs-App/volt-mcp` | **已提交（HTTP 200）** | **已提交审阅中**<br>https://claude.ai/directory/manage/volt-cec-2024 | 1.0.1 `In review`（2026-12-17 撤回 1.0.0 后重新提交；换正式隐私 / 条款页、VOLT 图标、教育分类，元数据与 MCP 检查 0 问题） |

## 演示录屏（Cloudflare R2 持久托管，1280×720 H.264）

- TovCore：`https://dl.tovcore.com/downloads/mcp/tovcore-openai-walkthrough.mp4`
- AskBible：`https://dl.tovcore.com/downloads/mcp/askbible-openai-walkthrough.mp4`
- TingDao：`https://dl.tovcore.com/downloads/mcp/tingdao-openai-walkthrough.mp4`
- VOLT CEC 2024：`https://dl.tovcore.com/downloads/mcp/volt-openai-walkthrough.mp4`

## 密钥与产物归档

- **DNS 验证 Ed25519 密钥**（`chmod 600`，临时 TXT 记录均已自动清理）：
  - `/Users/joshua/Desktop/APP/00/cloudflare/tovcore-mcp-registry-ed25519.json`
  - `/Users/joshua/Desktop/APP/00/cloudflare/askbible-me-mcp-registry-ed25519.json`
  - `/Users/joshua/Desktop/APP/00/cloudflare/joshlabs-app-mcp-registry-ed25519.json`
- **OpenAI 插件打包归档**：`/Users/joshua/Desktop/APP/00/mcp-bundles/`
