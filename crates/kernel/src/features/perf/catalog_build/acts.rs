//! 立绘演出：立绘的小动作、情绪符号与镜像翻转。

use super::*;

pub(super) fn defs() -> Vec<EffectDef> {
    let mut v: Vec<EffectDef> = vec![];
    let d = |v: &mut Vec<EffectDef>, x: EffectDef| v.push(x);

    // ---- 立绘演出 ----
    let act = |kind: &str, name: &str, doc: &str, default_dur: u32, extra: Vec<ParamDef>| {
        def(
            &format!("act.{}", kind),
            "act",
            "act",
            kind,
            name,
            doc,
            "timed",
            default_dur,
            vec![
                target(),
                p("strength", "力度", "float", 0.2, 3.0, 0.1, "1", "动作幅度"),
                dur(default_dur),
            ],
            extra,
        )
    };
    d(
        &mut v,
        act("jump", "跳动", "立绘蹦一下，表现开心和惊讶", 24, vec![]),
    );
    d(
        &mut v,
        act(
            "sway",
            "左右摇摆",
            "立绘左右摇一摇，表现得意或犹豫",
            36,
            vec![],
        ),
    );
    d(
        &mut v,
        act(
            "tremble",
            "颤抖",
            "立绘细细发抖，表现害怕和愤怒",
            48,
            vec![],
        ),
    );
    d(
        &mut v,
        act("hit", "受击", "立绘被撞得往后一顿再弹回来", 30, vec![]),
    );
    d(
        &mut v,
        act("nod", "点头", "立绘轻轻点两下头，表示同意", 30, vec![]),
    );
    d(
        &mut v,
        act("tilt", "歪头", "立绘歪一下头，表示疑惑", 36, vec![]),
    );
    d(
        &mut v,
        act("lean", "前倾", "立绘往前凑近，表示认真和压迫", 36, vec![]),
    );
    d(
        &mut v,
        act(
            "pop",
            "弹一下",
            "立绘猛地放大一点再回来，表示被点名、被吓到",
            20,
            vec![],
        ),
    );
    d(
        &mut v,
        act("zoom", "急推强调", "立绘一下子凑到镜头前", 14, vec![]),
    );
    d(
        &mut v,
        act(
            "flash",
            "立绘闪白",
            "立绘浑身闪一下白光，表示觉醒、变身",
            24,
            vec![],
        ),
    );
    d(
        &mut v,
        act(
            "emo",
            "情绪符号",
            "头顶冒出一个符号",
            60,
            vec![pe(
                "emo",
                "符号",
                &[
                    ("sweat", "汗滴"),
                    ("anger", "怒气"),
                    ("heart", "爱心"),
                    ("surprise", "惊叹"),
                    ("question", "问号"),
                    ("exclaim", "感叹号"),
                    ("zzz", "瞌睡"),
                ],
                "sweat",
                "冒哪个符号",
            )],
        ),
    );
    d(
        &mut v,
        act(
            "mirror",
            "镜像翻转",
            "水平翻转立绘朝向（适合对话双方对视）",
            1,
            vec![pe(
                "flip",
                "状态",
                &[("toggle", "切换"), ("1", "开启镜像"), ("0", "恢复正向")],
                "toggle",
                "开启、关闭或切换水平翻转",
            )],
        ),
    );
    v
}
