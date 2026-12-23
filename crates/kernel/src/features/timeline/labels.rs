//! 指令标签与文本辅助：截断、旁白判定、分组目标、常驻上限诊断与段落标签。
use super::*;

pub(super) fn truncate(s: &str, n: usize) -> String {
    let chars: Vec<char> = s.chars().collect();
    if chars.len() <= n {
        s.to_string()
    } else {
        format!("{}…", chars[..n].iter().collect::<String>())
    }
}

pub(super) fn is_narration(name: &str) -> bool {
    name == "KP" || name == "旁白" || name == "Narrator"
}

pub(super) fn parse_group_targets(raw: &str) -> Option<Vec<String>> {
    let t = raw.trim();
    let inner = t.strip_prefix('(')?.strip_suffix(')')?;
    let list: Vec<String> = inner
        .split(',')
        .map(|s| s.trim().trim_matches(['\'', '"']).to_string())
        .filter(|s| !s.is_empty())
        .collect();
    (!list.is_empty()).then_some(list)
}

/// 常驻立绘超过 8 个槽位（AmS1–AmS8）时的统一诊断。
pub(super) fn persistent_sprite_limit_error(line: usize, target: &str) -> EfError {
    EfError::new(
        "E_AMS_MAX",
        format!(
            "常驻立绘最多 {} 个同时在线（AmS1–AmS{}），无法再放置「{}」",
            MAX_PERSISTENT_SPRITES, MAX_PERSISTENT_SPRITES, target
        ),
    )
    .at(line)
}

/// 常驻气泡超过 8 个槽位（BbS1–BbS8）时的统一诊断。
pub(super) fn persistent_bubble_limit_error(line: usize, target: &str) -> EfError {
    EfError::new(
        "E_BBS_MAX",
        format!(
            "常驻气泡最多 {} 个同时在线（BbS1–BbS{}），无法再放置「{}」",
            MAX_PERSISTENT_BUBBLES, MAX_PERSISTENT_BUBBLES, target
        ),
    )
    .at(line)
}

pub(super) fn label_of(stmt: &Statement) -> String {
    match &stmt.kind {
        StatementKind::Dialog {
            characters, text, ..
        } => format!(
            "{}｜{}",
            characters
                .iter()
                .map(|c| c.name.as_str())
                .collect::<Vec<_>>()
                .join("/"),
            truncate(&crate::richtext::plain_text(text), 18)
        ),
        StatementKind::Place { what, target, .. } => format!(
            "{}｜{}",
            match what {
                PlaceKind::Background => "背景",
                PlaceKind::Animation => "立绘",
                PlaceKind::Bubble => "气泡",
            },
            target
        ),
        StatementKind::Music { target } => format!("音乐｜{}", target),
        StatementKind::Dice { items } => format!(
            "骰子｜{}",
            items
                .iter()
                .map(|d| d.label.as_str())
                .collect::<Vec<_>>()
                .join("、")
        ),
        StatementKind::HitPoint { character, .. } => format!("血量｜{}", character),
        StatementKind::Wait { frames } => format!("等待｜{} 帧", frames),
        StatementKind::Clear { target } => format!("清除｜{}", target),
        StatementKind::Set { target, .. } => format!("设置｜{}", target),
        StatementKind::Move { target, .. } => format!("移动｜{}", target),
        StatementKind::Table { target, .. } => format!("表格｜{}", target),
        StatementKind::Extension { name, body } => {
            if name == "compose" {
                return format!(
                    "演出模板｜{}",
                    truncate(body.split('|').next().unwrap_or(""), 32)
                );
            }
            let tag = match name.as_str() {
                "fx" => "特效",
                "camera" => "镜头",
                "weather" => "天气",
                "prop" => "道具",
                "title" => "标题",
                "particle" => "粒子",
                "curtain" => "幕布",
                "transition" => "转场",
                "act" => "立绘",
                "video" => "视频",
                "at" => "定时",
                "perf" => "演出段",
                "interactive" => "互动",
                _ => "扩展",
            };
            // 能对上效果目录的，用目录里的中文名
            let what = perf::parse_line(&stmt.raw)
                .and_then(|v| v["name"].as_str().map(|s| s.to_string()))
                .unwrap_or_else(|| truncate(body, 18));
            format!("{}｜{}", tag, what)
        }
        StatementKind::Comment { text, .. } => format!("注释｜{}", truncate(text, 18)),
        StatementKind::Blank => "空行".into(),
    }
}
