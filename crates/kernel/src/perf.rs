//! 演出效果：效果目录、剧本行的解析与生成、编译进时间轴。
//!
//! Demo 版对外统一语法（详见 `docs/原生指令统一语法.md`）：
//!
//! | 写法 | 说明 |
//! |---|---|
//! | `<fx:camera.push>:time=(0,30),amount=(1.2,1.2)` | 镜头动作（推拉摇移/聚焦/复位） |
//! | `<fx:fx.flash>:time=(0,24),amount=(0.9,0.9),color=#fff8ea` | 滤镜、氛围、瞬时特效 |
//! | `<fx:particle.snow_m>:time=(0,120),amount=(80,80)` | 粒子；`<fx:particle.stop>:` 停止 |
//! | `<fx:curtain.close>:time=(0,24),mode=full` | 幕布 |
//! | `<fx:trans.iris>:time=(0,30)` | 下一次换背景的转场 |
//! | `<fx:act.jump>:time=(0,24)` | 立绘小动作与情绪符号 |
//! | `<fx:video.play>:time=(0,150),src=...` | 视频（整屏/背景/画中画） |
//! | `<fx:text.title>:time=(0,90),text=...` | 标题与浮动文字 |
//! | `<fx:weather.rain>:amount=(0.35,0.35)` / `<fx:prop.show>:name=...` | 天气与道具动作 |
//! | `<compose>:name=名称,time=(0,帧数),data={JSON}` | 独立演出模板 |
//! | `<at>:time=(30,70),track=1` | 下一句的开始时间/时长/轨道 |
//! | `<perf>:start,name=雨夜` … `<perf>:end` | 演出段 |
//!
//! 旧 `<fx>/<camera>/<particle>/…` 标签、旧位置参数、旧裸元组和旧模板格式在 Demo 版均已移除；
//! 内部仍把展开后的 `(tag, body)` 交给原时间轴/舞台管线消费。

// 演出效果能力子模块：保持 `perf.rs` 作为公共入口/控制器，
// 所有原 `crate::perf::*` 公共路径继续可用。
#[path = "features/perf/catalog.rs"]
mod catalog;
#[path = "features/perf/catalog_build.rs"]
mod catalog_build;
#[path = "features/perf/builtin_items.rs"]
mod builtin_items;
#[path = "features/perf/parse.rs"]
mod parse;
#[path = "features/perf/mark.rs"]
mod mark;
#[path = "features/perf/render.rs"]
mod render;
#[path = "features/perf/show.rs"]
mod show;
#[path = "features/perf/apply.rs"]
mod apply;
#[path = "features/perf/apply_fx.rs"]
mod apply_fx;
#[path = "features/perf/apply_camera.rs"]
mod apply_camera;
#[cfg(test)]
#[path = "features/perf/tests.rs"]
mod tests;

pub use apply::{apply, Ctx, Open};
pub use builtin_items::builtin_items;
pub use catalog::{
    builtin_commands, catalog, catalog_json, defaults, find, find_kind, groups, is_perf_tag,
    EffectDef, GroupDef, OptionDef, ParamDef,
};
pub use mark::{inline_at, parse_at, parse_at_checked, parse_perf_mark, AtDirective, PerfMark};
pub use parse::{class, parse_any, parse_body, raw_frames, Class, Perf};
pub use render::{composition, line_timing, parse_line, render_line};
pub use show::{expand_show, expand_show_line, is_show_action};
