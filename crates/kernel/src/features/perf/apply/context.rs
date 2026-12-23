//! 编译上下文与 cue 构造：`Ctx`/`Open` 以及统一的 `Cue` 生成辅助。

use super::super::catalog::EffectDef;
use crate::model::{Cue, Project};
use std::collections::BTreeMap;

/// 编译这一条指令时需要知道的上下文
pub struct Ctx<'a> {
    pub project: &'a Project,
    pub line: usize,
    /// 这条指令的起始帧
    pub start: u64,
    /// 这条指令的帧数
    pub frames: u64,
    /// 这条指令在演出段里从段头算的偏移；不在演出段里 = 0
    pub rel: u64,
    /// 所在演出段的长度（帧）；不在演出段里 = 0
    pub block_len: u64,
    /// 所在演出段是不是后台循环
    pub block_loop: bool,
}

/// 一条「一直生效、直到被停掉」的演出事件（粒子、背景视频）
#[derive(Debug, Clone)]
pub struct Open {
    pub idx: usize,
    pub family: &'static str,
    pub name: String,
}

pub(crate) fn cue(
    ctx: &Ctx,
    def: Option<&'static EffectDef>,
    kind: &str,
    frames: u64,
    params: BTreeMap<String, String>,
) -> Cue {
    Cue {
        id: def.map(|d| d.id.clone()).unwrap_or_default(),
        line: ctx.line,
        start: ctx.start,
        frames,
        kind: kind.to_string(),
        params,
        ..Default::default()
    }
}
