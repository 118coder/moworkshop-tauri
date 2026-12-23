//! 视频：整屏播放、背景视频、画中画、停止指令与视频参数补齐。

use super::*;

pub(super) fn defs() -> Vec<EffectDef> {
    let mut v: Vec<EffectDef> = vec![];
    let d = |v: &mut Vec<EffectDef>, x: EffectDef| v.push(x);

    // ---- 视频 ----
    let vsrc = p(
        "src",
        "视频文件",
        "text",
        0.0,
        0.0,
        0.0,
        "",
        "视频的路径或素材名；相对路径按工程目录算，如 video/op.mp4 或 @/video/op.mp4",
    );
    d(
        &mut v,
        def(
            "video.play",
            "video",
            "video",
            "",
            "播放视频",
            "整屏播放，播完剧情才继续",
            "timed",
            150,
            vec![vsrc.clone(), dur(150)],
            vec![
                pe(
                    "loop",
                    "循环",
                    &[("0", "不循环（播一遍）"), ("1", "从头循环"), ("2", "倒退循环（播完倒放再正放）")],
                    "0",
                    "时长没走完视频就播完了怎么办",
                ),
                p(
                    "volume",
                    "音量",
                    "int",
                    0.0,
                    100.0,
                    5.0,
                    "80",
                    "视频自带声音的音量，0 = 静音",
                ),
            ],
        ),
    );
    d(
        &mut v,
        def(
            "video.bg",
            "video",
            "video",
            "bg",
            "背景视频",
            "铺满当背景，剧情照常继续，直到 <fx:video.stop>: 或换背景",
            "timed",
            0,
            vec![
                vsrc.clone(),
                p(
                    "dur",
                    "时长",
                    "int",
                    0.0,
                    30000.0,
                    1.0,
                    "0",
                    "放多久（帧）；0 = 一直放",
                ),
            ],
            vec![
                pe(
                    "loop",
                    "循环",
                    &[("0", "不循环（播一遍）"), ("1", "从头循环"), ("2", "倒退循环（播完倒放再正放）")],
                    "1",
                    "播完了怎么办",
                ),
                p(
                    "volume",
                    "音量",
                    "int",
                    0.0,
                    100.0,
                    5.0,
                    "0",
                    "视频自带声音的音量，0 = 静音",
                ),
            ],
        ),
    );
    d(
        &mut v,
        def(
            "video.insert",
            "video",
            "video",
            "insert",
            "画中画",
            "在画面里开一个小窗播视频，手机、电视、回忆画面都用它",
            "timed",
            150,
            vec![vsrc.clone(), dur(150)],
            vec![
                p(
                    "x",
                    "横向位置",
                    "int",
                    0.0,
                    1920.0,
                    4.0,
                    "1430",
                    "小窗中心离左边多远",
                ),
                p(
                    "y",
                    "纵向位置",
                    "int",
                    0.0,
                    1080.0,
                    4.0,
                    "330",
                    "小窗中心离上边多远",
                ),
                p(
                    "scale",
                    "大小",
                    "float",
                    0.05,
                    2.0,
                    0.05,
                    "0.4",
                    "小窗是原视频的几倍",
                ),
                pe(
                    "layer",
                    "图层",
                    &[("front", "立绘前面"), ("back", "立绘后面")],
                    "front",
                    "画在立绘的前面还是后面",
                ),
                pe(
                    "loop",
                    "循环",
                    &[("0", "不循环（播一遍）"), ("1", "从头循环"), ("2", "倒退循环（播完倒放再正放）")],
                    "0",
                    "时长没走完视频就播完了怎么办",
                ),
                p(
                    "volume",
                    "音量",
                    "int",
                    0.0,
                    100.0,
                    5.0,
                    "0",
                    "视频自带声音的音量，0 = 静音",
                ),
            ],
        ),
    );
    d(
        &mut v,
        def(
            "video.stop",
            "video",
            "video",
            "stop",
            "停止视频",
            "停掉正在放的背景视频和画中画",
            "instant",
            0,
            vec![],
            vec![],
        ),
    );
    v
}

/// 给所有视频目录项补上时间轴相关的 `dur` 上限与入点/速度/静音参数。
pub(super) fn finalize(v: &mut [EffectDef]) {
    for e in v.iter_mut() {
        if e.tag == "video" && e.kind != "stop" {
            for param in e.macro_params.iter_mut().chain(e.params.iter_mut()) {
                if param.key == "dur" {
                    param.max = 2_160_000.0;
                }
            }
            e.params.extend([
                p(
                    "in",
                    "素材入点（秒）",
                    "float",
                    0.0,
                    36000.0,
                    0.1,
                    "0",
                    "从素材的哪一秒开始",
                ),
                p(
                    "rate",
                    "播放速度",
                    "float",
                    0.25,
                    4.0,
                    0.05,
                    "1",
                    "不改变时间轴片段长度",
                ),
                pe(
                    "mute",
                    "静音",
                    &[("0", "保留声音"), ("1", "始终静音")],
                    "0",
                    "勾选后拖入时间轴始终静音",
                ),
            ]);
        }
    }
}
