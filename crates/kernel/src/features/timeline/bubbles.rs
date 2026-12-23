//! 对话气泡/聊天窗能力：聊天历史快照、消息追加、常驻气泡槽位与替换。
use super::*;

impl<'a> Sweep<'a> {
    fn chat_snapshot(&mut self, window: &str) -> Option<usize> {
        let geom = layout::chat_window_geom(self.project, window)?;
        let messages = self
            .chat_histories
            .get(&geom.window)
            .cloned()
            .unwrap_or_default();
        let idx = self.chat_store.len();
        self.chat_store.push(ChatWindowState {
            window: geom.window,
            image: geom.image,
            image_scale: geom.image_scale,
            x: geom.x,
            y: geom.y,
            w: geom.w,
            h: geom.h,
            content_x: geom.content_x,
            content_y: geom.content_y,
            content_w: geom.content_w,
            content_h: geom.content_h,
            am_left: geom.am_left,
            am_right: geom.am_right,
            sub_distance: geom.sub_distance,
            messages,
        });
        Some(idx)
    }

    pub(super) fn chat_bubble(
        &mut self,
        window: &str,
        media: String,
        start: u64,
        header: String,
        effect: String,
    ) -> Option<BubbleState> {
        let geom = layout::chat_window_geom(self.project, window)?;
        let history = self.chat_snapshot(window)?;
        Some(BubbleState {
            persistent: false,
            start_frame: start,
            media,
            image: geom.image,
            image_scale: geom.image_scale,
            text_x: 0.0,
            text_y: 0.0,
            header_x: 0.0,
            header_y: 0.0,
            line_distance: 1.2,
            header_font_size: 24.0,
            header_color: "#EDE7DA".into(),
            header,
            text: String::new(),
            is_rich_text: false,
            spans: vec![],
            x: geom.x,
            y: geom.y,
            w: geom.w,
            h: geom.h,
            font_size: 30.0,
            line_limit: 0,
            shape: "chat".into(),
            tail: "none".into(),
            align: "left".into(),
            alpha: 100.0,
            effect,
            effect_frames: 0,
            speed: 220.0,
            color: String::new(),
            text_color: "#221E1A".into(),
            name_plate: false,
            caption: false,
            chat_history: Some(history),
            ..Default::default()
        })
    }

    /// 往指定窗口追加消息并返回当前窗口画面。历史按内容区高度裁掉最早记录。
    #[allow(clippy::too_many_arguments)]
    pub(super) fn append_chat(
        &mut self,
        window: &str,
        key: &str,
        header: &str,
        text: &str,
        effect: &str,
        effect_frames: u64,
        speed: f64,
        start: u64,
        line: usize,
    ) -> Option<BubbleState> {
        let cw = layout::chat_window_geom(self.project, window)?;
        let Some((geom, align, animation)) =
            layout::chat_message_geom(self.project, window, key, header, text, effect)
        else {
            self.diag.warn(
                EfError::new(
                    "W_CHAT_KEY",
                    format!(
                        "聊天窗「{}」没有子键「{}」或子气泡不可用，本条消息未追加",
                        cw.window, key
                    ),
                )
                .at(line)
                .hint("检查 sub_key / sub_Bubble，或把角色表 Bubble 改成已有子键"),
            );
            return None;
        };
        let spans = crate::richtext::echo_spans(
            text,
            geom.is_rich_text,
            (!geom.glyphs.is_empty()).then_some(&geom.glyphs),
        );
        let headers = layout::resolve_bubble_headers(self.project, &geom, None, header);
        let transparent_bubble = geom.shape == "none";
        let message = BubbleState {
            persistent: false,
            slot: 0,
            layer: String::new(),
            start_frame: start,
            media: geom.media.clone(),
            image: geom.image.clone(),
            font: geom.font.clone(),
            image_scale: geom.image_scale,
            text_x: geom.text_x,
            text_y: geom.text_y,
            header_x: geom.header_x,
            header_y: geom.header_y,
            line_distance: geom.line_distance,
            header_font_size: geom.header_font_size,
            header_color: geom.header_color.clone(),
            header: header.to_string(),
            text: text.to_string(),
            spans,
            x: cw.content_x,
            y: cw.content_y,
            w: geom.w,
            h: geom.h,
            font_size: geom.font_size,
            line_limit: geom.line_limit,
            shape: geom.shape,
            tail: geom.tail,
            align: geom.align,
            alpha: 100.0,
            effect: effect.to_string(),
            effect_frames,
            effect_delay: 0,
            speed,
            color: geom.fill,
            text_color: geom.text_color,
                    text_style: geom.text_style,
            name_plate: geom.name_plate,
            caption: geom.caption,
            chat_history: None,
            is_dynamic: geom.is_dynamic,
            mt_end: geom.mt_end,
            fill_mode: geom.fill_mode,
            fit_axis: geom.fit_axis,
            headers,
            main_hp_style: geom.main_hp_style,
            glyphs: geom.glyphs,
            glyph_scale: geom.glyph_scale,
            curve_path: None,
            vertical_align: geom.vertical_align,
            line_num_est: geom.line_num_est,
            text_rotate: geom.text_rotate,
            is_rich_text: geom.is_rich_text,
        };
        let est_h = (geom.font_size * geom.line_distance.max(1.2) * 1.25).max(48.0);
        // 回声透明底气泡（filepath=None/'empty' 等）的 w/h 是整屏舞台 1920×1080，并不代表单条消息高度；
        // 聊天窗历史容量按文字实际高度估算，否则整屏高度会把历史压缩成只剩 1 条。
        let min_h = if transparent_bubble {
            est_h
        } else if geom.h > 0.0 {
            geom.h
        } else {
            est_h
        };
        let capacity = ((cw.content_h + cw.sub_distance) / (min_h + cw.sub_distance).max(1.0))
            .ceil()
            .max(1.0) as usize;
        let history = self.chat_histories.entry(cw.window.clone()).or_default();
        history.push(ChatEntryState {
            key: key.to_string(),
            align,
            animation,
            bubble: message,
        });
        if history.len() > capacity {
            let drop = history.len() - capacity;
            history.drain(0..drop);
        }
        self.chat_bubble(
            &cw.window,
            format!("{}:{}", cw.window, key),
            start,
            header.to_string(),
            effect.to_string(),
        )
    }

    /// 常驻气泡槽位：同媒体/同聊天窗替换沿用原槽位，否则取 0..7 中第一个空槽。
    /// 返回 None 表示已有 8 个常驻气泡同时在线。
    pub(super) fn next_persistent_bubble_slot(
        &self,
        replace_media: Option<&str>,
        replace_window: Option<&str>,
    ) -> Option<usize> {
        if let Some(media) = replace_media {
            if let Some(b) = self
                .scene
                .bubbles
                .iter()
                .find(|b| b.persistent && b.media == media)
            {
                return Some(b.slot.min(MAX_PERSISTENT_BUBBLES - 1));
            }
        }
        if let Some(window) = replace_window {
            if let Some(b) = self.scene.bubbles.iter().find(|b| {
                b.persistent
                    && b.chat_history
                        .and_then(|id| self.chat_store.get(id))
                        .is_some_and(|s| s.window == window)
            }) {
                return Some(b.slot.min(MAX_PERSISTENT_BUBBLES - 1));
            }
        }
        let used: std::collections::BTreeSet<usize> = self
            .scene
            .bubbles
            .iter()
            .filter(|b| b.persistent)
            .map(|b| b.slot)
            .collect();
        (0..MAX_PERSISTENT_BUBBLES).find(|i| !used.contains(i))
    }

    pub(super) fn put_chat_bubble(&mut self, bubble: BubbleState) {
        let window = bubble
            .chat_history
            .and_then(|id| self.chat_store.get(id))
            .map(|s| s.window.clone());
        self.scene.bubbles.retain(|b| {
            if let (Some(w), Some(id)) = (window.as_ref(), b.chat_history) {
                self.chat_store.get(id).is_none_or(|old| old.window != *w)
            } else {
                b.media != bubble.media
            }
        });
        self.scene.bubbles.push(bubble);
    }
}
