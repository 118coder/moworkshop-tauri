//! 将本机语音导出为真实 WAV。只处理普通台词尾部音效，不重排原稿里的文字、富文本或时轴注释。
use super::*;
use moworkshop_kernel::richtext::plain_text;

#[cfg(windows)]
mod system {
    use super::*;
    use windows::{
        core::{Result as WinResult, HSTRING},
        Media::SpeechSynthesis::SpeechSynthesizer as Synth,
        Storage::Streams::DataReader,
        Win32::System::WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED},
    };
    // 不在短命 HTTP 线程上反复拆装 WinRT。枚举和合成共用同一个 MTA，
    // 只把普通 Rust 数据返回给调用者，限制积压，避免并发加载多个语音引擎。
    use std::sync::{mpsc, OnceLock};
    type Job = Box<dyn FnOnce(Result<(), String>) + Send>;
    fn worker<T: Send + 'static>(
        f: impl FnOnce() -> WinResult<T> + Send + 'static,
    ) -> Result<T, String> {
        static POOL: OnceLock<Result<mpsc::SyncSender<Job>, String>> = OnceLock::new();
        let jobs = POOL
            .get_or_init(|| {
                let (tx, rx) = mpsc::sync_channel::<Job>(8);
                std::thread::Builder::new()
                    .name("本机配音".into())
                    .stack_size(8 * 1024 * 1024)
                    .spawn(move || {
                        let apartment = init();
                        for job in rx {
                            job(apartment.as_ref().map(|_| ()).map_err(|e| e.to_string()));
                        }
                    })
                    .map_err(|e| e.to_string())?;
                Ok(tx)
            })
            .as_ref()
            .map_err(Clone::clone)?;
        let (reply, answer) = mpsc::sync_channel(1);
        jobs.try_send(Box::new(move |ready| {
            let _ = reply.send(ready.and_then(|_| f().map_err(|e| e.to_string())));
        }))
        .map_err(|_| "配音队列繁忙或不可用，请稍后重试")?;
        answer
            .recv_timeout(std::time::Duration::from_secs(50))
            .map_err(|_| "本机语音未在 50 秒内完成，请缩短句子")?
    }
    struct Apartment;
    impl Drop for Apartment {
        fn drop(&mut self) {
            unsafe { RoUninitialize() }
        }
    }
    fn init() -> WinResult<Apartment> {
        unsafe { RoInitialize(RO_INIT_MULTITHREADED)? };
        Ok(Apartment)
    }
    fn catalog() -> WinResult<Vec<Value>> {
        let list = Synth::AllVoices()?;
        let mut out = vec![];
        for i in 0..list.Size()? {
            let v = list.GetAt(i)?;
            out.push(
                json!({"name":v.DisplayName()?.to_string(),"language":v.Language()?.to_string()}),
            );
        }
        Ok(out)
    }
    pub fn voices() -> Result<Vec<Value>, String> {
        worker(catalog).map_err(|e| format!("无法枚举本机音源：{e}"))
    }
    fn synth(text: &str, voice: &str, rate: f64, pitch: f64) -> WinResult<Vec<u8>> {
        let s = Synth::new()?;
        let voices = Synth::AllVoices()?;
        let mut found = false;
        for i in 0..voices.Size()? {
            let v = voices.GetAt(i)?;
            if v.DisplayName()?.to_string() == voice {
                s.SetVoice(&v)?;
                found = true;
                break;
            }
        }
        if !found {
            return Err(windows::core::Error::new(
                windows::core::HRESULT(0x80070057u32 as i32),
                "音源已不可用",
            ));
        }
        let opt = s.Options()?;
        opt.SetSpeakingRate(rate)?;
        opt.SetAudioPitch(pitch)?;
        // 仅纯文本，不解释外部 SSML。
        let stream = s
            .SynthesizeTextToStreamAsync(&HSTRING::from(text))?
            .join()?;
        let size = stream.Size()?;
        if !(44..=32 * 1024 * 1024).contains(&size) {
            return Ok(vec![]);
        }
        let input = stream.GetInputStreamAt(0)?;
        let reader = DataReader::CreateDataReader(&input)?;
        let len = reader.LoadAsync(size as u32)?.join()?;
        if len as u64 != size {
            return Ok(vec![]);
        }
        let mut data = vec![0; len as usize];
        reader.ReadBytes(&mut data)?;
        Ok(data)
    }
    pub fn render(text: &str, voice: &str, rate: f64, pitch: f64) -> Result<Vec<u8>, String> {
        let (text, voice) = (text.to_owned(), voice.to_owned());
        worker(move || synth(&text, &voice, rate, pitch))
            .map_err(|e| format!("本机语音合成失败：{e}"))
    }
}
#[cfg(not(windows))]
mod system {
    use super::*;
    pub fn voices() -> Result<Vec<Value>, String> {
        Ok(vec![])
    }
    pub fn render(_: &str, _: &str, _: f64, _: f64) -> Result<Vec<u8>, String> {
        Err("当前平台不支持 Windows 本机合成".into())
    }
}

pub fn catalog() -> Value {
    match system::voices() {
        Ok(voices) => {
            json!({"available":!voices.is_empty(),"voices":voices,"engine":"Windows.Media.SpeechSynthesis","reason":if voices.is_empty(){"请在 Windows 语言设置中添加语音包"}else{""}})
        }
        Err(reason) => {
            json!({"available":false,"voices":[],"engine":"Windows.Media.SpeechSynthesis","reason":reason})
        }
    }
}

fn wave_seconds(data: &[u8]) -> Result<f64, String> {
    let bad = "音频不完整或不是有效的 PCM WAV";
    if data.get(..4) != Some(b"RIFF") || data.get(8..12) != Some(b"WAVE") {
        return Err(bad.into());
    }
    let mut pos = 12;
    let mut bytes_per_sec = 0;
    let mut audio = 0;
    while let Some(h) = data.get(pos..pos + 8) {
        let n = u32::from_le_bytes(h[4..8].try_into().unwrap()) as usize;
        let chunk = data.get(pos + 8..pos + 8 + n).ok_or(bad)?;
        if &h[..4] == b"fmt " && n >= 16 && chunk[..2] == [1, 0] {
            bytes_per_sec = u32::from_le_bytes(chunk[8..12].try_into().unwrap());
        }
        if &h[..4] == b"data" {
            audio = n;
        }
        pos += 8 + n + n % 2;
    }
    if bytes_per_sec == 0 || audio == 0 {
        return Err(bad.into());
    }
    Ok(((audio as f64 / bytes_per_sec as f64) * 1000.).ceil() / 1000.)
}

pub fn directory(app: &App) -> PathBuf {
    app.projects.join(".moworkshop").join("voice")
}
fn save(app: &App, wave: &[u8]) -> Result<String, String> {
    let dir = directory(app);
    fs::create_dir_all(&dir).map_err(|e| format!("创建配音目录失败：{e}"))?;
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let file =
        std::path::absolute(dir.join(format!("mw-{stamp:x}.wav"))).map_err(|e| e.to_string())?;
    let path = file
        .to_str()
        .ok_or("配音目录需要有效的 UTF-8 路径")?
        .replace('\\', "/");
    if path.contains(['\'', ';', '{', '}', '\r', '\n']) {
        return Err("配音目录包含剧本保留字符，请换一个工程副本目录".into());
    }
    let mut f = fs::File::create_new(&file).map_err(|e| format!("无法新建配音：{e}"))?;
    if let Err(e) = f.write_all(wave).and_then(|_| f.sync_all()) {
        drop(f);
        let _ = fs::remove_file(file);
        return Err(format!("配音写入失败：{e}"));
    }
    Ok(path)
}

fn marked(raw: &str) -> Option<(usize, usize)> {
    let mut rest = raw.trim_end();
    while rest.ends_with('}') {
        let i = rest.rfind('{')?;
        if rest[i..].starts_with("{*") {
            return Some((i, rest.len()));
        }
        rest = rest[..i].trim_end();
    }
    None
}
fn row(table: &CharacterTable, line: usize, raw: &str, mask: &str) -> Option<Value> {
    let (statements, _) = syntax::parse_rgl_with_diags(raw);
    let StatementKind::Dialog {
        characters,
        text,
        sounds,
        ..
    } = &statements.first()?.kind
    else {
        return None;
    };
    let first = characters.first()?;
    let cast = table.get_char(&first.name, first.subtype.as_deref());
    let field = |k: &str| cast.and_then(|r| r.get(k)).unwrap_or("");
    let number = |k: &str| field(k).parse::<i32>().unwrap_or(0).clamp(-500, 500);
    let mark = marked(raw);
    let mut speech = plain_text(text);
    if let Some((a, b)) = mark {
        let hint = raw[a + 2..b - 1].trim();
        if !hint.is_empty() && hint.parse::<f64>().is_err() {
            speech = plain_text(hint);
        }
    }
    speech.retain(|c| !mask.contains(c));
    let speech = speech.split_whitespace().collect::<Vec<_>>().join(" ");
    let recorded = sounds.iter().any(|s| {
        let name = s
            .name
            .trim_matches(['\'', '"'])
            .replace('\\', "/")
            .to_lowercase();
        (s.asterisk.is_some() && name != "na" && !name.is_empty())
            || name.contains("/voice/")
            || name.contains("/convert/")
    });
    let reason = if recorded {
        "已有配音"
    } else if sounds.iter().filter(|s| s.name.starts_with('*')).count() > 1 {
        "多个星标"
    } else if speech.is_empty() {
        "正文为空"
    } else if speech.chars().count() > 500 {
        "单句超过 500 字，请先拆句"
    } else if sounds.iter().any(|s| s.asterisk.is_some()) {
        "已有星标时长"
    } else if raw.contains(";*") {
        "已有音频或计时标记"
    } else {
        ""
    };
    Some(
        json!({"line":line,"speaker":first.name,"subtype":first.subtype.as_deref().unwrap_or("default"),"text":speech,"marked":mark.is_some(),"reason":reason,"configuredVoice":field("Voice"),"speechRate":number("SpeechRate"),"pitchRate":number("PitchRate")}),
    )
}
pub(super) fn quiet(doc: &ProjectDoc) -> bool {
    doc.rgl
        .lines()
        .map(|r| r.trim().trim_start_matches('\u{feff}'))
        .take_while(|r| r.is_empty() || r.starts_with('#'))
        .any(|r| {
            r.strip_prefix('#').is_some_and(|s| {
                s.trim_start()
                    .strip_prefix("[本集不自动朗读]")
                    .is_some_and(|tail| tail.is_empty() || tail.starts_with(char::is_whitespace))
            })
        })
}
pub fn plan(doc: &ProjectDoc, start: usize, limit: usize, mask: &str) -> Result<Value, String> {
    let table = if doc.chars.trim().is_empty() {
        CharacterTable::default()
    } else {
        kmedia::parse_char_table_tsv(&doc.chars).map_err(|e| e.to_string())?
    };
    let lines = doc.rgl.split('\n').count();
    let items = doc
        .rgl
        .split('\n')
        .enumerate()
        .skip(start - 1)
        .take(limit)
        .filter(|(_, r)| {
            r.trim_start()
                .trim_start_matches('\u{feff}')
                .starts_with('[')
        })
        .filter_map(|(i, r)| row(&table, i + 1, r, mask))
        .collect::<Vec<_>>();
    Ok(
        json!({"items":items,"totalLines":lines,"nextLine":if start+limit<=lines{start+limit}else{0},"quiet":quiet(doc)}),
    )
}
fn choose(voices: &[Value], configured: &str, text: &str) -> Result<String, String> {
    let target = configured
        .trim()
        .strip_prefix("System::")
        .unwrap_or(configured.trim());
    if voices.is_empty() {
        return Err("本机未安装可用语音包".into());
    }
    let lang = if text.chars().any(|c| ('\u{3400}'..='\u{9fff}').contains(&c)) {
        "zh"
    } else {
        "en"
    };
    let name = |v: &Value| v["name"].as_str().unwrap_or_default().to_owned();
    if matches!(target, "" | "NA" | "auto") {
        let v = voices
            .iter()
            .find(|v| v["language"].as_str().unwrap_or("").starts_with(lang))
            .ok_or_else(|| format!("没有 {lang} 语音包，请明确指定本机音源"))?;
        return Ok(name(v));
    }
    voices
        .iter()
        .find(|v| name(v).eq_ignore_ascii_case(target))
        .map(name)
        .ok_or_else(|| "角色音源不在本机列表，请显式选择本机音源或 auto；不会调用云服务".into())
}

pub fn take(app: &App, doc: &mut ProjectDoc, line: usize, args: &Value) -> Result<Value, String> {
    if quiet(doc) {
        return Err("本集不自动朗读，禁止批量生成配音；可使用单句试听".into());
    }
    let raw = doc.rgl.split('\n').nth(line - 1).ok_or("行号越界")?;
    let table = if doc.chars.trim().is_empty() {
        CharacterTable::default()
    } else {
        kmedia::parse_char_table_tsv(&doc.chars).map_err(|e| e.to_string())?
    };
    let item = row(
        &table,
        line,
        raw,
        args["maskedSymbols"].as_str().unwrap_or_default(),
    )
    .ok_or("只能给对白行配音")?;
    if item["reason"] != "" {
        return Err(format!(
            "第 {line} 行：{}，不会覆盖",
            item["reason"].as_str().unwrap()
        ));
    }
    let text = item["text"].as_str().unwrap();
    let mode = args["voice"]
        .as_str()
        .unwrap_or(item["configuredVoice"].as_str().unwrap());
    let rate = args["rate"]
        .as_f64()
        .unwrap_or_else(|| (1. + item["speechRate"].as_f64().unwrap() / 500.).clamp(0.5, 2.));
    let pitch = args["pitch"]
        .as_f64()
        .unwrap_or_else(|| (1. + item["pitchRate"].as_f64().unwrap() / 100.).clamp(0.5, 2.));
    let apply = args["apply"] == true;
    let dry = args["generate"] != true;
    if apply && (dry || args.get("doc").is_some()) {
        return Err("回填当前快照请用 generate:true、apply:true，且不传 doc".into());
    }
    let mut result = json!({"line":line,"speaker":item["speaker"],"text":text,"rate":rate,"pitch":pitch,"voice":mode,"path":"","seconds":0.0,"replacement":raw,"applied":false,"generated":false});
    if dry {
        return Ok(result);
    }
    let voices = system::voices()?;
    let voice = choose(&voices, mode, text)?;
    let wave = system::render(text, &voice, rate, pitch)?;
    let seconds = wave_seconds(&wave)?;
    let path = save(app, &wave)?;
    let tag = format!("{{'{path}';*{seconds}}}");
    let (a, b) = marked(raw).unwrap_or_else(|| {
        let end = raw.trim_end().len();
        (end, end)
    });
    let replacement = format!("{}{}{}", &raw[..a], tag, &raw[b..]);
    if apply {
        let mut rows: Vec<_> = doc.rgl.split('\n').collect();
        rows[line - 1] = &replacement;
        doc.rgl = rows.join("\n");
    }
    result["replacement"] = json!(replacement);
    result["path"] = json!(path);
    result["seconds"] = json!(seconds);
    result["voice"] = json!(voice);
    result["generated"] = json!(true);
    result["applied"] = json!(apply);
    Ok(result)
}
