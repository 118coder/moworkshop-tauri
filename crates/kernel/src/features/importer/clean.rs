//! 表情清理、发言清洗与安全字面量转换。

/// 对齐 Echo `Utils.remove_emojis()`（`emoji.replace_emoji(text, replace='')`）：
/// 去掉 Unicode 表情符号及其变体选择符/零宽连接符/肤色修饰/键帽组合符。
pub fn remove_emojis(text: &str) -> String {
    fn is_emoji_char(c: char) -> bool {
        matches!(
            c as u32,
            0x00A9
                | 0x00AE
                | 0x203C
                | 0x2049
                | 0x2122
                | 0x2139
                | 0x3030
                | 0x303D
                | 0x3297
                | 0x3299
                | 0x231A..=0x231B
                | 0x23E9..=0x23EC
                | 0x23F0
                | 0x23F3
                | 0x25AA..=0x25AB
                | 0x25B6
                | 0x25C0
                | 0x25FB..=0x25FE
                | 0x2600..=0x27BF
                | 0x2934..=0x2935
                | 0x2B05..=0x2B07
                | 0x2B1B..=0x2B1C
                | 0x2B50
                | 0x2B55
                | 0x1F000..=0x1FAFF
        )
    }
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::new();
    let mut i = 0;
    let mut prev_emoji = false;
    while i < chars.len() {
        let c = chars[i];
        if c == '\u{200D}' {
            i += 1;
            continue;
        }
        if c == '\u{FE0F}' || c == '\u{FE0E}' {
            let keycap = chars.get(i + 1) == Some(&'\u{20E3}');
            if prev_emoji || keycap {
                i += 1;
                continue;
            }
        }
        if c == '\u{20E3}' {
            if out
                .chars()
                .last()
                .is_some_and(|p| p.is_ascii_digit() || p == '#' || p == '*')
            {
                out.pop();
            }
            i += 1;
            prev_emoji = false;
            continue;
        }
        if is_emoji_char(c) {
            prev_emoji = true;
            i += 1;
            continue;
        }
        prev_emoji = false;
        out.push(c);
        i += 1;
    }
    out
}

/// 对齐 Echo `GUI_Util.clear_speech()`：
/// 空串返回一个空格；去掉末尾一个换行；内部换行转为 `#`；移除双引号与反斜杠。
pub fn clean_speech(text: &str) -> String {
    if text.is_empty() {
        return " ".into();
    }
    let mut out = text.strip_suffix('\n').unwrap_or(text).to_string();
    if out.contains('\n') {
        out = out.replace('\n', "#");
    }
    if out.contains('"') {
        out = out.replace('"', "");
    }
    if out.contains('\\') {
        out = out.replace('\\', "");
    }
    out
}

fn literal_rgl_line(line: &str) -> String {
    line.chars()
        .filter(|&c| c != '"' && c != '\\')
        .map(|c| match c {
            '^' => '＾',
            '#' => '＃',
            '[' => '［',
            ']' => '］',
            '<' => '＜',
            '>' => '＞',
            '{' => '｛',
            '}' => '｝',
            c if c.is_control() => ' ',
            c => c,
        })
        .collect()
}

/// 多行发言写成 RGL 文本：换行使用 Echo 手动换行符 `#`（对应 clear_speech），
/// 其余仍按摸工坊安全规则把剧本控制符转成全角或空格，避免执行粘贴内容。
pub(super) fn speech_to_rgl(text: &str) -> String {
    let body = text.strip_suffix('\n').unwrap_or(text);
    body.split('\n')
        .map(literal_rgl_line)
        .collect::<Vec<_>>()
        .join("#")
}

pub fn literal(text: &str) -> String {
    text.chars()
        .map(|c| match c {
            '\n' => '^',
            '^' => '＾',
            '#' => '＃',
            '[' => '［',
            ']' => '］',
            '<' => '＜',
            '>' => '＞',
            '{' => '｛',
            '}' => '｝',
            c if c.is_control() => ' ',
            c => c,
        })
        .collect()
}
