//! 台词内中途切换 `\S[...]` / `[switch:...]`：按可见字符进度定位触发帧并查找差分立绘。
use super::*;
use crate::error::EfError;
use crate::layout;
use crate::model::{PortraitSwitch, Project};
use crate::richtext::InlineSwitch;
use crate::Diagnostics;

impl PortraitManager {
    pub fn resolve_switches(
        project: &Project,
        char_name: &str,
        raw_switches: &[InlineSwitch],
        timing: SwitchTiming,
        assets: &mut Vec<String>,
        diag: &mut Diagnostics,
    ) -> Vec<PortraitSwitch> {
        let mut out = Vec::with_capacity(raw_switches.len());
        for sw in raw_switches {
            if sw.target.is_empty() {
                continue;
            }
            let rel = if timing.visible_len == 0 || timing.dur_frames <= 1 {
                0
            } else {
                ((sw.char_offset as u64).saturating_mul(timing.dur_frames)
                    / (timing.visible_len as u64).max(1))
                .min(timing.dur_frames.saturating_sub(1))
            };
            let trigger_frame = timing.start + rel;

            // 1. 先按本角色的差分查找（如 \S[开心]）：优先查 portraits 差分映射（适配多差分共享一个 Animation 的工程），
            //    再退回到角色行自身的 Animation 媒体绑定
            let (mut portrait, mut found) = (String::new(), false);
            if let Some(p) = project
                .portraits
                .get(char_name)
                .and_then(|m| m.get(&sw.target))
                .filter(|s| !s.is_empty())
            {
                portrait = p.clone();
                found = true;
            } else if let Some(row) = project
                .characters
                .get_char(char_name, Some(&sw.target))
                .filter(|r| r.subtype == sw.target)
            {
                if let Some(anim) = row
                    .get("Animation")
                    .map(str::trim)
                    .filter(|s| !s.is_empty() && *s != "NA")
                {
                    let (_, key) = layout::sprite_geom(project, anim, 0);
                    if !key.is_empty() {
                        portrait = key;
                        found = true;
                    }
                }
                if !found {
                    let (p, _) = layout::portrait_for(project, char_name, &sw.target);
                    if !p.is_empty() {
                        portrait = p;
                        found = true;
                    }
                }
            }
            // 2. 再查独立媒体 Animation / Sprite 名
            if !found && project.media.iter().any(|m| m.name == sw.target) {
                let (_, key) = layout::sprite_geom(project, &sw.target, 0);
                if !key.is_empty() {
                    portrait = key;
                    found = true;
                }
            }
            // 3. 兜底查同名角色默认差分
            if !found {
                let (p, _) = layout::portrait_for(project, &sw.target, "default");
                if !p.is_empty() {
                    portrait = p;
                    found = true;
                }
            }
            if found {
                if !assets.contains(&portrait) {
                    assets.push(portrait.clone());
                }
                out.push(PortraitSwitch {
                    frame: trigger_frame,
                    subtype: sw.target.clone(),
                    portrait,
                });
            } else {
                diag.warn(
                    EfError::new(
                        "W_SWITCH_404",
                        format!("中途切换找不到「{}」的差分或立绘「{}」", char_name, sw.target),
                    )
                    .at(timing.line)
                    .hint("写已有的差分名（如 \\S[开心]）或媒体库里的立绘名"),
                );
            }
        }
        out
    }
}
