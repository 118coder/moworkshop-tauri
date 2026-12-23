//! 时间与流程：定时、演出段与后台演出控制。

use super::*;

pub(super) fn defs() -> Vec<EffectDef> {
    let mut v: Vec<EffectDef> = vec![];
    let d = |v: &mut Vec<EffectDef>, x: EffectDef| v.push(x);

    // ---- 时间与流程 ----
    d(
        &mut v,
        def(
            "flow.at",
            "flow",
            "at",
            "",
            "定时",
            "给下一句指定开始时间、时长和轨道：演出段里从段头算，段外从上一句的开头算",
            "instant",
            0,
            vec![p(
                "at",
                "开始时间",
                "int",
                0.0,
                300000.0,
                1.0,
                "",
                "多少帧之后开始（30 帧 = 1 秒）；不填 = 接在上一句后面",
            )],
            vec![
                p(
                    "hold",
                    "时长",
                    "int",
                    1.0,
                    30000.0,
                    1.0,
                    "",
                    "这一句持续多少帧；不填 = 自动",
                ),
                p(
                    "track",
                    "轨道",
                    "int",
                    0.0,
                    64.0,
                    1.0,
                    "",
                    "放到第几条轨道；0 = 主线",
                ),
            ],
        ),
    );
    d(
        &mut v,
        def(
            "flow.perf_start",
            "flow",
            "perf",
            "start",
            "演出段",
            "从这里到「演出结束」之间的指令排在同一条时间轴上，各有人头的开始时间，一起播",
            "instant",
            0,
            vec![p(
                "name",
                "名称",
                "text",
                0.0,
                0.0,
                0.0,
                "",
                "给这段起个名字，方便在时间轴上认出来",
            )],
            vec![
                pe(
                    "loop",
                    "后台循环",
                    &[("0", "关"), ("1", "开")],
                    "0",
                    "开了之后主线不等它，它在后台一轮轮重播，直到 <perf>:stop",
                ),
                pe(
                    "click",
                    "结束后",
                    &[("auto", "自动继续"), ("wait", "等待点击")],
                    "auto",
                    "整段播完后是直接继续，还是等玩家点一下",
                ),
                pe(
                    "mustwatch",
                    "强制必看",
                    &[("0", "否"), ("1", "是")],
                    "0",
                    "已读的玩家也不能快进跳过",
                ),
            ],
        ),
    );
    d(
        &mut v,
        def(
            "flow.perf_end",
            "flow",
            "perf",
            "end",
            "演出结束",
            "演出段的结束标记，和「演出段」成对出现",
            "instant",
            0,
            vec![],
            vec![],
        ),
    );
    d(
        &mut v,
        def(
            "flow.perf_stop",
            "flow",
            "perf",
            "stop",
            "停止后台演出",
            "停掉后台循环的演出段；不写名字 = 全部停",
            "instant",
            0,
            vec![p(
                "name",
                "演出段",
                "text",
                0.0,
                0.0,
                0.0,
                "",
                "要停哪一段；留空 = 全部后台演出",
            )],
            vec![],
        ),
    );
    v
}
