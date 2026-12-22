//! AI 接口代理：本机服务代替浏览器访问用户填写的外部模型接口。
//! 浏览器直连第三方接口常被 CORS 拦截，这里统一走本机 curl，Key 只在请求体内经过本机，不落盘、不写日志。
use super::super::super::*;
use crate::audio_ops::curl_request_with_timeout;

pub(crate) fn owns(path: &str) -> bool {
    matches!(path, "/api/ai/models" | "/api/ai/chat")
}

pub(crate) fn handle(path: &str, req: &Value, _app: &App) -> (u16, &'static str, Vec<u8>) {
    let result = match path {
        "/api/ai/models" => handle_models(req),
        "/api/ai/chat" => handle_chat(req),
        _ => Err("未知 AI 接口".to_string()),
    };
    match result {
        Ok(v) => json_ok(v),
        Err(e) => json_err(400, "E_AI", e),
    }
}

#[derive(Clone, Debug)]
struct Cfg {
    base_url: String,
    api_format: String,
    api_key: String,
    model: String,
}

fn text_field(req: &Value, keys: &[&str]) -> String {
    keys.iter()
        .find_map(|k| req.get(*k).and_then(Value::as_str))
        .unwrap_or("")
        .trim()
        .to_string()
}

fn normalize_format(raw: &str) -> Result<String, String> {
    let s = raw.trim().to_ascii_lowercase();
    if s.is_empty() {
        return Ok("chat".into());
    }
    let fmt = match s.replace('_', "-").as_str() {
        "chat" | "chat-completions" | "openai" | "openai-chat" | "compatible" => "chat",
        "anthropic" | "anthropic-messages" | "messages" | "claude" => "anthropic",
        "responses" | "openai-responses" => "responses",
        "google-interactions" | "interactions" | "gemini-interactions" => "google-interactions",
        "google-generate" | "google-generatecontent" | "generate" | "gemini" | "google" => {
            "google-generate"
        }
        other => return Err(format!("不支持的 API 格式：{other}")),
    };
    Ok(fmt.into())
}

fn normalize_base(raw: &str) -> Result<String, String> {
    let s = raw.trim().trim_end_matches('/').to_string();
    if s.is_empty() {
        return Err("请填写 Base URL".into());
    }
    let low = s.to_ascii_lowercase();
    if !(low.starts_with("https://") || low.starts_with("http://")) {
        return Err("Base URL 需以 http:// 或 https:// 开头".into());
    }
    if s.len() > 2048 || s.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("Base URL 不合法".into());
    }
    Ok(s)
}

fn parse_cfg(req: &Value, need_model: bool) -> Result<Cfg, String> {
    let base_url = normalize_base(&text_field(req, &["baseUrl", "base_url"]))?;
    let api_format = normalize_format(&text_field(req, &["apiFormat", "api_format", "format"]))?;
    let api_key = text_field(req, &["apiKey", "api_key", "key"]);
    if api_key.is_empty() {
        return Err("请先填写 API Key".into());
    }
    if api_key.chars().any(|c| c == '\r' || c == '\n' || c == '\0') {
        return Err("API Key 不能包含换行或空字符".into());
    }
    let model = text_field(req, &["model"]);
    if need_model && model.is_empty() {
        return Err("请先填写或识别模型".into());
    }
    if model.chars().any(|c| c == '\r' || c == '\n' || c == '\0') {
        return Err("模型名不能包含换行或空字符".into());
    }
    Ok(Cfg {
        base_url,
        api_format,
        api_key,
        model,
    })
}

/// 去掉用户可能粘贴的完整接口后缀，只保留版本根路径（例如 .../v1）。
fn api_root(base: &str) -> String {
    let mut b = base.trim().trim_end_matches('/').to_string();
    let suffixes = [
        "/chat/completions",
        "/completions",
        "/messages",
        "/responses",
        "/models",
        "/interactions",
    ];
    loop {
        let low = b.to_ascii_lowercase();
        if let Some(suf) = suffixes.iter().find(|s| low.ends_with(**s)) {
            let cut = b.len() - suf.len();
            b.truncate(cut);
            b = b.trim_end_matches('/').to_string();
        } else {
            break;
        }
    }
    b
}

fn has_version_tail(path: &str) -> bool {
    let seg = path.rsplit('/').next().unwrap_or("");
    let mut chars = seg.chars();
    match chars.next() {
        Some('v') | Some('V') => chars.next().is_some_and(|c| c.is_ascii_digit()),
        _ => false,
    }
}

fn versioned_root(base: &str, default_ver: &str) -> String {
    let root = api_root(base);
    if has_version_tail(&root) {
        root
    } else {
        format!("{}/{}", root.trim_end_matches('/'), default_ver)
    }
}

fn models_url(cfg: &Cfg) -> String {
    let default_ver = match cfg.api_format.as_str() {
        "google-generate" | "google-interactions" => "v1beta",
        _ => "v1",
    };
    format!("{}/models", versioned_root(&cfg.base_url, default_ver))
}

fn chat_url(cfg: &Cfg) -> Result<String, String> {
    let default_ver = match cfg.api_format.as_str() {
        "google-generate" | "google-interactions" => "v1beta",
        _ => "v1",
    };
    let root = versioned_root(&cfg.base_url, default_ver);
    match cfg.api_format.as_str() {
        "chat" => Ok(format!("{}/chat/completions", root)),
        "anthropic" => Ok(format!("{}/messages", root)),
        "responses" => Ok(format!("{}/responses", root)),
        "google-interactions" => Ok(format!("{}/interactions", root)),
        "google-generate" => {
            if cfg.model.contains('/') || cfg.model.contains('?') || cfg.model.contains('#') {
                return Err("Google 模型名不能包含 / ? #".into());
            }
            Ok(format!(
                "{}/models/{}:streamGenerateContent?alt=sse",
                root, cfg.model
            ))
        }
        other => Err(format!("不支持的 API 格式：{other}")),
    }
}

fn auth_headers(cfg: &Cfg, json_body: bool) -> Vec<(String, String)> {
    let mut h = Vec::new();
    let key = cfg.api_key.as_str();
    match cfg.api_format.as_str() {
        "anthropic" => {
            h.push(("x-api-key".into(), key.into()));
            h.push(("anthropic-version".into(), "2023-06-01".into()));
        }
        "google-generate" | "google-interactions" => {
            h.push(("x-goog-api-key".into(), key.into()));
        }
        _ => {
            h.push(("Authorization".into(), format!("Bearer {}", key)));
        }
    }
    if json_body {
        h.push(("Content-Type".into(), "application/json".into()));
    }
    if json_body && cfg.api_format == "google-generate" {
        h.push(("Accept".into(), "text/event-stream".into()));
    } else {
        h.push(("Accept".into(), "application/json".into()));
    }
    h
}

struct BuiltRequest {
    url: String,
    method: &'static str,
    headers: Vec<(String, String)>,
    body: Vec<u8>,
    google_sse: bool,
}

fn build_chat_request(
    cfg: &Cfg,
    system: &str,
    prompt: &str,
    temperature: f64,
    max_tokens: u32,
) -> Result<BuiltRequest, String> {
    let url = chat_url(cfg)?;
    let headers = auth_headers(cfg, true);
    let model = cfg.model.as_str();
    let body_value = match cfg.api_format.as_str() {
        "chat" => json!({
            "model": model,
            "temperature": temperature,
            "max_tokens": max_tokens,
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": prompt}
            ]
        }),
        "anthropic" => json!({
            "model": model,
            "max_tokens": max_tokens,
            "temperature": temperature,
            "system": system,
            "messages": [{"role": "user", "content": prompt}]
        }),
        "responses" => json!({
            "model": model,
            "temperature": temperature,
            "max_output_tokens": max_tokens,
            "input": [
                {"role": "system", "content": [{"type": "input_text", "text": system}]},
                {"role": "user", "content": [{"type": "input_text", "text": prompt}]}
            ]
        }),
        "google-generate" => json!({
            "system_instruction": {"parts": [{"text": system}]},
            "contents": [{"role": "user", "parts": [{"text": prompt}]}],
            "generationConfig": {"temperature": temperature, "maxOutputTokens": max_tokens}
        }),
        "google-interactions" => json!({
            "model": model,
            "system_instruction": system,
            "input": prompt,
            "generation_config": {"temperature": temperature, "max_output_tokens": max_tokens}
        }),
        other => return Err(format!("不支持的 API 格式：{other}")),
    };
    let body = serde_json::to_vec(&body_value).map_err(|e| format!("构造请求失败：{e}"))?;
    Ok(BuiltRequest {
        url,
        method: "POST",
        headers,
        body,
        google_sse: cfg.api_format == "google-generate",
    })
}

fn call_upstream(
    method: &str,
    url: &str,
    headers: &[(String, String)],
    body: Option<&[u8]>,
    timeout_secs: u32,
) -> Result<(u16, Vec<u8>), String> {
    let refs: Vec<(&str, &str)> = headers
        .iter()
        .map(|(k, v)| (k.as_str(), v.as_str()))
        .collect();
    let resp = curl_request_with_timeout(method, url, &refs, body, timeout_secs)
        .map_err(|e| format!("无法连接 AI 接口：{e}"))?;
    Ok((resp.status, resp.body))
}

fn upstream_error(status: u16, body: &str) -> String {
    let parsed = serde_json::from_str::<Value>(body).ok();
    let detail = parsed
        .as_ref()
        .and_then(extract_api_error)
        .unwrap_or_else(|| {
            body.split_whitespace()
                .collect::<Vec<_>>()
                .join(" ")
                .chars()
                .take(300)
                .collect()
        });
    if detail.is_empty() {
        format!("AI 接口返回 HTTP {status}")
    } else {
        format!("AI 接口返回 HTTP {status}：{detail}")
    }
}

fn extract_api_error(v: &Value) -> Option<String> {
    let e = v.get("error")?;
    if e.is_null() || e.as_bool() == Some(false) {
        return None;
    }
    if let Some(s) = e.as_str() {
        return if s.trim().is_empty() {
            None
        } else {
            Some(s.to_string())
        };
    }
    let msg = e
        .get("message")
        .and_then(Value::as_str)
        .map(str::to_string)
        .or_else(|| e.get("msg").and_then(Value::as_str).map(str::to_string));
    msg.or_else(|| Some(e.to_string()))
}

fn handle_models(req: &Value) -> Result<Value, String> {
    let cfg = parse_cfg(req, false)?;
    let url = models_url(&cfg);
    let headers = auth_headers(&cfg, false);
    let (status, body) = call_upstream("GET", &url, &headers, None, 35)?;
    let text = String::from_utf8_lossy(&body).to_string();
    if !(200..300).contains(&status) {
        return Err(upstream_error(status, &text));
    }
    let v: Value = serde_json::from_str(&text)
        .map_err(|_| format!("AI 接口返回的不是 JSON：{}", text.chars().take(160).collect::<String>()))?;
    if let Some(err) = extract_api_error(&v) {
        return Err(format!("AI 接口报错：{err}"));
    }
    let models = parse_models(&v);
    if models.is_empty() {
        return Err("接口返回里没有可识别的模型列表".into());
    }
    Ok(json!({
        "ok": true,
        "models": models,
        "endpoint": url,
        "count": models.len()
    }))
}

fn parse_models(v: &Value) -> Vec<Value> {
    let arr = v
        .get("data")
        .and_then(Value::as_array)
        .or_else(|| v.get("models").and_then(Value::as_array))
        .or_else(|| v.as_array())
        .or_else(|| {
            v.get("result")
                .and_then(|r| r.get("models"))
                .and_then(Value::as_array)
        });
    let Some(arr) = arr else {
        return Vec::new();
    };
    let mut out = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for item in arr {
        let raw_id = item
            .get("id")
            .and_then(Value::as_str)
            .or_else(|| item.get("model").and_then(Value::as_str))
            .or_else(|| item.get("name").and_then(Value::as_str))
            .or_else(|| item.as_str());
        let Some(raw_id) = raw_id else { continue };
        let id = raw_id.strip_prefix("models/").unwrap_or(raw_id).trim();
        if id.is_empty() || !seen.insert(id.to_string()) {
            continue;
        }
        let mut obj = json!({ "id": id });
        if let Some(display) = item
            .get("display_name")
            .or_else(|| item.get("displayName"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty() && *s != id)
        {
            obj["name"] = json!(display);
        }
        let context = item
            .get("context_length")
            .or_else(|| item.get("context_window"))
            .or_else(|| item.get("max_context_length"))
            .or_else(|| item.get("inputTokenLimit"))
            .or_else(|| item.get("context"))
            .and_then(Value::as_u64);
        if let Some(c) = context {
            obj["context"] = json!(c);
        }
        let caps_text = serde_json::to_string(item).unwrap_or_default().to_ascii_lowercase();
        let vision = item.get("vision").and_then(Value::as_bool).unwrap_or(false)
            || item.get("supports_vision").and_then(Value::as_bool).unwrap_or(false)
            || caps_text.contains("\"vision\":true")
            || caps_text.contains("\"image\":true")
            || caps_text.contains("\"image_input\":true")
            || caps_text.contains("\"input_image\":true")
            || caps_text.contains("image_in")
            || caps_text.contains("multimodal");
        if vision {
            obj["vision"] = json!(true);
        }
        out.push(obj);
    }
    out
}

fn openai_text(v: &Value) -> Option<String> {
    if let Some(s) = v.get("output_text").and_then(Value::as_str) {
        if !s.is_empty() {
            return Some(s.to_string());
        }
    }
    let choice = v.get("choices").and_then(|c| c.get(0));
    if let Some(choice) = choice {
        if let Some(msg) = choice.get("message") {
            if let Some(s) = msg.get("content").and_then(Value::as_str) {
                return Some(s.to_string());
            }
            if let Some(parts) = msg.get("content").and_then(Value::as_array) {
                let joined: String = parts
                    .iter()
                    .filter_map(|p| {
                        p.get("text")
                            .and_then(Value::as_str)
                            .or_else(|| p.get("content").and_then(Value::as_str))
                    })
                    .collect();
                if !joined.is_empty() {
                    return Some(joined);
                }
            }
        }
        if let Some(s) = choice.get("text").and_then(Value::as_str) {
            return Some(s.to_string());
        }
    }
    v.get("message")
        .and_then(|m| m.get("content"))
        .and_then(Value::as_str)
        .map(str::to_string)
}

fn texts_of_content(content: &Value) -> Option<String> {
    if let Some(s) = content.as_str() {
        return Some(s.to_string());
    }
    if let Some(arr) = content.as_array() {
        let joined: String = arr
            .iter()
            .filter_map(|p| {
                p.as_str()
                    .map(str::to_string)
                    .or_else(|| p.get("text").and_then(Value::as_str).map(str::to_string))
                    .or_else(|| p.get("content").and_then(Value::as_str).map(str::to_string))
            })
            .collect();
        if !joined.is_empty() {
            return Some(joined);
        }
    }
    if let Some(parts) = content.get("parts").and_then(Value::as_array) {
        let joined: String = parts
            .iter()
            .filter(|p| p.get("thought").and_then(Value::as_bool) != Some(true))
            .filter_map(|p| p.get("text").and_then(Value::as_str))
            .collect();
        if !joined.is_empty() {
            return Some(joined);
        }
    }
    content
        .get("text")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

fn google_text(v: &Value) -> Option<String> {
    if let Some(arr) = v.get("candidates").and_then(Value::as_array) {
        let joined: String = arr
            .iter()
            .filter_map(|c| c.get("content"))
            .filter_map(texts_of_content)
            .collect();
        if !joined.is_empty() {
            return Some(joined);
        }
    }
    for key in ["outputs", "output", "steps"] {
        if let Some(arr) = v.get(key).and_then(Value::as_array) {
            let joined: String = arr
                .iter()
                .filter_map(|item| {
                    item.get("text")
                        .and_then(Value::as_str)
                        .map(str::to_string)
                        .or_else(|| item.get("content").and_then(texts_of_content))
                        .or_else(|| item.get("output").and_then(texts_of_content))
                })
                .collect();
            if !joined.is_empty() {
                return Some(joined);
            }
        }
    }
    v.get("output_text")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

fn anthropic_text(v: &Value) -> Option<String> {
    if let Some(s) = v.get("completion").and_then(Value::as_str) {
        return Some(s.to_string());
    }
    v.get("content").and_then(texts_of_content)
}

fn responses_text(v: &Value) -> Option<String> {
    if let Some(s) = v.get("output_text").and_then(Value::as_str) {
        if !s.is_empty() {
            return Some(s.to_string());
        }
    }
    if let Some(arr) = v.get("output").and_then(Value::as_array) {
        let joined: String = arr
            .iter()
            .filter_map(|item| item.get("content").and_then(texts_of_content))
            .collect();
        if !joined.is_empty() {
            return Some(joined);
        }
    }
    openai_text(v)
}

fn parse_reply(fmt: &str, v: &Value) -> Option<String> {
    match fmt {
        "anthropic" => anthropic_text(v).or_else(|| openai_text(v)),
        "responses" => responses_text(v),
        "google-generate" | "google-interactions" => {
            google_text(v).or_else(|| openai_text(v))
        }
        _ => openai_text(v),
    }
}

fn parse_google_stream(text: &str) -> String {
    if let Ok(v) = serde_json::from_str::<Value>(text) {
        if let Some(s) = google_text(&v) {
            return s;
        }
    }
    let mut out = String::new();
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        let data = if let Some(rest) = line.strip_prefix("data:") {
            rest.trim()
        } else if line.starts_with('{') {
            line
        } else {
            continue;
        };
        if data.is_empty() || data == "[DONE]" {
            continue;
        }
        if let Ok(v) = serde_json::from_str::<Value>(data) {
            if let Some(s) = google_text(&v) {
                out.push_str(&s);
            }
        }
    }
    out
}

fn handle_chat(req: &Value) -> Result<Value, String> {
    let cfg = parse_cfg(req, true)?;
    let system = req
        .get("system")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let prompt = text_field(req, &["prompt", "message", "input"]);
    if prompt.is_empty() {
        return Err("缺少对话内容".into());
    }
    let temperature = req
        .get("temperature")
        .and_then(Value::as_f64)
        .unwrap_or(0.3)
        .clamp(0.0, 2.0);
    let max_tokens = req
        .get("maxTokens")
        .and_then(Value::as_u64)
        .unwrap_or(2048)
        .clamp(64, 8192) as u32;
    let built = build_chat_request(&cfg, &system, &prompt, temperature, max_tokens)?;
    let (status, body) = call_upstream(
        built.method,
        &built.url,
        &built.headers,
        Some(&built.body),
        90,
    )?;
    let text = String::from_utf8_lossy(&body).to_string();
    if !(200..300).contains(&status) {
        return Err(upstream_error(status, &text));
    }
    let reply = if built.google_sse {
        parse_google_stream(&text)
    } else {
        let v: Value = serde_json::from_str(&text).map_err(|_| {
            format!(
                "AI 接口返回的不是 JSON：{}",
                text.chars().take(160).collect::<String>()
            )
        })?;
        if let Some(err) = extract_api_error(&v) {
            return Err(format!("AI 接口报错：{err}"));
        }
        parse_reply(&cfg.api_format, &v).unwrap_or_default()
    };
    if reply.trim().is_empty() {
        return Err("AI 返回了空回复".into());
    }
    Ok(json!({
        "ok": true,
        "reply": reply,
        "model": cfg.model,
        "format": cfg.api_format
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cfg(base: &str, format: &str) -> Cfg {
        Cfg {
            base_url: base.into(),
            api_format: format.into(),
            api_key: "test-key".into(),
            model: "deepseek-v4.1-flash-1214".into(),
        }
    }

    #[test]
    fn endpoint_urls_handle_base_variants() {
        let c = cfg("https://token-plan.maas.qianwenaiapi.com/compatible-mode/v1", "chat");
        assert_eq!(models_url(&c), "https://token-plan.maas.qianwenaiapi.com/compatible-mode/v1/models");
        assert_eq!(chat_url(&c).unwrap(), "https://token-plan.maas.qianwenaiapi.com/compatible-mode/v1/chat/completions");
        let c = cfg("https://api.openai.com", "chat");
        assert_eq!(chat_url(&c).unwrap(), "https://api.openai.com/v1/chat/completions");
        let c = cfg("https://api.openai.com/v1/chat/completions", "chat");
        assert_eq!(chat_url(&c).unwrap(), "https://api.openai.com/v1/chat/completions");
        assert_eq!(models_url(&c), "https://api.openai.com/v1/models");
        let c = cfg("https://api.anthropic.com", "anthropic");
        assert_eq!(chat_url(&c).unwrap(), "https://api.anthropic.com/v1/messages");
        let c = cfg("https://api.openai.com/v1", "responses");
        assert_eq!(chat_url(&c).unwrap(), "https://api.openai.com/v1/responses");
        let c = cfg("https://generativelanguage.googleapis.com/v1beta", "google-generate");
        assert_eq!(chat_url(&c).unwrap(), "https://generativelanguage.googleapis.com/v1beta/models/deepseek-v4.1-flash-1214:streamGenerateContent?alt=sse");
        assert_eq!(models_url(&c), "https://generativelanguage.googleapis.com/v1beta/models");
    }

    #[test]
    fn rejects_bad_base_and_format() {
        assert!(normalize_base("").is_err());
        assert!(normalize_base("ftp://host/v1").is_err());
        assert!(normalize_format("unknown").is_err());
    }

    #[test]
    fn parses_openai_and_google_model_lists() {
        let v = json!({"data":[
            {"id":"deepseek-v4.1-flash-1214","created":1},
            {"id":"qwen3.8-max","context_length":1000000,"vision":true},
            {"id":"models/gemini-2.5-pro","inputTokenLimit":1048576}
        ]});
        let list = parse_models(&v);
        assert_eq!(list.len(), 3);
        assert_eq!(list[0]["id"], "deepseek-v4.1-flash-1214");
        assert_eq!(list[1]["context"], 1000000);
        assert_eq!(list[1]["vision"], true);
        assert_eq!(list[2]["id"], "gemini-2.5-pro");
        let g = json!({"models":[{"name":"models/gemini-2.5-flash","displayName":"Gemini 2.5 Flash","inputTokenLimit":1000000}]});
        let gl = parse_models(&g);
        assert_eq!(gl[0]["id"], "gemini-2.5-flash");
        assert_eq!(gl[0]["name"], "Gemini 2.5 Flash");
        assert_eq!(gl[0]["context"], 1000000);
    }

    #[test]
    fn extracts_replies_for_all_formats() {
        let chat = json!({"choices":[{"message":{"content":"ok"}}]});
        assert_eq!(parse_reply("chat", &chat).as_deref(), Some("ok"));
        let chat_parts = json!({"choices":[{"message":{"content":[{"type":"text","text":"a"},{"type":"text","text":"b"}]}}]});
        assert_eq!(parse_reply("chat", &chat_parts).as_deref(), Some("ab"));
        let anth = json!({"content":[{"type":"text","text":"hi"}]});
        assert_eq!(parse_reply("anthropic", &anth).as_deref(), Some("hi"));
        let resp = json!({"output":[{"content":[{"type":"output_text","text":"yo"}]}]});
        assert_eq!(parse_reply("responses", &resp).as_deref(), Some("yo"));
        let gem = json!({"candidates":[{"content":{"parts":[{"text":"g1"},{"text":"g2"}]}}]});
        assert_eq!(parse_reply("google-generate", &gem).as_deref(), Some("g1g2"));
        let sse = "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"he\"}]}}]}\n\ndata: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"llo\"}]}}]}\n";
        assert_eq!(parse_google_stream(sse), "hello");
    }

    #[test]
    fn builds_chat_requests_per_format() {
        let c = cfg("https://api.example.com/v1", "chat");
        let b = build_chat_request(&c, "sys", "usr", 0.2, 512).unwrap();
        assert_eq!(b.url, "https://api.example.com/v1/chat/completions");
        assert!(b.headers.iter().any(|(k, v)| k == "Authorization" && v == "Bearer test-key"));
        let body: Value = serde_json::from_slice(&b.body).unwrap();
        assert_eq!(body["model"], "deepseek-v4.1-flash-1214");
        assert_eq!(body["messages"][1]["content"], "usr");
        let c = cfg("https://api.anthropic.com/v1", "anthropic");
        let b = build_chat_request(&c, "sys", "usr", 0.2, 512).unwrap();
        assert!(b.headers.iter().any(|(k, v)| k == "x-api-key" && v == "test-key"));
        let body: Value = serde_json::from_slice(&b.body).unwrap();
        assert_eq!(body["system"], "sys");
        let c = cfg("https://api.example.com/v1", "responses");
        let b = build_chat_request(&c, "sys", "usr", 0.2, 512).unwrap();
        let body: Value = serde_json::from_slice(&b.body).unwrap();
        assert_eq!(body["input"][1]["content"][0]["text"], "usr");
    }

    #[test]
    fn ignores_falsy_api_error_and_filters_gemini_thoughts() {
        assert_eq!(extract_api_error(&json!({"error": null})), None);
        assert_eq!(extract_api_error(&json!({"error": false})), None);
        assert_eq!(extract_api_error(&json!({"error": ""})), None);
        assert_eq!(
            extract_api_error(&json!({"error": {"message": "boom"}})).as_deref(),
            Some("boom")
        );
        let gem = json!({"candidates":[{"content":{"parts":[
            {"text":"thinking...","thought":true},
            {"text":"final answer"}
        ]}}]});
        assert_eq!(
            parse_reply("google-generate", &gem).as_deref(),
            Some("final answer")
        );
        let c = cfg("https://generativelanguage.googleapis.com/v1beta", "google-generate");
        let req = build_chat_request(&c, "sys", "hi", 0.2, 256).unwrap();
        assert!(req
            .headers
            .iter()
            .any(|(k, v)| k == "Accept" && v == "text/event-stream"));
        assert!(parse_cfg(
            &json!({"baseUrl":"https://api.example.com/v1","apiKey":"k1\nX-Inject: 1","model":"m"}),
            true
        )
        .is_err());
        assert!(parse_cfg(
            &json!({"baseUrl":"https://api.example.com/v1","apiKey":"ok","model":"m\rbad"}),
            true
        )
        .is_err());
    }
}
