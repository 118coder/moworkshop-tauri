//! 更名广播单元测试（从 `boardcast.rs` 拆出）。
use super::*;
use crate::model::ProjectDoc;

fn doc(media: &str, chars: &str, rgl: &str) -> ProjectDoc {
    ProjectDoc {
        media: media.to_string(),
        chars: chars.to_string(),
        rgl: rgl.to_string(),
        ..ProjectDoc::default()
    }
}

fn counts(mediadef: usize, chartab: usize, logfile: usize) -> RenameCounts {
    RenameCounts {
        mediadef,
        chartab,
        logfile,
    }
}

#[test]
fn animation_rename_syncs_place_move_and_chartab() {
    let mut d = doc(
        "位置 = FreePos(0,480)\n史耐尔_开心 = Animation(filepath='a.png',pos=位置,scale=0.7,tick=1)\n",
        "Name\tSubtype\tAnimation\tBubble\n史耐尔\t开心\t史耐尔_开心\t气泡\n旁白\tdefault\tNA\t气泡\n",
        "<animation>:史耐尔_开心\n<move:史耐尔_开心>:位置\n<move:另一个>:史耐尔_开心\n<animation>:(史耐尔_开心,夜莲_正常)\n",
    );
    let c = rename_media(&mut d, "Animation", "史耐尔_开心", "史耐尔_喜");
    // media: 只有 Animation 自己的 pos=位置，指向的是位置素材，不该被改
    assert_eq!(c.mediadef, 0);
    assert_eq!(c.chartab, 1, "角色表 Animation 列应同步 1 处");
    assert_eq!(c.logfile, 3, "<animation> 1 + <move> target 1 + 分组 1");
    assert!(d.rgl.contains("<animation>:史耐尔_喜"));
    assert!(d.rgl.contains("<move:史耐尔_喜>:位置"));
    // 原版对 Animation 只走 move_media（仅 target），位置表达式里的同名引用不动
    assert!(d.rgl.contains("<move:另一个>:史耐尔_开心"));
    assert!(d.rgl.contains("<animation>:(史耐尔_喜,夜莲_正常)"));
    assert!(d.chars.contains("史耐尔\t开心\t史耐尔_喜\t气泡"));
}

#[test]
fn bgm_rename_syncs_music_line() {
    let mut d = doc(
        "曲 = BGM(filepath='a.mp3',volume=1.0,loop=true)\n",
        "Name\tSubtype\tAnimation\tBubble\n旁白\tdefault\tNA\tNA\n",
        "<BGM>:曲\n<bgm>:stop\n[旁白]:正文\n",
    );
    let c = rename_media(&mut d, "BGM", "曲", "曲2");
    assert_eq!(c.logfile, 1);
    assert_eq!(c.mediadef, 0);
    assert!(
        d.rgl.starts_with("<bgm>:曲2"),
        "原版导出固定小写 tag：{}",
        d.rgl
    );
    assert!(d.rgl.contains("<bgm>:stop"));
}

#[test]
fn bubble_rename_syncs_chartab_and_rgl() {
    let mut d = doc(
        "主 = Text(fontsize=35)\n对话框 = Bubble(Main_Text=$主,pos=(0,0),scale=1.0)\n",
        "Name\tSubtype\tAnimation\tBubble\n史耐尔\tdefault\tNA\t对话框\n旁白\tdefault\tNA\t气泡2\n",
        "<bubble>:对话框(\"\",\"正文\")\n<bubble>:对话框\n<move:对话框>:主\n",
    );
    let c = rename_media(&mut d, "Bubble", "对话框", "对话框2");
    assert_eq!(c.chartab, 1);
    assert_eq!(c.logfile, 3, "气泡表达式 1 + 裸名 1 + <move> target 1");
    assert!(d.chars.contains("对话框2"));
    assert!(d.rgl.contains("<bubble>:对话框2(\"\",\"正文\")"));
    assert!(d.rgl.contains("<bubble>:对话框2"));
    assert!(d.rgl.contains("<move:对话框2>:主"));
}

#[test]
fn text_rename_syncs_bubble_main_and_header() {
    let mut d = doc(
        "主 = Text(fontsize=35)\n头 = Text(fontsize=50)\n框 = Bubble(Main_Text=$主,Header_Text=$头,pos=(0,0))\n",
        "Name\tSubtype\tAnimation\tBubble\n旁白\tdefault\tNA\t框\n",
        "[旁白]:正文\n",
    );
    let c = rename_media(&mut d, "Text", "主", "正文2");
    assert_eq!(c.mediadef, 1);
    assert_eq!(c.logfile, 0);
    assert!(d.media.contains("Main_Text=正文2"), "{}", d.media);
    assert!(d.media.contains("Header_Text=头"));
    // rgl 未改动，但会随工程整体重导出（原版保存语义），末尾换行被规范化掉
    assert_eq!(d.rgl, "[旁白]:正文");
}

#[test]
fn chatwindow_keeps_subkey_suffix() {
    let mut d = doc(
        "窗 = ChatWindow(sub_Bubble=$框,pos=(0,0))\n",
        "Name\tSubtype\tAnimation\tBubble\n旁白\tdefault\tNA\t窗:左上\n旁白\t副\tNA\t窗\n旁白\t三\tNA\t别的窗\n",
        "<clear>:窗\n<bubble>:窗\n",
    );
    let c = rename_media(&mut d, "ChatWindow", "窗", "窗2");
    assert_eq!(c.chartab, 2, "带 :sub 的保留后缀，直接相等的也改");
    assert!(d.chars.contains("窗2:左上"));
    // Bubble 列后面还有 Voice/SpeechRate/PitchRate，所以用「制表符包夹」判断单元格
    assert!(d.chars.contains("\t窗2\t"), "{}", d.chars);
    assert!(d.chars.contains("别的窗"));
    assert_eq!(c.logfile, 2);
    assert!(d.rgl.contains("<clear>:窗2"));
    assert!(d.rgl.contains("<bubble>:窗2"));
}

#[test]
fn character_and_subtype_and_target() {
    let mut d = doc(
        "框 = Bubble(ht_target=$史耐尔,pos=(0,0))\n",
        "Name\tSubtype\tAnimation\tBubble\n史耐尔\tdefault\tNA\t框\n",
        "[史耐尔,史耐尔.开心]:A\n[旁白]:B\n",
    );
    let c = rename_character(&mut d, "史耐尔", "史耐尔2");
    assert_eq!(c.logfile, 2, "同一条对话里两个说话人都算");
    assert!(d.rgl.contains("[史耐尔2,史耐尔2.开心]:A"));

    let c = rename_subtype(&mut d, "史耐尔2", "开心", "喜悦");
    assert_eq!(c.logfile, 1);
    assert!(d.rgl.contains("[史耐尔2,史耐尔2.喜悦]:A"));

    let c = rename_target(&mut d, "史耐尔", "史耐尔9");
    assert_eq!(c.logfile, 1);
    assert!(d.media.contains("ht_target=史耐尔9"));
}

#[test]
fn audio_rename_syncs_sound_set() {
    let mut d = doc(
        "掌声 = Audio(filepath='a.mp3')\n",
        "Name\tSubtype\tAnimation\tBubble\n旁白\tdefault\tNA\tNA\n",
        // 注：整个正文只有一个音效框时，原版正则会把框吞进 content（见 echo_log 的 tts_marks 测试），
        // 因此星标行前面必须有正文才会计入 sound_set。其余两行分别是普通音效与星标音效。
        "[旁白]:正文{掌声;5}\n[旁白]:别的{掌声}\n[旁白]:嗯{掌声;*0.5}\n",
    );
    let c = rename_media(&mut d, "Audio", "掌声", "掌声2");
    assert_eq!(c.logfile, 3);
    assert!(d.rgl.contains("{掌声2;5}"));
    assert!(d.rgl.contains("{掌声2}"));
    assert!(d.rgl.contains("{掌声2;*0.5}"));
}

#[test]
fn no_op_and_unknown_type_are_safe() {
    let mut d = doc(
        "位置 = FreePos(0,480)\n",
        "Name\tSubtype\tAnimation\tBubble\n旁白\tdefault\tNA\tNA\n",
        "<wait>:10\n",
    );
    assert_eq!(
        rename_media(&mut d, "Animation", "同名", "同名"),
        RenameCounts::default()
    );
    assert_eq!(
        rename_media(&mut d, "Prop", "a", "b"),
        RenameCounts::default()
    );
    assert_eq!(d.rgl, "<wait>:10");
    assert!(
        d.media.contains("位置 = FreePos(0,480)"),
        "无改动不应重写 media"
    );
}

#[test]
fn unparsed_rgl_line_is_preserved() {
    let mut d = doc(
        "a = Animation(pos=(0,0))\n",
        "Name\tSubtype\tAnimation\tBubble\n旁白\tdefault\ta\tNA\n",
        "这一行原版解析不了\n<animation>:a\n",
    );
    let c = rename_media(&mut d, "Animation", "a", "b");
    assert_eq!(c.logfile, 1);
    assert_eq!(d.rgl, "这一行原版解析不了\n<animation>:b");
}

/// 合成用例：期望值来自 Python 原版 `BoardcastHandler` 在同一份合成输入上的实测输出。
#[test]
fn synthetic_counts_match_python_original() {
    let media = "位置 = FreePos(0,480)\n\
网格 = PosGrid(0,0,100,100)\n\
主 = Text(fontsize=35)\n\
框 = Bubble(Main_Text=主,ht_target=主,pos=位置)\n\
窗 = ChatWindow(sub_Bubble=框,sub_Anime=立绘,pos=位置)\n\
立绘 = Animation(filepath='a.png',pos=位置,tick=1)\n";
    let chars = "Name\tSubtype\tAnimation\tBubble\n\
A\tdefault\t立绘\t窗:左上\n\
A\t副\tNA\t窗\n\
A\t三\tNA\t别的窗\n\
B\tdefault\tNA\t框\n";
    let rgl = "<animation>:立绘\n\
<move:立绘>:位置\n\
<move:另一个>:网格[7,3]\n\
<bubble>:窗(\"\",\"正文\")\n\
<bubble>:框\n\
<clear>:窗\n\
<background>:背景\n\
<BGM>:曲\n\
[A]:你好{声;5}\n\
[A]:嗯{声;*0.5}\n";
    let cases: [(&str, &str, RenameCounts); 9] = [
        ("ChatWindow", "窗", counts(0, 2, 2)), // chartab 窗:左上 + 窗；bubble 表达式 + clear
        ("Bubble", "框", counts(1, 1, 1)),     // 窗.sub_Bubble；角色表；<bubble>:框
        ("Animation", "立绘", counts(1, 1, 2)), // 窗.sub_Anime；角色表；<animation> + <move> target
        ("Background", "背景", counts(0, 0, 1)),
        ("BGM", "曲", counts(0, 0, 1)),
        ("Audio", "声", counts(0, 0, 2)), // 普通音效 + 星标音效
        ("Pos", "位置", counts(3, 0, 1)), // 框/窗/立绘 的 pos；<move:立绘>:位置
        ("Pos", "网格", counts(0, 0, 1)), // 只有 <move>:网格[7,3] 的下标算引用
        ("Text", "主", counts(1, 0, 0)),  // 框.Main_Text
    ];
    for (mtype, name, expect) in cases {
        let mut d = doc(media, chars, rgl);
        let got = rename_media(&mut d, mtype, name, "改名后");
        assert_eq!(got, expect, "{}|{}", mtype, name);
    }
    // ht_target 也走 media，单独验一次
    let mut d = doc(media, chars, rgl);
    assert_eq!(rename_target(&mut d, "主", "正文源"), counts(0, 0, 1));
    assert!(d.media.contains("ht_target=正文源"));
}

#[test]
fn audio_rename_checked_syncs_directives_and_keeps_plain_text() {
    let media = "下雨音效 = Audio(filepath='@/audio/rain.wav',volume=100)\n\
下雨音效2 = Audio(filepath='@/audio/rain2.wav',volume=100)\n";
    let chars = "Name\tSubtype\tAnimation\tBubble\n旁白\tdefault\tNA\tNA\n";
    let rgl = "[旁白]:窗外下雨音效真好听，下雨音效2也不错。{下雨音效;5}{下雨音效2}\n\
<全局:节奏音=下雨音效 每几轮播放一次节奏音=2 从第几句开始=1 模式=叠加>\n\
<音效预设:夜雨=机器人 强度=80 节奏音=下雨音效 句数=3>\n\
[旁白]<节奏音=下雨音效>:正文里也提到了下雨音效\n\
# 节奏音:下雨音效 每几轮播放一次节奏音=3\n\
[旁白]:随机{下雨音效}\n";
    let mut d = doc(media, chars, rgl);
    let c = rename_media_checked(&mut d, "Audio", "下雨音效", "下雨2音效").unwrap();
    // 2 条对话音效 + 全局节奏音 + 音效预设 + 角色头节奏音 + 旧注释节奏音
    assert_eq!(c.logfile, 6, "counts={c:?}\nrgl={}", d.rgl);
    assert_eq!(c.mediadef, 0);
    assert!(d.media.contains("下雨2音效 = Audio(filepath='@/audio/rain.wav'"));
    assert!(d.media.contains("下雨音效2 = Audio(filepath='@/audio/rain2.wav'"));
    // 普通正文里的同名文字、前缀相同的其他资源都不能被改
    assert!(d.rgl.contains("窗外下雨音效真好听，下雨音效2也不错"), "{}", d.rgl);
    assert!(d.rgl.contains("{下雨音效2}"), "{}", d.rgl);
    assert!(d.rgl.contains("正文里也提到了下雨音效"), "{}", d.rgl);
    assert!(d.rgl.contains("{下雨2音效;5}"), "{}", d.rgl);
    assert!(d.rgl.contains("{下雨2音效}"), "{}", d.rgl);
    assert!(d.rgl.contains("节奏音=下雨2音效 每几轮"), "{}", d.rgl);
    assert!(d.rgl.contains("节奏音=下雨2音效 句数=3"), "{}", d.rgl);
    assert!(d.rgl.contains("[旁白]<节奏音=下雨2音效>:"), "{}", d.rgl);
    assert!(d.rgl.contains("节奏音:下雨2音效 每几轮"), "{}", d.rgl);
}

#[test]
fn audio_rename_checked_handles_random_pool_and_rejects_unsafe_cases() {
    let media = "雨声 = Audio(filepath='@/a.wav',volume=100)\n雨声2 = Audio(filepath='@/b.wav',volume=100)\n";
    let chars = "Name\tSubtype\tAnimation\tBubble\n旁白\tdefault\tNA\tNA\n";
    let rgl = "<全局:节奏音=随机打字音(雨声,雨声2) 每几轮播放一次节奏音=2 模式=叠加>\n\
[旁白]:普通文本里的雨声和雨声2。\n";
    let mut d = doc(media, chars, rgl);
    let c = rename_media_checked(&mut d, "Audio", "雨声", "雨声新").unwrap();
    assert_eq!(c.logfile, 1, "rgl={}", d.rgl);
    assert!(d.rgl.contains("随机打字音(雨声新,雨声2)"), "{}", d.rgl);
    assert!(d.rgl.contains("普通文本里的雨声和雨声2"), "{}", d.rgl);

    // 新名与其他素材冲突：拒绝且不改动
    let mut d = doc(media, chars, rgl);
    let before = d.clone();
    let err = rename_media_checked(&mut d, "Audio", "雨声", "雨声2").unwrap_err();
    assert!(err.contains("已经有叫"), "{err}");
    assert_eq!(d, before);
    // 非法字符
    let err = rename_media_checked(&mut d, "Audio", "雨声", "坏=名").unwrap_err();
    assert!(err.contains("不能用于脚本引用"), "{err}");
    assert_eq!(d, before);
    // 找不到旧定义
    let err = rename_media_checked(&mut d, "Audio", "不存在", "新名").unwrap_err();
    assert!(err.contains("找不到"), "{err}");
    assert_eq!(d, before);
    // 与内置节奏音重名：引用归属有歧义，拒绝
    let media2 = "木鱼 = Audio(filepath='@/m.wav',volume=100)\n";
    let mut d = doc(media2, chars, "[旁白]:{木鱼}\n");
    let before = d.clone();
    let err = rename_media_checked(&mut d, "Audio", "木鱼", "木鱼2").unwrap_err();
    assert!(err.contains("内置节奏音"), "{err}");
    assert_eq!(d, before);
    // 含旧名但无法解析的行：无法确认引用归属，拒绝
    let mut d = doc(media, chars, "这一行解析不了 {雨声}\n");
    let before = d.clone();
    let err = rename_media_checked(&mut d, "Audio", "雨声", "雨声新").unwrap_err();
    assert!(err.contains("第 1 行"), "{err}");
    assert_eq!(d, before);
}

#[test]
fn sound_header_tags_survive_other_renames() {
    let mut d = doc(
        "A_正常 = Animation(filepath='a.png')\n",
        "Name\tSubtype\tAnimation\tBubble\nA\tdefault\tA_正常\tNA\n",
        "[A]<节奏音=木鱼>:你好\n",
    );
    let c = rename_media(&mut d, "Animation", "A_正常", "A_喜");
    assert_eq!(c.chartab, 1);
    assert!(d.rgl.contains("<节奏音=木鱼>"), "{}", d.rgl);
    assert!(d.rgl.starts_with("[A]"), "{}", d.rgl);
}
