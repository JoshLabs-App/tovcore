# tovcore-mcp

零依赖本地 `stdio` MCP 代理，直连 [TovCore Remote MCP](https://tovcore.com/mcp/)（`https://tovcore.com/api/mcp`）。

## 五大核心落地场景

1. **讲道经文一键配主日歌单**：贴入本周讲道经文或大纲 → `search_by_scripture` + `plan_worship_setlist` + `get_song_detail` → `propose_setlist_save` 推送至 TovCore 手机端 1 秒入库。
2. **敬拜团歌单神学体检**：贴入 3–8 首候选歌 → `audit_setlist` 批量体检神学均分、D-428 护栏与节奏曲线 → `find_similar_songs` 给稳妥替代曲。
3. **懂我们教会的避重排歌**：配置个人 AI 密钥 `TOVCORE_TOKEN=tvc_...` → `get_my_playlists` 自动避开近期刚唱过的歌。
4. **个人灵修 / 查经伴读**：按研读经文挑选忠于圣经的慢歌，并附完整神学评鉴理由与直达试听链接。
5. **社区缺口反哺自进化**：未命中曲目自动匿名汇总，反哺 TovCore 每周增量采集与评鉴流水线。

## 配置示例（Claude Desktop / Cursor / 本地 stdio 客户端）

```json
{
  "mcpServers": {
    "tovcore": {
      "command": "npx",
      "args": ["-y", "tovcore-mcp"],
      "env": {
        "TOVCORE_TOKEN": "tvc_optional_personal_ai_token"
      }
    }
  }
}
```
