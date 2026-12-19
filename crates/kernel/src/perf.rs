//! 演出效果：效果目录、剧本行的解析与生成、编译进时间轴。
//!
//! 这里是演出效果的唯一事实来源——有哪些效果、各自有哪些参数、默认值是多少、
//! 剧本里怎么写、编译后在时间轴上占多久，全都只在解决这个问题的地方定义一次。
//! 前端的演出台只读目录来画面板，舞台只按编译结果来画，不含任何效果逻辑。
//!
//! 剧本里的演出指令都是扩展行 `<标签>:种类,键=值,键=值`（分隔符 `,` 和 `|` 等价）：
//!
//! | 标签 | 例子 | 作用 |
//! |---|---|---|
//! | `<camera>` | `<camera>:push,amount=1.2,dur=30` | 镜头补间（推近 / 拉远 / 平移 / 聚焦 / 复位） |
//! | `<fx>` | `<fx>:film`、`<fx>:flash,color=#fff` | 持续滤镜、氛围、瞬时特效 |
//! | `<particle>` | `<particle>:sakura,amount=80,dur=300` | 粒子；`<particle>:stop` 停止 |
//! | `<curtain>` | `<curtain>:close,mode=bars,dur=24` | 幕布（合上 / 打开 / 合上再打开） |
//! | `<transition>` | `<transition>:iris,frames=24` | 下一次换背景用的转场（22 种） |
//! | `<act>` | `<act>:jump,target=角色,dur=24` | 立绘小动作和情绪符号 |
//! | `<video>` | `<video>:xxx.mp4,dur=150` | 视频（剧情暂停 / 背景 / 画中画） |
//! | `<title>` | `<title>:文字|90|anim=pop` | 标题和浮动文字 |
//! | `<compose>` | `<compose>:名称\|帧数\|图层 JSON` | 自带关键帧、素材引用和预设的独立场景 |
//! | `<at>` | `<at>:45,hold=90,track=2` | 下一句的开始时间 / 时长 / 轨道 |
//! | `<perf>` | `<perf>:start,name=雨夜` … `<perf>:end` | 演出段 |
//!
//! 最早的 `<camera>:push=1.12`、`<fx>:rain` 这种「键=值」写法继续有效。

// 演出效果能力子模块：保持 `perf.rs` 作为公共入口/控制器，
// 所有原 `crate::perf::*` 公共路径继续可用。
#[path = "features/perf/catalog.rs"]
mod catalog;
#[path = "features/perf/catalog_build.rs"]
mod catalog_build;
#[path = "features/perf/parse.rs"]
mod parse;
#[path = "features/perf/mark.rs"]
mod mark;
#[path = "features/perf/render.rs"]
mod render;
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
pub use catalog::{
    builtin_commands, catalog, catalog_json, defaults, find, find_kind, groups, is_perf_tag,
    EffectDef, GroupDef, OptionDef, ParamDef,
};
pub use mark::{inline_at, parse_at, parse_perf_mark, AtDirective, PerfMark};
pub use parse::{class, parse_any, parse_body, raw_frames, Class, Perf};
pub use render::{composition, line_timing, parse_line, render_line};
