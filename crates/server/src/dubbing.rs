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
            if v.DisplayName()? == voice {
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

use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use crate::audio_ops::{self, HttpClient};
use std::collections::BTreeMap;
use std::sync::{Mutex, OnceLock};

const VOICE_CATALOG_TSV: &str = include_str!("voice_catalog.tsv");

#[derive(Clone, Debug)]
struct CloudVoice {
    service: String,
    voice: String,
    desc_zh: String,
    desc_en: String,
    balance_db: f64,
    lang: String,
    styles: Vec<String>,
    roles: Vec<String>,
}

fn cloud_catalog_rows() -> &'static Vec<CloudVoice> {
    static CACHE: OnceLock<Vec<CloudVoice>> = OnceLock::new();
    CACHE.get_or_init(|| {
        let mut list = Vec::new();
        for (idx, line) in VOICE_CATALOG_TSV.lines().enumerate() {
            if idx == 0 || line.trim().is_empty() {
                continue;
            }
            let cols: Vec<&str> = line.split('\t').collect();
            if cols.len() < 8 {
                continue;
            }
            let split_csv = |s: &str| -> Vec<String> {
                s.split(',')
                    .map(|p| p.trim().to_string())
                    .filter(|p| !p.is_empty() && p != "0")
                    .collect()
            };
            list.push(CloudVoice {
                service: cols[0].trim().to_string(),
                voice: cols[1].trim().to_string(),
                desc_zh: cols[2].trim().to_string(),
                desc_en: cols[3].trim().to_string(),
                balance_db: cols[4].trim().parse::<f64>().unwrap_or(0.0),
                lang: cols[5].trim().to_string(),
                styles: split_csv(cols[6]),
                roles: split_csv(cols[7]),
            });
        }
        list
    })
}

fn cloud_voice_entry(service: &str, voice: &str) -> Option<&'static CloudVoice> {
    cloud_catalog_rows()
        .iter()
        .find(|v| v.service.eq_ignore_ascii_case(service) && v.voice == voice)
}

pub fn catalog() -> Value {
    let cloud: Vec<Value> = cloud_catalog_rows()
        .iter()
        .map(|v| {
            let spec = match v.service.as_str() {
                "Azure" => {
                    let st = v.styles.first().map(String::as_str).unwrap_or("general");
                    let rl = v.roles.first().map(String::as_str).unwrap_or("Default");
                    format!("Azure::{}:{}:1.0:{}", v.voice, st, rl)
                }
                svc => format!("{}::{}", svc, v.voice),
            };
            json!({
                "service": v.service,
                "voice": v.voice,
                "spec": spec,
                "description": v.desc_zh,
                "descriptionEn": v.desc_en,
                "balanceDb": v.balance_db,
                "lang": v.lang,
                "styles": v.styles,
                "roles": v.roles,
            })
        })
        .collect();
    match system::voices() {
        Ok(voices) => {
            json!({
                "available": true,
                "voices": voices,
                "cloudCatalog": cloud,
                "beats": ["Beats::dadada", "Beats::dududu", "Beats::kakaka", "Beats::zizizi"],
                "engine": "Windows.Media.SpeechSynthesis + EchoCloud/Beats",
                "reason": if voices.is_empty() { "本机无 Windows 离线语音包，可使用 Beats 节奏音或云端 BYOK TTS" } else { "" }
            })
        }
        Err(reason) => {
            json!({
                "available": true,
                "voices": [],
                "cloudCatalog": cloud,
                "beats": ["Beats::dadada", "Beats::dududu", "Beats::kakaka", "Beats::zizizi"],
                "engine": "EchoCloud/Beats",
                "reason": reason
            })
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

fn line_beats_char_sec(doc: &ProjectDoc, target_line: usize) -> f64 {
    let fps = doc.config.frame_rate.max(1) as f64;
    let mut tx_method = "all".to_string();
    let mut tx_dur = 5u64;
    let (stmts, _) = syntax::parse_rgl_with_diags(&doc.rgl);
    let mut line_effect: Option<(String, Option<u64>)> = None;
    for s in &stmts {
        if s.line > target_line {
            break;
        }
        match &s.kind {
            StatementKind::Set { target, value } => {
                if target == "tx_method_default" {
                    let raw = value.as_text();
                    let clean = raw
                        .trim()
                        .trim_matches(['\'', '"', '<', '>']);
                    if let Some((m, d)) = clean.split_once('=') {
                        tx_method = m.trim().to_string();
                        if let Ok(n) = d.trim().parse::<u64>() {
                            tx_dur = n;
                        }
                    } else if !clean.is_empty() {
                        tx_method = clean.to_string();
                    }
                } else if target == "tx_dur_default" {
                    let clean = value.as_text();
                    if let Ok(n) = clean.trim().parse::<u64>() {
                        tx_dur = n;
                    }
                }
            }
            StatementKind::Dialog {
                text_effect: Some(m),
                ..
            } if s.line == target_line => {
                line_effect = Some((m.method.clone(), m.duration));
            }
            _ => {}
        }
    }
    let (m, d) = match line_effect {
        Some((m, d)) => (m, d.unwrap_or(tx_dur)),
        None => (tx_method, tx_dur),
    };
    if m == "w2w" && d > 0 {
        d as f64 / fps
    } else if m == "all" {
        // 未指定逐字参数时，按默认 4 帧/字避免导出空静音音轨
        0.0
    } else {
        d as f64 / fps
    }
}

fn load_beat_unit_pcm(app: &App, doc: &ProjectDoc, spec: &str) -> Result<Vec<i16>, String> {
    let key = spec.trim();
    if let Some(se_name) = key.strip_prefix("SE-") {
        let media = moworkshop_kernel::media::parse_media_def(&doc.media)
            .map_err(|e| e.to_string())?;
        let m = media
            .iter()
            .find(|m| m.name == se_name && m.media_type == "Audio")
            .ok_or_else(|| format!("Beats::SE-{se_name} 在媒体库里找不到音效定义"))?;
        let fp = m
            .s("filepath")
            .ok_or_else(|| format!("音效媒体「{se_name}」缺少 filepath"))?;
        let resolved = asset_target(app, fp).map_err(|(_, _, e)| e)?;
        let pcm = audio_ops::decode_audio_file(&resolved)?;
        return Ok(audio_ops::resample_mono_48k(&pcm));
    }
    let wav_name = match key {
        "dadada" => "da.wav",
        "dududu" => "dang.wav",
        "kakaka" => "ka.wav",
        "zizizi" => "zi.wav",
        other => {
            return Err(format!(
                "不支持的 Beats 音源「{other}」，可选 dadada / dududu / kakaka / zizizi / SE-音效名"
            ));
        }
    };
    // 若当前工程根目录自带 ./assets/beats/<name>.wav，则优先读取真实文件，否则程序合成 48kHz PCM
    if let Ok(path) = asset_target(app, &format!("@/assets/beats/{wav_name}")) {
        if let Ok(pcm) = audio_ops::decode_audio_file(&path) {
            return Ok(audio_ops::resample_mono_48k(&pcm));
        }
    }
    Ok(audio_ops::synthesize_beat_unit(key))
}

fn now_unix_secs() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

type TokenCache = Mutex<BTreeMap<(String, String), (String, u64)>>;

struct CloudSynthReq<'a> {
    spec: &'a str,
    text: &'a str,
    sr_offset: i64,
    pr_offset: i64,
    explicit_balance: Option<f64>,
    trim_silence: bool,
    args: &'a Value,
}

fn cached_aliyun_token(
    client: &dyn HttpClient,
    akid: &str,
    aksecret: &str,
) -> Result<String, String> {
    static TOKENS: OnceLock<TokenCache> = OnceLock::new();
    let cache = TOKENS.get_or_init(|| Mutex::new(BTreeMap::new()));
    let now = now_unix_secs();
    let cache_key = (akid.to_string(), aksecret.to_string());
    if let Ok(guard) = cache.lock() {
        if let Some((tok, exp)) = guard.get(&cache_key) {
            if *exp > now + 120 {
                return Ok(tok.clone());
            }
        }
    }
    let nonce = format!("{}-{}", std::process::id(), now);
    let url = audio_ops::build_aliyun_create_token_url(akid, aksecret, now, &nonce);
    let resp = client.request("GET", &url, &[], None)?;
    if resp.status >= 400 {
        return Err(format!(
            "阿里云获取 Token 失败 HTTP {}：{}",
            resp.status,
            String::from_utf8_lossy(&resp.body)
        ));
    }
    let v: Value = serde_json::from_slice(&resp.body)
        .map_err(|e| format!("阿里云 Token 响应解析失败：{e}"))?;
    let tok = v["Token"]["Id"]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| format!("阿里云 Token 为空：{v}"))?
        .to_string();
    let exp = v["Token"]["ExpireTime"].as_u64().unwrap_or(now + 3600);
    if let Ok(mut guard) = cache.lock() {
        guard.insert(cache_key, (tok.clone(), exp));
    }
    Ok(tok)
}

fn synth_azure(client: &dyn HttpClient, req: &CloudSynthReq<'_>) -> Result<Vec<u8>, String> {
    let spec = req.spec;
    let args = req.args;
    let text = req.text;
    let sr_offset = req.sr_offset;
    let pr_offset = req.pr_offset;
    let explicit_balance = req.explicit_balance;
    let trim_silence = req.trim_silence;
    let keys = &args["ttsKeys"]["azure"];
    let sub_key = keys["key"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or("Azure BYOK Key 未填写：请在配音窗口填写 Azure Subscription Key")?;
    let region = keys["region"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("eastasia");
    let parts: Vec<&str> = spec.split(':').collect();
    let (voice, style, degree, role) = match parts.as_slice() {
        [v] => (*v, "general", "1.0", "Default"),
        [v, s, d, r] => (*v, *s, *d, *r),
        _ => return Err(format!("Azure 音源格式应为 Voice 或 Voice:Style:Degree:Role：{spec}")),
    };
    let balance = explicit_balance
        .or_else(|| cloud_voice_entry("Azure", voice).map(|c| c.balance_db))
        .unwrap_or(0.0);
    let ssml = audio_ops::build_azure_ssml(voice, style, degree, role, sr_offset, pr_offset, text);
    let url = format!("https://{region}.tts.speech.microsoft.com/cognitiveservices/v1");
    let headers = [
        ("Ocp-Apim-Subscription-Key", sub_key),
        ("Content-Type", "application/ssml+xml"),
        ("X-Microsoft-OutputFormat", "riff-48khz-16bit-mono-pcm"),
        ("User-Agent", "MoWorkshop/0.3"),
    ];
    let resp = client.request("POST", &url, &headers, Some(ssml.as_bytes()))?;
    if resp.status >= 400 || resp.body.len() <= 44 {
        return Err(format!(
            "Azure TTS 失败 HTTP {}：{}",
            resp.status,
            String::from_utf8_lossy(&resp.body)
        ));
    }
    audio_ops::slice_and_balance_wav(&resp.body, balance, trim_silence)
}

fn synth_aliyun(client: &dyn HttpClient, req: &CloudSynthReq<'_>) -> Result<Vec<u8>, String> {
    let voice = req.spec;
    let args = req.args;
    let text = req.text;
    let sr_offset = req.sr_offset;
    let pr_offset = req.pr_offset;
    let explicit_balance = req.explicit_balance;
    let trim_silence = req.trim_silence;
    let keys = &args["ttsKeys"]["aliyun"];
    let appkey = keys["appkey"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or("阿里云 BYOK AppKey 未填写")?;
    let akid = keys["akid"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or("阿里云 BYOK AccessKeyId 未填写")?;
    let aksecret = keys["aksecret"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or("阿里云 BYOK AccessKeySecret 未填写")?;
    let token = cached_aliyun_token(client, akid, aksecret)?;
    let balance = explicit_balance
        .or_else(|| cloud_voice_entry("Aliyun", voice).map(|c| c.balance_db))
        .unwrap_or(0.0);
    let body = serde_json::to_vec(&json!({
        "appkey": appkey,
        "token": token,
        "text": text,
        "format": "wav",
        "sample_rate": 16000,
        "voice": voice,
        "volume": 100,
        "speech_rate": sr_offset.clamp(-500, 500),
        "pitch_rate": pr_offset.clamp(-500, 500),
    }))
    .unwrap_or_default();
    let resp = client.request(
        "POST",
        "https://nls-gateway-cn-shanghai.aliyuncs.com/stream/v1/tts",
        &[("Content-Type", "application/json")],
        Some(&body),
    )?;
    if resp.status >= 400 || resp.body.len() <= 128 || !resp.body.starts_with(b"RIFF") {
        return Err(format!(
            "阿里云 TTS 失败 HTTP {}：{}",
            resp.status,
            String::from_utf8_lossy(&resp.body)
        ));
    }
    audio_ops::slice_and_balance_wav(&resp.body, balance, trim_silence)
}

fn synth_tencent(
    client: &dyn HttpClient,
    voice: &str,
    text: &str,
    sr_offset: i64,
    explicit_balance: Option<f64>,
    trim_silence: bool,
    args: &Value,
) -> Result<Vec<u8>, String> {
    let keys = &args["ttsKeys"]["tencent"];
    let secret_id = keys["secretId"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or("腾讯云 BYOK SecretId 未填写")?;
    let secret_key = keys["secretKey"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or("腾讯云 BYOK SecretKey 未填写")?;
    let region = keys["region"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("ap-guangzhou");
    let voice_type: u64 = voice
        .trim()
        .parse()
        .map_err(|_| format!("腾讯云 VoiceType 须为数字音色编号：{voice}"))?;
    let balance = explicit_balance
        .or_else(|| cloud_voice_entry("Tencent", voice).map(|c| c.balance_db))
        .unwrap_or(0.0);
    let linear = if sr_offset == 0 {
        1.0
    } else if sr_offset > 0 {
        1.0 + sr_offset as f64 / 500.0
    } else {
        1.0 + sr_offset as f64 / 1000.0
    };
    let tct_speed = ((linear - 1.0) / 0.25).clamp(-2.0, 6.0);
    let now = now_unix_secs();
    let payload = json!({
        "Text": text,
        "SessionId": format!("mw-{}-{}", std::process::id(), now),
        "Volume": 10.0,
        "Speed": tct_speed,
        "ProjectId": 0,
        "ModelType": 1,
        "VoiceType": voice_type,
        "SampleRate": 16000,
        "Codec": "wav",
        "EnableSubtitle": false,
    });
    let (headers_owned, body) =
        audio_ops::build_tencent_tc3_request(secret_id, secret_key, &payload, region, now);
    let hdr_refs: Vec<(&str, &str)> = headers_owned
        .iter()
        .map(|(k, v)| (k.as_str(), v.as_str()))
        .collect();
    let resp = client.request("POST", "https://tts.tencentcloudapi.com/", &hdr_refs, Some(&body))?;
    if resp.status >= 400 {
        return Err(format!(
            "腾讯云 TTS 失败 HTTP {}：{}",
            resp.status,
            String::from_utf8_lossy(&resp.body)
        ));
    }
    let parsed: Value = serde_json::from_slice(&resp.body)
        .map_err(|e| format!("腾讯云响应解析失败：{e}"))?;
    if let Some(err) = parsed["Response"]["Error"].as_object() {
        let code = err.get("Code").and_then(|v| v.as_str()).unwrap_or("ERR");
        let msg = err
            .get("Message")
            .and_then(|v| v.as_str())
            .unwrap_or("未知错误");
        return Err(format!("腾讯云 TTS [{code}]：{msg}"));
    }
    let audio_b64 = parsed["Response"]["Audio"]
        .as_str()
        .ok_or("腾讯云响应缺少 Audio 数据")?;
    let raw_wav = B64
        .decode(audio_b64)
        .map_err(|e| format!("腾讯云 Audio base64 解码失败：{e}"))?;
    audio_ops::slice_and_balance_wav(&raw_wav, balance, trim_silence)
}

pub fn take_with_client(
    app: &App,
    doc: &mut ProjectDoc,
    line: usize,
    args: &Value,
    client: &dyn HttpClient,
) -> Result<Value, String> {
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
    let sr_base = item["speechRate"].as_i64().unwrap_or(0);
    let pr_base = item["pitchRate"].as_i64().unwrap_or(0);
    let rate = args["rate"]
        .as_f64()
        .unwrap_or_else(|| (1. + sr_base as f64 / 500.).clamp(0.5, 2.));
    let pitch = args["pitch"]
        .as_f64()
        .unwrap_or_else(|| (1. + pr_base as f64 / 100.).clamp(0.5, 2.));
    let sr_offset = args["rate"]
        .as_f64()
        .map(|r| ((r - 1.0) * 500.0).round() as i64)
        .unwrap_or(sr_base);
    let pr_offset = args["pitch"]
        .as_f64()
        .map(|p| ((p - 1.0) * 500.0).round() as i64)
        .unwrap_or(pr_base);
    let explicit_balance = args["balanceDb"].as_f64();
    let trim_silence = args["trimSilence"].as_bool().unwrap_or(true);
    let apply = args["apply"] == true;
    let dry = args["generate"] != true;
    if apply && (dry || args.get("doc").is_some()) {
        return Err("回填当前快照请用 generate:true、apply:true，且不传 doc".into());
    }
    let mut result = json!({"line":line,"speaker":item["speaker"],"text":text,"rate":rate,"pitch":pitch,"voice":mode,"path":"","seconds":0.0,"replacement":raw,"applied":false,"generated":false});
    if dry {
        return Ok(result);
    }
    let trimmed = mode.trim();
    let (wave, resolved_voice) = if let Some(spec) = trimmed.strip_prefix("Beats::") {
        let unit = load_beat_unit_pcm(app, doc, spec)?;
        let char_sec = line_beats_char_sec(doc, line);
        let raw_wav = audio_ops::synthesize_beats_wav(text, &unit, char_sec);
        let final_wav = match explicit_balance {
            Some(db) => audio_ops::slice_and_balance_wav(&raw_wav, db, false)?,
            None => raw_wav,
        };
        (final_wav, format!("Beats::{spec}"))
    } else if let Some(spec) = trimmed.strip_prefix("Azure::") {
        let req = CloudSynthReq {
            spec,
            text,
            sr_offset,
            pr_offset,
            explicit_balance,
            trim_silence,
            args,
        };
        (synth_azure(client, &req)?, format!("Azure::{spec}"))
    } else if let Some(spec) = trimmed.strip_prefix("Aliyun::") {
        let req = CloudSynthReq {
            spec,
            text,
            sr_offset,
            pr_offset,
            explicit_balance,
            trim_silence,
            args,
        };
        (synth_aliyun(client, &req)?, format!("Aliyun::{spec}"))
    } else if let Some(spec) = trimmed.strip_prefix("Tencent::") {
        (
            synth_tencent(
                client,
                spec,
                text,
                sr_offset,
                explicit_balance,
                trim_silence,
                args,
            )?,
            format!("Tencent::{spec}"),
        )
    } else {
        let voices = system::voices()?;
        let voice = choose(&voices, mode, text)?;
        let raw_wav = system::render(text, &voice, rate, pitch)?;
        let balanced = if args["trimSilence"].as_bool() == Some(true) || explicit_balance.is_some()
        {
            audio_ops::slice_and_balance_wav(
                &raw_wav,
                explicit_balance.unwrap_or(0.0),
                args["trimSilence"].as_bool().unwrap_or(false),
            )?
        } else {
            raw_wav
        };
        (balanced, voice)
    };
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
    result["voice"] = json!(resolved_voice);
    result["generated"] = json!(true);
    result["applied"] = json!(apply);
    Ok(result)
}

pub fn take(app: &App, doc: &mut ProjectDoc, line: usize, args: &Value) -> Result<Value, String> {
    take_with_client(app, doc, line, args, &audio_ops::CurlHttpClient)
}

#[cfg(test)]
mod tests {
    use super::*;

    type MockHandler =
        fn(&str, &str, &[(&str, &str)], Option<&[u8]>) -> Result<audio_ops::HttpResponse, String>;

    struct MockHttp {
        handler: MockHandler,
    }

    impl HttpClient for MockHttp {
        fn request(
            &self,
            method: &str,
            url: &str,
            headers: &[(&str, &str)],
            body: Option<&[u8]>,
        ) -> Result<audio_ops::HttpResponse, String> {
            (self.handler)(method, url, headers, body)
        }
    }

    fn test_app(name: &str) -> (App, PathBuf) {
        let root = std::env::temp_dir().join(format!(
            "mw-dub-{}-{}-{}",
            name,
            std::process::id(),
            now_unix_secs()
        ));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        let app = App {
            frontend: root.clone(),
            projects: root.clone(),
            last: Default::default(),
            preview: Default::default(),
            current_root: Default::default(),
            asset_roots: Default::default(),
            source_files: Default::default(),
            search_roots: vec![],
            rgpj: Default::default(),
            started: std::time::Instant::now(),
        };
        (app, root)
    }

    #[test]
    fn beats_and_mock_cloud_engines_synthesize_valid_wav() {
        let (app, dir) = test_app("multi");
        let mut doc = moworkshop_kernel::project::sample_doc();
        doc.rgl = "<set:tx_method_default>:<w2w=3>\n[KP]:你好世界\n".into();
        doc.chars = "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\nKP\tdefault\tNA\tNA\tBeats::dadada\t0\t0\n".into();

        // 1. Beats 合成（零 Key 离线）
        let beats_res = take(
            &app,
            &mut doc,
            2,
            &json!({ "generate": true, "voice": "Beats::dadada" }),
        )
        .unwrap();
        assert_eq!(beats_res["generated"], true);
        assert!(beats_res["seconds"].as_f64().unwrap() >= 0.3);
        let p = PathBuf::from(beats_res["path"].as_str().unwrap());
        assert!(p.is_file());

        // 2. Azure BYOK mock
        let mock_azure = MockHttp {
            handler: |_m, url, hdrs, body| {
                assert!(url.contains("eastasia.tts.speech.microsoft.com"));
                assert!(hdrs.iter().any(|(k, v)| *k == "Ocp-Apim-Subscription-Key" && *v == "k1"));
                let ssml = String::from_utf8_lossy(body.unwrap_or(&[]));
                assert!(ssml.contains("zh-CN-XiaomoNeural"));
                let pcm = audio_ops::synthesize_beat_unit("dududu");
                Ok(audio_ops::HttpResponse {
                    status: 200,
                    body: audio_ops::encode_wav_pcm16(48000, 1, &pcm),
                })
            },
        };
        let az_res = take_with_client(
            &app,
            &mut doc,
            2,
            &json!({
                "generate": true,
                "voice": "Azure::zh-CN-XiaomoNeural:cheerful:1.0:Default",
                "ttsKeys": { "azure": { "key": "k1", "region": "eastasia" } }
            }),
            &mock_azure,
        )
        .unwrap();
        assert_eq!(az_res["generated"], true);

        // 3. Aliyun BYOK mock
        let mock_ali = MockHttp {
            handler: |_m, url, _hdrs, _body| {
                if url.contains("CreateToken") {
                    Ok(audio_ops::HttpResponse {
                        status: 200,
                        body: br#"{"Token":{"Id":"tok_abc","ExpireTime":4102444800}}"#.to_vec(),
                    })
                } else {
                    let pcm = audio_ops::synthesize_beat_unit("kakaka");
                    Ok(audio_ops::HttpResponse {
                        status: 200,
                        body: audio_ops::encode_wav_pcm16(16000, 1, &pcm),
                    })
                }
            },
        };
        let ali_res = take_with_client(
            &app,
            &mut doc,
            2,
            &json!({
                "generate": true,
                "voice": "Aliyun::xiaoyun",
                "ttsKeys": { "aliyun": { "appkey": "app", "akid": "ak1", "aksecret": "sk1" } }
            }),
            &mock_ali,
        )
        .unwrap();
        assert_eq!(ali_res["generated"], true);

        // 4. Tencent BYOK mock
        let mock_tct = MockHttp {
            handler: |_m, _url, hdrs, _body| {
                assert!(hdrs.iter().any(|(k, v)| *k == "X-TC-Action" && *v == "TextToVoice"));
                let pcm = audio_ops::synthesize_beat_unit("zizizi");
                let wav = audio_ops::encode_wav_pcm16(16000, 1, &pcm);
                let out = json!({ "Response": { "Audio": B64.encode(&wav), "SessionId": "s" } });
                Ok(audio_ops::HttpResponse {
                    status: 200,
                    body: serde_json::to_vec(&out).unwrap(),
                })
            },
        };
        let tct_res = take_with_client(
            &app,
            &mut doc,
            2,
            &json!({
                "generate": true,
                "voice": "Tencent::101001",
                "ttsKeys": { "tencent": { "secretId": "sid", "secretKey": "skey" } }
            }),
            &mock_tct,
        )
        .unwrap();
        assert_eq!(tct_res["generated"], true);

        let _ = fs::remove_dir_all(dir);
    }
}
