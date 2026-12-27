# TovCore V2（媒体微内核 + 单一写网关 + 词典式全量离线包）

按 JoshBox「极简原生微内核 + 内容寻址分片 + 单一边缘网关」思想构建的新一代 TovCore 工程。与根目录 V1 完全物理隔离，零干扰现有生产环境。

## 实测体积与性能基线

| 维度 | V1 实测 | V2 实测结果 |
| :--- | :--- | :--- |
| **前端全功能包（JS + CSS + HTML）** | `web/dist` ~80 MB（含 30+ 脚本与重依赖） | **132.2 KB 原始 / 37.6 KB gzip**（Spotify 三栏/三层架构 + 0 第三方依赖） |
| **42,832 首曲库热索引** | `catalog.json` 16.29 MB | **3.31 MB 原始 / 1.05 MB gzip**（含风格/敬拜焦点位域编码，秒搜与单曲相似电台 < 2 ms） |
| **一键全量神学评鉴 + 经文离线包** | 内置 32 MB 未压缩旧 JSON（启动堆内存峰值 ~200 MB） | **`TOVPACK2` 单文件压缩块 9.86 MB**（支持线上 R2 9KB Range 切片直读 + 一键全离线落盘） |
| **Apple 原生媒体微内核 (`TovCoreV2.app`)** | iOS 源码 22,942 行 + 32 MB 种子 | **纯原生二进制 149 KB**，含 4.28 万首热索引整包 **1.3 MB** |
| **Android 正式签名安装包 (`com.tovcore.app`)** | 源码 22,489 行，APK **37.4 MB** (`code 56`) | **正式签名包 1.8 MB（1,863,905 字节，`code 57`）**，无缝覆盖升级、自动迁移 V1 本机收藏与歌单、保留 `UpdateChecker` |

## 四大防错铁律（结构性消灭历史并发 Bug）

1. **账号级物理分库**：访客与各登录账号各自挂载独立数据库（`tov_v2_db_guest` / `tov_v2_db_<uid>`），退出或换号直接关闭旧库句柄，从根源杜绝串号与迟到回调污染。
2. **服务端单调 `seq` + `op_id` 幂等队列**：禁用客户端本地时钟判冲突，双端时钟相差数年也不会吞修改；统一拦截 500 首歌单上限且绝不静默截断。
3. **两阶段服务端托管附件（Staging + RequestID 幂等 Commit + Cron GC）**：未提交附件 24 小时后由 Worker 定时任务自动回收，客户端无需任何孤儿文件回滚代码。
4. **1ms 服务端墓碑删号 + 领域守卫**：删号立即锁定服务端状态并吊销多端会话（返回 `410` 阻止旧设备回传）；内建 `D-119`（iOS 仅播官方 YouTube）、`D-326`（赞美之泉官方视频源）、`D-428`（伯特利体系禁播保护）及零依赖教会 `.pptx` 导出。

## 常用命令

```bash
cd /Users/joshua/Desktop/APP/01TovCore/v2

# 1. 编译 4.28 万首热索引、1024 分片、TOVPACK2 全离线包与 26.9KB 前端包
npm run build

# 2. 严格类型检查 + 7 项核心防错与曲库单元测试
npm run verify

# 3. 启动本地一体化预览服务（静态分片 + 单一网关）
npm run preview

# 4. 编译 macOS Swift 原生媒体微内核 (.app)
./shells/apple/Scripts/build_app.sh

# 5. 编译 Android R8 压缩裁剪版微内核 Release APK
./shells/android/Scripts/build_apk.sh
```
