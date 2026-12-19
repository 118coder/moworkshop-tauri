//! 预览协议是在原 /api/compile 上显式选择的扩展。客户端仍提交原稿，不能写入缓存片段。
//! 单个 App 最多保留一份快照；跨窗口、错版本、判定偏好变化时直接返回新的完整结果。
use super::*;
use moworkshop_kernel::{Build, Diagnostics, timeline::preview::{Preview, Update}};
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicU64, Ordering};

type Response = (u16, &'static str, Vec<u8>);
static REVISION: AtomicU64 = AtomicU64::new(1);

pub(super) struct Session {
    client: String,
    revision: u64,
    mode: String,
    edge: f64,
    preview: Preview,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Reply<'a> {
    ok: bool,
    elapsed_ms: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    revision: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    timeline: Option<&'a Timeline>,
    #[serde(skip_serializing_if = "Option::is_none")]
    patch: Option<Patch<'a>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    summary: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    diagnostics: Option<&'a Diagnostics>,
}

#[derive(Serialize)]
struct Patch<'a> {
    base: u64,
    kind: &'static str,
    length: usize,
    segments: Vec<&'a Segment>,
    shift: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    through: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    stats: Option<&'a Stats>,
    #[serde(skip_serializing_if = "Option::is_none")]
    meta: Option<&'a Timeline>,
}

fn encode(r: &Reply<'_>) -> Response {
    // 直接把借用的段写入响应，不先物化巨大的 serde_json::Value 树。
    match serde_json::to_vec(r) {
        Ok(data) => (200, "application/json; charset=utf-8", data),
        Err(e) => json_err(500, "E_TIMELINE", e.to_string()),
    }
}

fn full(b: &Build, rev: Option<u64>, t0: Instant) -> Response {
    encode(&Reply {
        ok: true, revision: rev, timeline: Some(&b.timeline), patch: None,
        summary: Some(kernel_summary(b)), diagnostics: Some(&b.diagnostics),
        elapsed_ms: t0.elapsed().as_secs_f64() * 1000.0,
    })
}

fn delta(b: &mut Build, change: Update, base: u64, rev: u64, t0: Instant) -> Response {
    let len = b.timeline.segments.len();
    let mut patch = Patch {
        base, length: len, kind: "same", segments: vec![], shift: 0, through: None, stats: None, meta: None,
    };
    let mut reply = Reply {
        ok: true, revision: Some(rev), timeline: None, patch: None,
        summary: None, diagnostics: None, elapsed_ms: 0.,
    };
    match change {
        Update::Same => (),
        Update::Text { index, shift, end } => {
            patch.kind = "text";
            if end > index + 1 {
                patch.through = Some(end);
            }
            patch.segments.push(&b.timeline.segments[index]);
            if shift != 0 {
                patch.shift = shift;
                patch.stats = Some(&b.timeline.stats);
            }
        }
        Update::Appearance { index, end } => {
            patch.kind = "appearance";
            patch.segments.push(&b.timeline.segments[index]);
            patch.through = Some(end);
        }
        Update::Replanned(mut old) => {
            let indices: Vec<_> = b.timeline.segments.iter().enumerate()
                .filter_map(|(i, s)| (old.segments.get(i) != Some(s)).then_some(i))
                .collect();
            if indices.len() > len / 2 {
                return full(b, Some(rev), t0);
            }
            reply.summary = Some(kernel_summary(b));
            reply.diagnostics = Some(&b.diagnostics);
            // 元数据发生变化就整体替换，不能把消失的 audio、sequences 等留在浏览器。
            old.segments.clear();
            let segments = std::mem::take(&mut b.timeline.segments);
            patch.kind = "diff";
            patch.segments = indices.iter().map(|&i| &segments[i]).collect();
            patch.meta = (*old != b.timeline).then_some(&b.timeline);
            reply.patch = Some(patch);
            reply.elapsed_ms = t0.elapsed().as_secs_f64() * 1000.;
            let response = encode(&reply);
            b.timeline.segments = segments;
            return response;
        }
    }
    reply.patch = Some(patch);
    reply.elapsed_ms = t0.elapsed().as_secs_f64() * 1000.;
    encode(&reply)
}

pub(super) fn compile_response(req: &Value, app: &App, t0: Instant) -> Response {
    let doc = match ProjectDoc::deserialize(&req["doc"]) {
        Ok(d) => d,
        Err(e) => return json_err(400, "E_DOC", format!("工程文档结构不对：{}", e)),
    };
    let (mode, edge) = match dice_prefs(req) {
        Ok(v) => v,
        Err(e) => return json_err(400, "E_DICE_RULE", e),
    };
    let options = &req["preview"];
    let client = options["client"].as_str().filter(|s| (16..=80).contains(&s.len()));
    let Some(client) = client.filter(|_| doc.rgl.len() + doc.media.len() + doc.chars.len() <= 8 << 20) else {
        let mut b = kernel_build(&doc);
        apply_dice(&mut b, mode, edge);
        if let Ok(mut last) = app.last.lock() {
            *last = Some(doc);
        }
        return full(&b, None, t0);
    };
    let base = options["base"].as_u64().unwrap_or(0);
    let mut state = app.preview.lock().unwrap_or_else(|e| e.into_inner());
    let revision = REVISION.fetch_add(1, Ordering::Relaxed);
    let prev = state.take().filter(|s| s.client == client && s.revision == base
        && s.mode == mode && s.edge == edge);
    let (mut preview, change) = if let Some(mut s) = prev {
        let change = s.preview.update(doc.clone());
        (s.preview, Some(change))
    } else {
        (Preview::new(doc.clone()), None)
    };
    if !matches!(change, Some(Update::Same | Update::Text { .. } | Update::Appearance { .. })) {
        apply_dice(&mut preview.build, mode, edge);
    }
    let response = match change {
        Some(change) => delta(&mut preview.build, change, base, revision, t0),
        None => full(&preview.build, Some(revision), t0),
    };
    if response.0 == 200 {
        if let Ok(mut last) = app.last.lock() {
            *last = Some(doc);
        }
        if preview.build.timeline.segments.len() <= 12_000 {
            *state = Some(Session { client: client.into(), revision, mode: mode.into(), edge, preview });
        }
    }
    response
}
