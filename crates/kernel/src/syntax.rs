//! .rgl 剧本语法解析。语法基线见 docs/00-格式规范与兼容边界.md
use crate::error::{Diagnostics, EfError, EfResult};
use crate::model::*;
use regex::Regex;
use std::sync::OnceLock;

/// 每个正则模式只编译一次，返回 'static 引用
macro_rules! static_re {
    ($name:ident, $pat:expr) => {
        fn $name() -> &'static Regex {
            static R: OnceLock<Regex> = OnceLock::new();
            R.get_or_init(|| Regex::new($pat).expect("invalid built-in regex"))
        }
    };
}

static_re!(re_dialogue, r"^\[([ \w.;(),]+)\](<[\w=]+>)?:(.*)$");
static_re!(
    re_place,
    r"^<(background|animation|bubble)>(<[\w=]+>)?:(.+)$"
);
static_re!(re_setting, r"^<(set|move|table):([\w\ \.]+)>:(.+)$");
static_re!(re_modify, r"^<(\w+)(?:=(\d+))?>$");
static_re!(re_char, r"^([\w\ ]+)(?:\((\d*)\))?(?:\.(\w+))?$");
static_re!(re_sound, r"^\{([^{}]*)\}$");
static_re!(re_wait, r"^<wait>:(.+)$");
static_re!(re_hitpoint, r"^<hitpoint>:\((.+?),(\d+),(\d+),(-?\d+)\)$");
static_re!(re_dice_one, r"^\((.+?),(\d+),(\d+|NA),(\d+)\)");
static_re!(
    re_bubble_inline,
    r#"^([\w ]+)\(\s*"(.*?)"\s*,\s*"(.*?)"\s*,?\s*(<[\w=]+>)?\s*\)$"#
);
static_re!(
    re_pos_atom,
    r"^([\w\ .$]+|[\w\ .$]+\[\s*-?\d+\s*,\s*-?\d+\s*\]|\[\s*-?\d+\s*,\s*-?\d+\s*\]|\(\s*-?\d+\s*,\s*-?\d+\s*\))$"
);
static_re!(re_float, r"^-?\d+(?:\.\d+)?$");
static_re!(
    re_interactive_cmd,
    r"^<interactive:([A-Za-z][A-Za-z0-9_-]*)(?::([A-Za-z][A-Za-z0-9_-]*))?>(?::(.*))?$"
);
static_re!(
    re_show,
    r"^<fx:([A-Za-z0-9_]+\.[A-Za-z0-9_.-]+)(?:[=＝]([^<>:：]+))?>:(.*)$"
);

/// 解析 `<method>` 或 `<method=30>`。兼容 `default` 写法。
pub fn parse_method(s: &str) -> EfResult<Option<MethodSpec>> {
    let s = s.trim();
    if s.is_empty() {
        return Ok(None);
    }
    let caps = re_modify()
        .captures(s)
        .ok_or_else(|| EfError::new("E_METHOD", format!("无法解析效果修饰符: {}", s)))?;
    let method = caps.get(1).unwrap().as_str().to_string();
    let duration = caps.get(2).and_then(|m| m.as_str().parse::<u64>().ok());
    Ok(Some(MethodSpec { method, duration }))
}

/// 解析 `{音效}` / `{音效;30}` / `{音效;*5}`
pub fn parse_sound(s: &str) -> EfResult<SoundRef> {
    let caps = re_sound()
        .captures(s.trim())
        .ok_or_else(|| EfError::new("E_SOUND", format!("无法解析音效框: {}", s)))?;
    let inner = caps.get(1).unwrap().as_str();
    let parts: Vec<&str> = inner.split(';').collect();
    let name = parts.first().copied().unwrap_or("").trim().to_string();
    let tail = parts.get(1).map(|s| s.trim()).unwrap_or("");
    let mut delay = None;
    let mut asterisk = None;
    if let Some(rest) = tail.strip_prefix('*') {
        asterisk = rest.parse::<f64>().ok();
        if asterisk.is_none() {
            return Err(EfError::new(
                "E_SOUND",
                format!("星标音频间隔不是数字: {}", tail),
            ));
        }
    } else if !tail.is_empty() {
        delay = tail.parse::<u64>().ok();
        if delay.is_none() {
            return Err(EfError::new(
                "E_SOUND",
                format!("音效延迟不是帧数: {}", tail),
            ));
        }
    }
    Ok(SoundRef {
        name,
        delay,
        asterisk,
    })
}

pub fn sound_to_string(s: &SoundRef) -> String {
    let tail = if let Some(a) = s.asterisk {
        format!(
            ";*{}",
            if a.fract() == 0.0 {
                format!("{}", a as u64)
            } else {
                format!("{}", a)
            }
        )
    } else if let Some(d) = s.delay {
        format!(";{}", d)
    } else {
        String::new()
    };
    format!("{{{}{}}}", s.name, tail)
}

pub fn method_to_string(m: &MethodSpec) -> String {
    match m.duration {
        Some(d) => format!("<{}={}>", m.method, d),
        None => format!("<{}>", m.method),
    }
}

fn parse_char_refs(s: &str) -> EfResult<Vec<CharacterRef>> {
    let mut out = vec![];
    for part in s.split(',') {
        let part = part.trim();
        if part.is_empty() {
            continue;
        }
        let caps = re_char()
            .captures(part)
            .ok_or_else(|| EfError::new("E_CHAR", format!("无法解析角色框内容: {}", part)))?;
        let name = caps.get(1).unwrap().as_str().trim().to_string();
        let alpha = caps.get(2).and_then(|m| {
            if m.as_str().is_empty() {
                None
            } else {
                m.as_str().parse().ok()
            }
        });
        let subtype = caps.get(3).map(|m| m.as_str().to_string());
        out.push(CharacterRef {
            name,
            subtype,
            alpha,
        });
    }
    if out.is_empty() {
        Err(EfError::new("E_CHAR", "空角色框"))
    } else if out.len() > MAX_DYNAMIC_CHARACTERS {
        // 原版回声工坊只有 Am1/Am2/Am3（超过 3 个报 2muchChara）；
        // 摸工坊把同屏角色扩展到最多 10 个（Am1…Am10），仍按角色槽位逐人绘制，
        // 不会把超出 3 人的角色偷换成常驻立绘。
        Err(EfError::new(
            "E_CHAR_MAX",
            format!(
                "一行最多 {} 个角色（支持 Am1–Am{} 槽位），收到 {} 个",
                MAX_DYNAMIC_CHARACTERS,
                MAX_DYNAMIC_CHARACTERS,
                out.len()
            ),
        ))
    } else {
        Ok(out)
    }
}

/// 解析位置表达式：名字 / 名字[r,c] / (x,y)，可接一次 +- 运算
pub fn parse_pos_expr(s: &str) -> EfResult<PosExpr> {
    let s = s.trim();
    // 找顶层 +/-（括号外）
    let mut depth = 0i32;
    let mut op_pos = None;
    for (i, ch) in s.char_indices() {
        match ch {
            '(' | '[' => depth += 1,
            ')' | ']' => depth -= 1,
            '+' | '-' if depth == 0 && i > 0 => {
                op_pos = Some((i, ch));
                break;
            }
            _ => {}
        }
    }
    if let Some((i, op)) = op_pos {
        let left = parse_pos_atom(&s[..i])?;
        let right = parse_pos_atom(&s[i + 1..])?;
        return Ok(PosExpr::Binary(
            Box::new(left),
            if op == '+' { PosOp::Add } else { PosOp::Sub },
            Box::new(right),
        ));
    }
    parse_pos_atom(s)
}

fn parse_pos_atom(s: &str) -> EfResult<PosExpr> {
    let s = s.trim();
    if !re_pos_atom().is_match(s) {
        return Err(EfError::new("E_POS", format!("无法解析位置表达式: {}", s)));
    }
    if let Some(inner) = s.strip_prefix('(').and_then(|x| x.strip_suffix(')')) {
        let nums: Vec<&str> = inner.split(',').map(|x| x.trim()).collect();
        let x = nums
            .first()
            .and_then(|v| v.parse().ok())
            .ok_or_else(|| EfError::new("E_POS", "元组 x 非数字"))?;
        let y = nums
            .get(1)
            .and_then(|v| v.parse().ok())
            .ok_or_else(|| EfError::new("E_POS", "元组 y 非数字"))?;
        return Ok(PosExpr::Tuple(x, y));
    }
    // 纯方括号 [x,y]：回声工坊里表示绝对坐标（可为负，例如把立绘移出画面）
    if s.starts_with('[') && s.ends_with(']') {
        let inner = &s[1..s.len() - 1];
        let nums: Vec<&str> = inner.split(',').map(|x| x.trim()).collect();
        let x = nums
            .first()
            .and_then(|v| v.parse().ok())
            .ok_or_else(|| EfError::new("E_POS", "坐标 x 非数字"))?;
        let y = nums
            .get(1)
            .and_then(|v| v.parse().ok())
            .ok_or_else(|| EfError::new("E_POS", "坐标 y 非数字"))?;
        return Ok(PosExpr::Bracket(x, y));
    }
    if let Some(bracket) = s.find('[') {
        let name = s[..bracket].trim().to_string();
        let inner = s[bracket + 1..].trim_end_matches(']').trim();
        let nums: Vec<&str> = inner.split(',').map(|x| x.trim()).collect();
        let r = nums
            .first()
            .and_then(|v| v.parse().ok())
            .ok_or_else(|| EfError::new("E_POS", "下标行非数字"))?;
        let c = nums
            .get(1)
            .and_then(|v| v.parse().ok())
            .ok_or_else(|| EfError::new("E_POS", "下标列非数字"))?;
        return Ok(PosExpr::Grid(name, r, c));
    }
    Ok(PosExpr::Name(s.to_string()))
}

/// 从文本尾巴剥离所有 `{...}` 音效框。返回 (纯文本, 音效列表)。
fn strip_sounds(text: &str) -> (String, Vec<SoundRef>) {
    let mut rest = text.to_string();
    let mut sounds = vec![];
    loop {
        let trimmed = rest.trim_end();
        if !trimmed.ends_with('}') {
            break;
        }
        let Some(open) = trimmed.rfind('{') else {
            break;
        };
        if let Ok(s) = parse_sound(&trimmed[open..]) {
            sounds.push(s);
            rest = trimmed[..open].to_string();
        } else {
            break;
        }
    }
    sounds.reverse();
    (rest.trim_end().to_string(), sounds)
}

/// 从文本尾巴剥离文本效果 `<...>`
fn strip_text_effect(text: &str) -> (String, Option<MethodSpec>) {
    let trimmed = text.trim_end();
    if trimmed.ends_with('>') {
        if let Some(open) = trimmed.rfind('<') {
            if let Ok(Some(m)) = parse_method(&trimmed[open..]) {
                return (trimmed[..open].trim_end().to_string(), Some(m));
            }
        }
    }
    (text.to_string(), None)
}

fn parse_setting_value(target: &str, raw: &str) -> EfResult<SettingValue> {
    use crate::model::SettingValueType as T;
    let v = raw.trim();
    if v.starts_with('<') && v.ends_with('>') {
        return Ok(SettingValue::method(parse_method(v)?.unwrap_or(
            MethodSpec {
                method: "default".into(),
                duration: None,
            },
        )));
    }
    if crate::formulas::is_formula(v) {
        return Ok(SettingValue {
            value_type: T::Function,
            value: serde_json::Value::String(v.to_string()),
        });
    }
    if let Ok(n) = v.parse::<i64>() {
        return Ok(SettingValue {
            value_type: T::Digit,
            value: serde_json::Value::Number(n.into()),
        });
    }
    if re_float().is_match(v) {
        if let Ok(f) = v.parse::<f64>() {
            if let Some(num) = serde_json::Number::from_f64(f) {
                return Ok(SettingValue {
                    value_type: T::Float,
                    value: serde_json::Value::Number(num),
                });
            }
        }
    }
    let _ = target;
    Ok(SettingValue::text(v))
}

fn parse_inline_bubble(s: &str, diag: &mut Diagnostics, line: usize) -> Option<InlineBubble> {
    let s = s.trim();
    // 允许全角引号兼容
    // 只统一引号；不替换中文逗号（中文文本里逗号是正文内容，不能改）
    let normalized = s.replace(['“', '”'], "\"");
    let caps = re_bubble_inline().captures(&normalized)?;
    let te = caps
        .get(4)
        .and_then(|m| parse_method(m.as_str()).ok())
        .flatten();
    let _ = (diag, line);
    Some(InlineBubble {
        name: caps.get(1)?.as_str().trim().to_string(),
        header: caps.get(2)?.as_str().to_string(),
        main: caps.get(3)?.as_str().to_string(),
        text_effect: te,
    })
}

/// 把 EchoForge 新增的低门槛语法糖展开成回声工坊标准语法。
/// 只做行首展开，不碰正文；因此既有剧本完全不受影响。
pub fn expand_sugar(text: &str) -> String {
    text.lines()
        .map(expand_sugar_line)
        .collect::<Vec<_>>()
        .join("\n")
}

/// 单行的语法糖展开（`expand_sugar` 的行级实现）。
pub fn expand_sugar_line(line: &str) -> String {
    let t = line.trim_start();
    if let Some(rest) = t.strip_prefix("@say ") {
        // @say 角色: 文本  ->  [角色]:文本
        if let Some((who, what)) = rest.split_once(':') {
            format!("[{}]:{}", who.trim(), what.trim_start())
        } else {
            line.to_string()
        }
    } else if let Some(rest) = t.strip_prefix("@bg ") {
        format!("<background>:{}", rest.trim())
    } else if let Some(rest) = t.strip_prefix("@wait ") {
        format!("<wait>:{}", rest.trim())
    } else if let Some(rest) = t.strip_prefix("@bgm ") {
        format!("<BGM>:{}", rest.trim())
    } else {
        line.to_string()
    }
}

/// 解析整份 .rgl。非致命错误进 diagnostics，尽量继续解析后续行。
///
/// 每行同时产出两份视图：
/// - `Statement::echo`：原版 `RplGenLog.parser()` 的 section dict（逐字段保真，见 `echo_log`）；
/// - `Statement::kind`：编译期 IR，供 `timeline` 消费（取值更宽松，便于诊断与渲染）。
pub fn parse_rgl_with_diags(text: &str) -> (Vec<Statement>, Diagnostics) {
    let mut out = vec![];
    let mut diag = Diagnostics::default();
    // 清除 UTF-8 BOM；行切分与原版一致（只去掉行尾 \n，空行保留）
    let lines = crate::echo_log::split_lines(text);
    for (idx, raw_line) in lines.into_iter().enumerate() {
        out.push(parse_script_line(raw_line, idx + 1, &mut diag));
    }
    (out, diag)
}

// 声音标签仅在角色头中有意义。正文、文字效果、星标及媒体路径原样保留。
// 声音计划读原稿。这里只抽取排版所需的行，不能把音效当成视觉 method。
pub(crate) fn sound_header(line: &str) -> Option<String> {
    static_re!(directive, r"^<(?:全局\s*[:：]\s*(?:音效魔术|节奏音)\s*[=＝]|音效预设\s*[:：]|(?i:global)\s*[:：]\s*(?i:soundmagic|beat)\s*[=＝]|(?i:soundpreset)\s*[:：])[^<>]+>$");
    static_re!(head, r"^(\[[^\]]+\])((?:<[^<>]+>)*)\\?[:：]");
    static_re!(sound, r"<(?:音效魔术|节奏音|(?i:soundmagic)|(?i:beat))\s*[=＝][^<>]+>");
    let t = line.trim();
    if t.starts_with('<') && directive().is_match(t) {
        return Some(format!("# {t}"));
    }
    let lower = t.to_ascii_lowercase();
    if !t.starts_with('[')
        || !t.contains("音效魔术")
            && !t.contains("节奏音")
            && !lower.contains("soundmagic")
            && !lower.contains("soundpreset")
            && !lower.contains("beat")
            && !t.contains('：')
            && !t.contains("\\:")
    {
        return None;
    }
    let caps = head().captures(t)?;
    let tags = sound().replace_all(&caps[2], "");
    let end = caps.get(0)?.end();
    if tags.len() == caps[2].len() && t[..end].ends_with(':') && !t[..end].ends_with("\\:") {
        return None;
    }
    Some(format!("{}{}:{}", &caps[1], tags, &t[end..]))
}

/// 全量与预览共用同一个行解析器，保留绝对行号、原版 section 和语法糖。
pub(crate) fn parse_script_line(raw_line: &str, line_no: usize, diag: &mut Diagnostics) -> Statement {
    let expanded = expand_sugar_line(raw_line);
    let raw = expanded.trim_end_matches('\r').to_string();
    // 原版视角：不 trim 行内空白
    let visual = sound_header(&expanded);
    let view = visual.as_deref().unwrap_or(&expanded);
    let echo = crate::echo_log::parse_line_section(view);
    let t = view.trim();
    let kind = match parse_line(t, diag, line_no) {
        Ok(k) => k,
        Err(e) => {
            diag.error(e.at(line_no));
            // 出错的行保留为注释，保证行号不漂移（重要：结构键用绝对行号）
            StatementKind::Comment {
                text: raw.clone(),
                section: None,
            }
        }
    };
    Statement {
        line: line_no,
        raw,
        kind,
        echo: Some(echo),
    }
}

pub fn parse_rgl(text: &str) -> EfResult<Vec<Statement>> {
    let (stmts, diag) = parse_rgl_with_diags(text);
    if let Some(e) = diag.errors.into_iter().next() {
        Err(e)
    } else {
        Ok(stmts)
    }
}

fn parse_line(t: &str, diag: &mut Diagnostics, line: usize) -> EfResult<StatementKind> {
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sound_headers_keep_dialogue_and_line_numbers() {
        let text = "<音效预设:夜巡=机器人 强度=80>\n<全局:音效魔术=夜巡>\n[小明]<音效魔术=牛头人><cross=3><节奏音=木鱼>:你好<w2w=2>{'@/试音.wav';*2}\n[小青]\\:照常\n[甲]：正文<音效魔术=机器人>在此";
        let stmts = parse_rgl(text).unwrap();
        assert_eq!(stmts.len(), 5);
        assert_eq!(stmts[2].line, 3);
        assert_eq!(stmts[2].raw, text.lines().nth(2).unwrap());
        let plain = parse_rgl("[小明]<cross=3>:你好<w2w=2>{'@/试音.wav';*2}").unwrap();
        assert_eq!(stmts[2].kind, plain[0].kind);
        assert_eq!(stmts[2].echo, plain[0].echo);
        assert_eq!(stmts[3].kind, parse_rgl("[小青]:照常").unwrap()[0].kind);
        let sound = &crate::echo_log::sound_paths(text)[0];
        assert_eq!(&text[sound.span.clone()], "@/试音.wav");
        assert!(matches!(&stmts[4].kind, StatementKind::Dialog {text, ..} if text == "正文<音效魔术=机器人>在此"));
        let log = crate::rgpj::log_struct(text).unwrap();
        assert!(log["2"]["content"].as_str().unwrap().contains(&stmts[2].raw));
    }

    #[test]
    fn english_sound_headers_keep_dialogue_and_line_numbers() {
        let text = "<soundpreset:nightwatch=机器人 mix=80>\n<global:soundmagic=nightwatch>\n[小明]<soundmagic=机器人><cross=3><beat=森林语 every=3 mode=replace>:你好<w2w=2>{'@/试音.wav';*2}\n[小青]\\:照常\n[甲]:正文<beat=森林语>在此";
        let stmts = parse_rgl(text).unwrap();
        assert_eq!(stmts.len(), 5);
        assert_eq!(stmts[2].line, 3);
        let plain = parse_rgl("[小明]<cross=3>:你好<w2w=2>{'@/试音.wav';*2}").unwrap();
        assert_eq!(stmts[2].kind, plain[0].kind);
        assert_eq!(stmts[2].echo, plain[0].echo);
        assert_eq!(stmts[3].kind, parse_rgl("[小青]:照常").unwrap()[0].kind);
        assert!(matches!(&stmts[4].kind, StatementKind::Dialog {text, ..} if text == "正文<beat=森林语>在此"));
    }

    #[test]
    fn parse_basic_dialog() {
        let s = "[KP]<black=30>:你好<w2w=2>{音效;5}";
        let k = parse_line(s, &mut Diagnostics::default(), 1).unwrap();
        match k {
            StatementKind::Dialog {
                characters,
                inline_method,
                text,
                text_effect,
                sounds,
            } => {
                assert_eq!(characters[0].name, "KP");
                assert_eq!(inline_method.unwrap().method, "black");
                assert_eq!(text, "你好");
                assert_eq!(text_effect.unwrap().method, "w2w");
                assert_eq!(sounds[0].delay, Some(5));
            }
            _ => panic!("应为对话行"),
        }
    }

    #[test]
    fn parse_multi_char_and_subtype() {
        let s = "[张安翔(60).害怕,KP(30)]:测试";
        let k = parse_line(s, &mut Diagnostics::default(), 1).unwrap();
        match k {
            StatementKind::Dialog { characters, .. } => {
                assert_eq!(characters.len(), 2);
                assert_eq!(characters[0].subtype.as_deref(), Some("害怕"));
                assert_eq!(characters[0].alpha, Some(60));
                assert_eq!(characters[1].name, "KP");
            }
            _ => panic!("应为对话行"),
        }
    }

    #[test]
    fn parse_pos_expressions() {
        match parse_pos_expr("KP立绘位置 - (100,100)").unwrap() {
            PosExpr::Binary(_, PosOp::Sub, _) => {}
            _ => panic!("应为二元表达式"),
        }
        match parse_pos_expr("位置网格[7,3]").unwrap() {
            PosExpr::Grid(n, r, c) => {
                assert_eq!(n, "位置网格");
                assert_eq!((r, c), (7, 3));
            }
            _ => panic!("应为下标表达式"),
        }
    }

    #[test]
    fn parse_all_line_types() {
        let text = r#"#s 测试
<set:bg_method_default>:<cross=30>
<background>:black
[BGM]:stop
<wait>:100
<dice>:(试验,100,30,21)
<hitpoint>:(张安翔,10,10,7)
<table:张安翔.Header>:标题
<move:KP立绘位置>:位置网格[7,3]
<clear>:聊天窗
<animation>:NA
<background><push=30>:背景2
<animation><black_pass_up_major=30>:(张安翔,果汁)
#e"#;
        let (stmts, diag) = parse_rgl_with_diags(text);
        assert!(diag.errors.is_empty(), "{:?}", diag.errors);
        let types: Vec<_> = stmts.iter().map(|s| s.type_name()).collect();
        assert!(types.contains(&"set"));
        assert!(types.contains(&"wait"));
        assert!(types.contains(&"dice"));
        assert!(types.contains(&"hitpoint"));
        assert!(types.contains(&"move"));
        assert_eq!(stmts.len(), 14);
    }

    #[test]
    fn sugar_expands_to_compatible() {
        let s = "@say KP:你好\n@bg 背景1\n@wait 60\n@bgm stop";
        let stmts = parse_rgl(s).unwrap();
        assert_eq!(stmts.len(), 4);
        match &stmts[0].kind {
            StatementKind::Dialog {
                characters, text, ..
            } => {
                assert_eq!(characters[0].name, "KP");
                assert_eq!(text, "你好");
            }
            _ => panic!("语法糖未展开为对话行"),
        }
        assert_eq!(stmts[1].type_name(), "place");
        assert_eq!(stmts[2].type_name(), "wait");
        assert_eq!(stmts[3].type_name(), "music");
    }

    #[test]
    fn line_numbers_stay_absolute() {
        let text = "# 注释\n\n[KP]:你好\n";
        let stmts = parse_rgl(text).unwrap();
        assert_eq!(
            stmts.iter().map(|s| s.line).collect::<Vec<_>>(),
            vec![1, 2, 3]
        );
    }

    #[test]
    fn up_to_ten_characters_are_accepted_and_eleven_rejected() {
        let (stmts, diag) = parse_rgl_with_diags("[甲,乙,丙,丁,戊,己,庚,辛,壬,癸]:十人同屏");
        assert!(
            !diag.errors.iter().any(|e| e.code == "E_CHAR_MAX"),
            "10 个角色应被接受：{:?}",
            diag.errors
        );
        match &stmts[0].kind {
            StatementKind::Dialog { characters, .. } => assert_eq!(characters.len(), 10),
            other => panic!("应为对话语句：{other:?}"),
        }
        let (_, diag) = parse_rgl_with_diags("[甲,乙,丙,丁,戊,己,庚,辛,壬,癸,子]:超员");
        assert!(
            diag.errors.iter().any(|e| e.code == "E_CHAR_MAX"),
            "超过 10 个角色应报 E_CHAR_MAX：{:?}",
            diag.errors
        );
    }
    #[test]
    fn interactive_named_subcommand_syntax() {
        for (line, want) in [
            ("<interactive:turn>:weaken=dim", "turn,weaken=dim"),
            ("<interactive:turn>:on", "turn,on"),
            ("<interactive:turn>:off", "turn,off"),
            ("<interactive:turn:settings>:major=left,weaken=dim", "turn:settings,major=left,weaken=dim"),
            ("<interactive:host:settings>:host=甲,major=right", "host:settings,host=甲,major=right"),
            ("<interactive:settings>:single", "settings,single"),
            ("<interactive:settings>:double", "settings,double"),
            ("<interactive:host>:host=甲,major=left", "host,host=甲,major=left"),
            ("<interactive:mirror>:side=left,flip=1", "mirror,side=left,flip=1"),
            ("<interactive:clear>:", "clear"),
            ("<interactive:off>:", "off"),
        ] {
            let stmt = parse_script_line(line, 1, &mut Diagnostics::default());
            match stmt.kind {
                StatementKind::Extension { name, body } => {
                    assert_eq!(name, "interactive");
                    assert_eq!(body, want, "{line}");
                }
                other => panic!("{line} 应为 interactive 扩展，实际 {other:?}"),
            }
        }
        // 旧的无子命令写法已移除
        assert!(crate::syntax::parse_rgl("<interactive>:mode=host,host=甲").is_err());
    }

}
