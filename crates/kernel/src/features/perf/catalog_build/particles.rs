//! 粒子天气：雨雪、花瓣、萤火、星光等持续粒子与停止指令。

use super::*;

pub(super) fn defs() -> Vec<EffectDef> {
    let mut v: Vec<EffectDef> = vec![];
    let d = |v: &mut Vec<EffectDef>, x: EffectDef| v.push(x);

    // ---- 粒子 ----
    let part = |kind: &str, name: &str, doc: &str, amount: u32, size: f64, speed: f64| {
        def(
            &format!("particle.{}", kind),
            "particle",
            "particle",
            kind,
            name,
            doc,
            "timed",
            0,
            vec![p(
                "amount",
                "数量",
                "int",
                5.0,
                800.0,
                5.0,
                &amount.to_string(),
                "同时有多少颗粒子",
            )],
            vec![
                p(
                    "dur",
                    "时长",
                    "int",
                    0.0,
                    30000.0,
                    1.0,
                    "0",
                    "下多久（帧）；0 = 一直下，直到 <fx:particle.stop>:",
                ),
                p(
                    "size",
                    "大小",
                    "float",
                    0.2,
                    6.0,
                    0.1,
                    &format!("{}", size),
                    "每颗粒子有多大",
                ),
                p(
                    "speed",
                    "速度",
                    "float",
                    0.1,
                    6.0,
                    0.1,
                    &format!("{}", speed),
                    "下落 / 飘动的快慢",
                ),
                p(
                    "wind",
                    "风",
                    "float",
                    -5.0,
                    5.0,
                    0.1,
                    "0.4",
                    "横向漂移：正数往右，负数往左",
                ),
                pe(
                    "layer",
                    "图层",
                    &[("front", "立绘前面"), ("back", "立绘后面")],
                    "front",
                    "画在立绘的前面还是后面",
                ),
                pe(
                    "area",
                    "范围",
                    &[
                        ("full", "整个画面"),
                        ("top", "上半屏"),
                        ("bottom", "下半屏"),
                        ("center", "中间"),
                    ],
                    "full",
                    "粒子出现在画面的哪一块",
                ),
                p(
                    "fade",
                    "淡入帧数",
                    "int",
                    0.0,
                    300.0,
                    1.0,
                    "0",
                    "从透明到完全显示",
                ),
                pe(
                    "follow",
                    "镜头",
                    &[("auto", "按图层"), ("1", "跟随镜头"), ("0", "固定屏幕")],
                    "auto",
                    "跟随镜头一起平移、缩放和旋转",
                ),
                p(
                    "tex",
                    "贴图",
                    "text",
                    0.0,
                    0.0,
                    0.0,
                    "",
                    "自定义贴图的路径或素材名；留空用内置形状",
                ),
            ],
        )
    };
    d(&mut v, part("rain_s", "小雨", "细细的雨丝", 90, 0.7, 1.0));
    d(&mut v, part("rain_m", "中雨", "明显的雨线", 180, 1.0, 1.2));
    d(
        &mut v,
        part("rain_l", "暴雨", "密集的暴雨，压得住大场面", 360, 1.3, 1.6),
    );
    d(&mut v, part("snow_s", "小雪", "零星飘雪", 50, 0.8, 0.4));
    d(
        &mut v,
        part("snow_m", "中雪", "纷纷扬扬的雪", 110, 1.1, 0.5),
    );
    d(&mut v, part("snow_l", "大雪", "鹅毛大雪", 220, 1.6, 0.7));
    d(
        &mut v,
        part("sakura", "樱花", "粉色的樱花瓣打着旋飘落", 60, 1.0, 0.5),
    );
    d(
        &mut v,
        part("petal", "花瓣", "通用的花瓣，颜色随画面主题", 50, 1.1, 0.5),
    );
    d(&mut v, part("leaf", "落叶", "秋天的黄叶", 36, 1.2, 0.8));
    d(
        &mut v,
        part("firefly", "萤火虫", "夜里一明一暗的萤火", 40, 0.8, 0.3),
    );
    d(
        &mut v,
        part(
            "sparkle",
            "星光",
            "闪烁的星屑，表现开心和魔法",
            60,
            0.7,
            0.3,
        ),
    );
    d(
        &mut v,
        part("magic", "魔法粒子", "向上飘散的彩色光点", 70, 0.8, 0.6),
    );
    d(
        &mut v,
        part("ember", "火星", "火场和爆炸后往上飘的火星", 50, 0.7, 0.9),
    );
    d(
        &mut v,
        part("ash", "灰烬", "战后飘落的灰色灰烬", 70, 0.8, 0.4),
    );
    d(
        &mut v,
        part("dust", "浮尘", "光束里慢慢浮动的细尘", 45, 0.5, 0.15),
    );
    d(
        &mut v,
        part("smoke", "烟雾", "底部涌上来的烟", 14, 3.0, 0.3),
    );
    d(
        &mut v,
        part("bubble", "气泡", "水里或梦幻场景的气泡", 36, 1.0, 0.5),
    );
    d(
        &mut v,
        part("star", "星星", "夜空中闪烁的星星", 50, 0.9, 0.1),
    );
    d(
        &mut v,
        part("light", "光点", "柔和的光斑缓缓飘过", 30, 1.4, 0.2),
    );
    d(
        &mut v,
        def(
            "particle.stop",
            "particle",
            "particle",
            "stop",
            "停止粒子",
            "停掉正在下的粒子；写法：<fx:particle.stop>:",
            "instant",
            0,
            vec![],
            vec![],
        ),
    );
    v
}
