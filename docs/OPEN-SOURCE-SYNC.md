# 开源同步流程

私有仓 JoshLabs-App/tovcore 是数据与运营仓；公开仓 JoshLabs-App/tovcore-oss
只含代码子集（分类见私有仓审计报告）。同步靠导出脚本，不手工双写：

1. 私有仓 main 更新后，跑导出脚本（筛选 A 类、排除 B 类、wrangler
   account_id 等换占位、生成 LICENSE/README 等 overlay 文件）。
2. 对导出内容跑密钥扫描（detect-secrets + 模式扫描：token/私钥/
   account_id/邮箱/歌词全文样本），不过就停，不发布。
3. 导出内容推到公开仓新提交，抽查文件清单与体积，确认无 B 类混入。

注意：效果库等新功能在私有仓合并后，需再同步一次公开仓。
歌词、评分跑批、评鉴引文版、采集草稿、audio-proxy 永不进公开仓。
