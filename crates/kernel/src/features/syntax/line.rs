//! 单行 .rgl 解析：对白、设置、占位、互动、演出与全局指令分派。
use super::*;

static_re!(re_dialogue, r"^\[([ \w.;(),]+)\](<[\w=]+>)?:(.*)$");
static_re!(
    re_place,
    r"^<(background|animation|bubble)>(<[\w=]+>)?:(.+)$"
);
static_re!(re_setting, r"^<(set|move|table):([\w\ \.]+)>:(.+)$");

static_re!(re_wait, r"^<wait>:(.+)$");
static_re!(re_hitpoint, r"^<hitpoint>:\((.+?),(\d+),(\d+),(-?\d+)\)$");
static_re!(re_dice_one, r"^\((.+?),(\d+),(\d+|NA),(\d+)\)");

static_re!(
    re_interactive_cmd,
    r"^<interactive:([A-Za-z][A-Za-z0-9_-]*)(?::([A-Za-z][A-Za-z0-9_-]*))?>(?::(.*))?$"
);
static_re!(
    re_show,
    r"^<fx:([A-Za-z0-9_]+\.[A-Za-z0-9_.-]+)(?:[=＝]([^<>:：]+))?>:(.*)$"
);

pub(super) fn parse_line(t: &str, diag: &mut Diagnostics, line: usize) -> EfResult<StatementKind> {
    if t.is_empty() {
        return Ok(StatementKind::Blank);
    }
    if let Some(comment) = t.strip_prefix('#') {
        let section = if comment.starts_with("s ") || comment.starts_with("s\t") {
            Some(SectionMark::Start)
        } else if comment.trim_start().starts_with('e') && comment.trim() == "e" {
            Some(SectionMark::End)
        } else if comment.starts_with("ct ") || comment.starts_with("md ") {
            Some(SectionMark::Ref)
        } else {
            Some(SectionMark::Plain)
        };
        return Ok(StatementKind::Comment {
            text: comment.to_string(),
            section,
        });
    }
    // <wait>
    if let Some(c) = re_wait().captures(t) {
        let n = c
            .get(1)
            .unwrap()
            .as_str()
            .trim()
            .parse::<u64>()
            .map_err(|_| EfError::new("E_WAIT", "等待帧数不是整数"))?;
        return Ok(StatementKind::Wait { frames: n });
    }
    // <hitpoint> / <dice>：不能把溢出或残缺参数默认为 0、6 面或空动画。
    if t.starts_with("<hitpoint>:") {
        let err = || EfError::new("E_HITPOINT", "血量格式：<hitpoint>:(角色,上限,起点,终点)");
        let c = re_hitpoint().captures(t).ok_or_else(err)?;
        if c[1].trim().is_empty() {
            return Err(err());
        }
        let number = |i: usize| c[i].parse::<i64>().map_err(|_| err());
        return Ok(StatementKind::HitPoint {
            character: c[1].trim().to_string(),
            max: number(2)?,
            current: number(3)?,
            delta: number(4)?,
        });
    }
    if let Some(rest) = t.strip_prefix("<dice>:") {
        let err = || {
            EfError::new(
                "E_DICE",
                "检定格式：<dice>:(名称,面数,目标或NA,出目)，多项用逗号分隔",
            )
        };
        let mut items = vec![];
        // 名称为自由文本，撇号不是字符串分隔符。逐项消费，防止忽略损坏的尾项。
        let mut tail = rest.trim();
        loop {
            let c = re_dice_one().captures(tail).ok_or_else(err)?;
            if c[1].trim().is_empty() || c[1].contains("),(") {
                return Err(err());
            }
            let number = |i: usize| c[i].parse::<u64>().map_err(|_| err());
            items.push(DiceItem {
                label: c[1].trim().into(),
                faces: number(2)?,
                difficulty: if &c[3] == "NA" {
                    None
                } else {
                    Some(number(3)?)
                },
                points: number(4)?,
            });
            tail = tail[c[0].len()..].trim_start();
            if tail.is_empty() {
                break;
            }
            tail = tail.strip_prefix(',').ok_or_else(err)?.trim_start();
        }
        return Ok(StatementKind::Dice { items });
    }
    // <BGM> / <bgm>
    if let Some(rest) = t
        .strip_prefix("<BGM>:")
        .or_else(|| t.strip_prefix("<bgm>:"))
    {
        return Ok(StatementKind::Music {
            target: rest.trim().to_string(),
        });
    }
    // <clear>
    if let Some(rest) = t.strip_prefix("<clear>:") {
        return Ok(StatementKind::Clear {
            target: rest.trim().to_string(),
        });
    }
    // 互动指令归一化写法：<interactive:host>:host=甲,major=left；旧写法 <interactive>:mode=host,... 继续兼容。
    // 新语法：<interactive:turn>:on / <interactive:turn>:off / <interactive:turn:settings>:major=left / <interactive:settings>:double
    if let Some(c) = re_interactive_cmd().captures(t) {
        let sub = c.get(1).unwrap().as_str().trim();
        let action = c
            .get(2)
            .map(|m| m.as_str().trim())
            .filter(|s| !s.is_empty());
        let rest = c.get(3).map(|m| m.as_str().trim()).unwrap_or("");
        let head = match action {
            Some(a) => format!("{sub}:{a}"),
            None => sub.to_string(),
        };
        let body = if rest.is_empty() {
            head
        } else {
            format!("{head},{rest}")
        };
        return Ok(StatementKind::Extension {
            name: "interactive".to_string(),
            body,
        });
    }
    // 统一动作语法：<fx:fx.flash=background>:(0,24),(0.9,0.9),color=#fff8ea
    // 动作编号来自效果目录（如 fx.flash / camera.push / particle.snow_m），展开成旧扩展行。
    if let Some(c) = re_show().captures(t) {
        let action = c.get(1).unwrap().as_str().trim();
        let target = c.get(2).map(|m| m.as_str().trim()).filter(|s| !s.is_empty());
        let body = c.get(3).map(|m| m.as_str()).unwrap_or("");
        let (name, body) = crate::perf::expand_show(action, target, body)
            .map_err(|msg| EfError::new("E_SHOW", msg).at(line))?;
        return Ok(StatementKind::Extension { name, body });
    }
    // 定时命名语法：<at>:time=(30,70),track=1（Demo 只接受这一种写法）。
    if let Some(rest) = t.strip_prefix("<at>:") {
        crate::perf::parse_at_checked(rest)
            .map_err(|msg| EfError::new("E_AT", msg).at(line))?;
        return Ok(StatementKind::Extension {
            name: "at".to_string(),
            body: rest.trim().to_string(),
        });
    }
    // 演出模板：<compose>:name=夜雨,time=(0,120),data={...}（Demo 只接受新命名格式）。
    if let Some(rest) = t.strip_prefix("<compose>:") {
        if crate::perf::composition(rest.trim()).is_none() {
            return Err(EfError::new(
                "E_COMPOSE",
                "演出模板格式不正确，应写成 <compose>:name=名称,time=(0,帧数),data={...}",
            )
            .at(line));
        }
        return Ok(StatementKind::Extension {
            name: "compose".to_string(),
            body: rest.trim().to_string(),
        });
    }
    // 演出段：<perf>:start/end/stop,...（保持新阅读写法；旧扩展标签已移除）。
    if let Some(rest) = t.strip_prefix("<perf>:") {
        return Ok(StatementKind::Extension {
            name: "perf".to_string(),
            body: rest.trim().to_string(),
        });
    }
    // <set|move|table:...>
    if let Some(c) = re_setting().captures(t) {
        let cmd = c.get(1).unwrap().as_str();
        let target = c.get(2).unwrap().as_str().trim().to_string();
        let value = c.get(3).unwrap().as_str();
        return match cmd {
            "set" => {
                let parsed = parse_setting_value(&target, value)?;
                Ok(StatementKind::Set {
                    target,
                    value: parsed,
                })
            }
            "move" => Ok(StatementKind::Move {
                target,
                expr: parse_pos_expr(value)?,
            }),
            "table" => Ok(StatementKind::Table {
                target,
                value: value.trim().to_string(),
            }),
            _ => Err(EfError::new("E_SETTING", format!("未知设置命令: {}", cmd))),
        };
    }
    // <background|animation|bubble>
    if let Some(c) = re_place().captures(t) {
        let what = match c.get(1).unwrap().as_str() {
            "background" => PlaceKind::Background,
            "animation" => PlaceKind::Animation,
            _ => PlaceKind::Bubble,
        };
        let method = match c.get(2) {
            Some(m) => parse_method(m.as_str())?,
            None => None,
        };
        let target_raw = c.get(3).unwrap().as_str().trim();
        let bubble = if what == PlaceKind::Bubble {
            parse_inline_bubble(target_raw, diag, line)
        } else {
            None
        };
        let target = bubble
            .as_ref()
            .map(|b| b.name.clone())
            .unwrap_or_else(|| target_raw.trim_matches('\'').to_string());
        return Ok(StatementKind::Place {
            what,
            method,
            target,
            bubble,
        });
    }
    // [角色]...
    if let Some(c) = re_dialogue().captures(t) {
        let characters = parse_char_refs(c.get(1).unwrap().as_str())?;
        let inline_method = match c.get(2) {
            Some(m) => parse_method(m.as_str())?,
            None => None,
        };
        let mut body = c.get(3).unwrap().as_str().to_string();
        let (body2, sounds) = strip_sounds(&body);
        body = body2;
        let (text, text_effect) = strip_text_effect(&body);
        return Ok(StatementKind::Dialog {
            characters,
            inline_method,
            text,
            text_effect,
            sounds,
        });
    }
    // 看起来像命令但结构不完整 → 报错（便于定位）；纯文本 → 警告并保留
    if t.starts_with('[') || t.starts_with('<') || t.contains("]:") {
        diag.error(
            EfError::new("E_SYNTAX", format!("语法结构不完整: {}", t))
                .at(line)
                .hint("检查方括号/尖括号是否闭合，冒号后是否有内容"),
        );
    } else {
        diag.warn(EfError::new("W_UNKNOWN", format!("未识别的语法，已按注释保留: {}", t)).at(line));
    }
    Ok(StatementKind::Comment {
        text: t.to_string(),
        section: None,
    })
}
