# `.emprojects` v3（`EMPROJ3`）单文件便携架构说明

## 1. 核心理念

> **用户只需带着一个 `.emprojects` 工程文件 + 素材文件夹，在任意盘符、任意目录、任意电脑上用摸工坊打开，即可直接开始制作，无需手工逐个重链素材。**

---

## 2. 二进制容器布局（零新增依赖）

仅使用 Rust 标准库 + 已有 `flate2`（`rust_backend`）+ `serde_json`：

| 字节偏移 | 长度 | 类型 | 说明 |
|---|---|---|---|
| `0..8` | 8 B | 魔数 | `b"EMPROJ3\n"` |
| `8..12` | 4 B | `u32 LE` | `flags`：`bit0 = gzip 正文 (1)`、`bit1 = 含 assetManifest (2)` |
| `12..16` | 4 B | `u32 LE` | 未压缩 JSON 头部长度 `H`（上限 `16 MiB`） |
| `16..20` | 4 B | `u32 LE` | 头部字节的 IEEE 802.3 CRC-32 |
| `20..24` | 4 B | `u32 LE` | 压缩后正文字节的 IEEE 802.3 CRC-32 |
| `24..32` | 8 B | `u64 LE` | 解压后正文预期长度 `U`（上限 `128 MiB`） |
| `32..32+H` | `H` B | UTF-8 JSON | 未压缩头部：`format`、`version: 3`、`encoding: "gzip"`、`title`、`episode`、`episodes`、`episodeCount`、`hasScript`、`assetCount`、`portable: true` |
| `32+H..` | 余下 | gzip level 6 | JSON 正文：`project` 共享区、`docs` / `doc`、`assetManifest` |

### 安全与性能设计

- **有界头部快读（`read_header_file`）**：工程列表页只读取 `32 + H`（v3）或 `12 + H`（v2）字节，并校验头部 CRC-32，不再把整份数 MB 工程读入内存；旧版 v1 明文 JSON 也限制在 `2 MiB` 内。
- **双层 CRC-32 完整性校验**：头部或正文翻转任意 1 bit 都会立即给出明确的中文报错；正文损坏时仍可读取头部标题用于诊断。
- **防 zip-bomb 解压守卫**：同时检查声明长度 `U <= 128 MiB` 与流式 `.take(128 MiB + 1)` 实际读取上限，并校验 `raw.len() as u64 == U`。
- **全代际向后兼容**：统一解码器透明支持 `EMPROJ3\n`（`crc32-ok`）、`EMPROJ2\n`（`legacy-no-checksum`）与 v1 明文 UTF-8 JSON（`legacy-plain`）。

---

## 3. 便携素材清单（`assetManifest`）

每个素材条目结构：

```json
{
  "id": "assets/bg/hall.png",
  "rel": "assets/bg/hall.png",
  "name": "hall.png",
  "orig": "E:/machine_a/assets/bg/hall.png",
  "kind": "image",
  "size": 1048576,
  "fastHash": "a1b2c3d4e5f60718"
}
```

### 关键算法

1. **可移植 POSIX 相对路径（`rel`）**：
   - 统一使用 `/` 分隔符，剥离 Windows `\\?\` 与盘符；
   - 指定 `base_dir` 时计算相对路径（允许最多向上 `2` 层 `..`，拒绝跨盘符与越界路径）；
   - 未指定 `base_dir`（如保存至本机 `projects/`）时，计算所有在线本地素材的**最长公共祖先目录**（绝不退化为盘符根目录），无法归并时保留尾段 `<父目录>/<文件名>` 提示；
   - 覆盖保存时传入 `prev_manifest`，离线素材的 `rel`、`size`、`fastHash` 不会丢失。
2. **O(1) 三窗部分内容指纹（`fastHash`）**：
   - 仅读取普通非符号链接文件；
   - 文件 `<= 192 KiB` 时顺序哈希全部字节；
   - 文件 `> 192 KiB` 时仅采样 **首 64 KiB、中 64 KiB、尾 64 KiB**，结合精确字节长度 `size` 喂入 **FNV-1a-64**（带窗口分隔标签）；
   - 对数 GB 视频仅需读取 `<= 192 KiB`（通常 `< 1 ms`），并与 `size` 联合作为近乎零碰撞的快速指纹。

---

## 4. 四级自动素材自愈（`auto_resolve_bundle`）

打开或检视 `.emprojects` 时，按优先级无损执行（**绝不改写用户磁盘上的原 `.emprojects` 文件**）：

- **Tier 0 · 原路径在线**：原始路径（或 `@/` 相对路径）在当前磁盘直接存在且非符号链接 → 直接上线。
- **Tier 1 · 便携相对路径**：用 `base_dir + entry.rel`（经 `safe_rel_join` 防止越界与符号链接逃逸）→ 跨盘符/整包迁移零扫描瞬时恢复。
- **Tier 2 · 有界 BFS 同名唯一匹配**：仅在仍存在未命中素材时按需扫描 `base_dir`（深度 `<= 4`、条目 `<= 8000`、优先常见素材目录 `assets`/`media`/`素材`/`背景`/`立绘`/`音频`/`视频`/`字体` 等，并允许同级常见命名素材目录）；同名唯一命中即自动重链。
- **Tier 3 · `(size, fastHash)` 指纹唯一匹配 / 同名消歧**：
  - 当多个子目录出现同名文件时，用 `(size, fastHash)` 精确消歧，绝不盲猜；
  - 当素材**既换目录又重命名**时，按 `by_size` 索引惰性计算候选文件指纹，仅在**唯一命中**时自动找回。

自愈命中的素材文件及其父目录会自动登记到 `app.source_files` 与 `app.asset_roots`，使预览、波形、缩略图与离线出片立即可用。

---

## 5. 接口与界面反馈

- `/api/rgpj/open`（含 `inspectOnly`）、`/api/project/open-bytes`、本机工程列表 `/api/projects` 均返回：
  - `version`（`3` / `2` / `1`）
  - `portability`：`{ version, assetsTotal, online, autoRelinked, relinkedByName, relinkedByFingerprint, missing, integrity }`
- 打开弹窗、拖拽打开、工程列表打开在检测到 `autoRelinked > 0` 或 `missing > 0` 时直接给出简洁 Toast 反馈（如「已自动找回 3 个素材，其中 1 个按内容指纹识别」）。
- 列表接口额外返回 `assetCount` 与 `portable: true`。

---

## 6. 实现文件

- [emproject_v3.rs](file:///E:/网页小工具/摸工坊/crates/server/src/emproject_v3.rs) — 容器编解码、CRC-32、有界头部读取、三窗指纹、`assetManifest` 构建与四级自愈引擎。
- [lib.rs](file:///E:/网页小工具/摸工坊/crates/server/src/lib.rs) — `save_bundle_copy`、`open_emproject_path`、`open_local_bundle_response`、`inspect_project_path`、`list_projects` 与 4 组完整单元测试。
- [routes_perf.rs](file:///E:/网页小工具/摸工坊/crates/server/src/infra/http/routes_perf.rs) — 保存与剧集调整时保留/透传 `manifest` 与 `origin_root`。
- [core.js](file:///E:/网页小工具/摸工坊/frontend/js/core.js)、[dialogs.js](file:///E:/网页小工具/摸工坊/frontend/js/dialogs.js)、[drop-open.js](file:///E:/网页小工具/摸工坊/frontend/js/drop-open.js) — 打开后的自愈/缺失状态 Toast。
- [contract_review.py](file:///E:/网页小工具/摸工坊/tools/contract_review.py)、[test_headless.py](file:///E:/网页小工具/摸工坊/tools/test_headless.py)、[test_relink.py](file:///E:/网页小工具/摸工坊/tools/test_relink.py)、[test_editor_fixes.py](file:///E:/网页小工具/摸工坊/tools/test_editor_fixes.py) — 容器测试适配 v3 并保持 v2 兼容。
