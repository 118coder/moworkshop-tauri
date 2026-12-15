# Echo 最小源码快照

从工作区 `回声工坊源码参考/` 抽取的可入库最小快照：

- `core/*.py`：全部核心语义源码（媒体对象、脚本解析、输出、运动、配置等）。
- `assets/xml_templates/`、字体、图标与默认音频：parser 级 oracle 启动时必需的资源（约 11 MB）。

用途：让 CI 在没有忽略目录 `回声工坊源码参考/` 的情况下也能跑清单抽取和 parser 级差分。
版本由 `tools/parity/echo_source.lock` 锁定；更新快照请用 `tools/parity/refresh_snapshot.py --write-lock`，不要手改快照内容。
