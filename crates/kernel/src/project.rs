//! 文档装配：把前端提交的字符串包成可编译的 Project；以及内置示例工程。
use crate::error::Diagnostics;
use crate::model::*;
use std::collections::BTreeMap;

pub fn parse_doc(doc: &ProjectDoc) -> (Project, Diagnostics) {
    let mut diag = Diagnostics::default();
    let (script, d1) = crate::syntax::parse_rgl_with_diags(&doc.rgl);
    merge(&mut diag, d1);
    let (media, d2) = crate::media::parse_media_def_with_diags(&doc.media);
    merge(&mut diag, d2);
    let characters = if doc.chars.trim().is_empty() {
        CharacterTable::default()
    } else {
        match crate::media::parse_char_table_tsv(&doc.chars) {
            Ok(t) => t,
            Err(e) => {
                diag.error(e);
                CharacterTable::default()
            }
        }
    };
    let mut config = doc.config.clone();
    if config.width == 0 {
        config.width = 1920;
    }
    if config.height == 0 {
        config.height = 1080;
    }
    if config.frame_rate == 0 {
        config.frame_rate = 30;
    }
    config.zorder = normalize_zorder(&config.zorder);
    let mut meta = doc.meta.clone();
    if meta.name.trim().is_empty() {
        meta.name = "未命名工程".into();
    }
    if meta.look.trim().is_empty() {
        meta.look = "ink".into();
    }
    let project = Project {
        meta,
        config,
        media,
        characters,
        script,
        source: ProjectSource::default(),
        overrides: doc.overrides.clone(),
        portraits: doc.portraits.clone(),
    };
    (project, diag)
}

pub fn compile_doc(doc: &ProjectDoc) -> (Project, Timeline, Diagnostics) {
    let (project, mut diag) = parse_doc(doc);
    let timeline = crate::timeline::compile(&project, &mut diag);
    (project, timeline, diag)
}

fn merge(dst: &mut Diagnostics, src: Diagnostics) {
    dst.errors.extend(src.errors);
    dst.warnings.extend(src.warnings);
}

/// 增量编辑时迁移覆盖层：以旧/新剧本行做 LCS 对齐，尽量把调整留在原台词上。
pub fn remap_overrides(old: &str, new: &str, overrides: &Overrides) -> Overrides {
    let old_lines: Vec<&str> = old.lines().collect();
    let new_lines: Vec<&str> = new.lines().collect();
    let pairs = align_lines(&old_lines, &new_lines);
    let mut out = Overrides {
        global: overrides.global.clone(),
        line_conflicts: overrides.line_conflicts.clone(),
        lines: BTreeMap::new(),
        markers: overrides.markers.clone(),
    };
    for (oi, ni) in pairs {
        if let Some(v) = overrides.lines.get(&(oi + 1).to_string()) {
            out.lines.insert((ni + 1).to_string(), v.clone());
        }
    }
    out
}

fn align_lines(a: &[&str], b: &[&str]) -> Vec<(usize, usize)> {
    // LCS（长度上限 4000，超出则退化为同位映射）
    if a.len() * b.len() > 4_000_000 {
        return (0..a.len().min(b.len())).map(|i| (i, i)).collect();
    }
    let (n, m) = (a.len(), b.len());
    let mut dp = vec![vec![0u16; m + 1]; n + 1];
    for i in (0..n).rev() {
        for j in (0..m).rev() {
            dp[i][j] = if a[i].trim() == b[j].trim() {
                dp[i + 1][j + 1] + 1
            } else {
                dp[i + 1][j].max(dp[i][j + 1])
            };
        }
    }
    let (mut i, mut j) = (0, 0);
    let mut out = vec![];
    while i < n && j < m {
        if a[i].trim() == b[j].trim() {
            out.push((i, j));
            i += 1;
            j += 1;
        } else if dp[i + 1][j] >= dp[i][j + 1] {
            i += 1;
        } else {
            j += 1;
        }
    }
    out
}

pub fn sample_doc() -> ProjectDoc {
    let rgl = r#"#s 第一幕 · 雪夜来访
<fx:text.title>:time=(0,100),text=第一幕 · 雪夜来访
<background>:bg_street
<BGM>:音乐_雪夜
<fx:weather.snow>:amount=(0.35,0.35)
[KP]:雪落在旧宅的屋檐上，像有人在外头轻轻叩门。{音效_门;10}
[KP]:小白站在街灯下，呼出的白气很快散掉。他没带伞。
[小白.default]:……门是虚掩的。
[小白.生气]:小黑，你最好解释一下。书房里为什么会有第二组脚印？
[小黑.冷淡]:先进去。外面太冷，我不想在雪里跟你吵。
<background><cross=24>:bg_hall
<fx:prop.show>:name=怀表
[小黑.思考]:玄关的钟停在十一点四十七分。我上次来，它还走着。
[小白.default]:钟摆上有血。[b]很新。[/b]
<dice>:(侦查,100,45,17)
[KP]:骰子滚过地板，停在[b][fg:#E8B45A]17[/fg][/b]。成功。你注意到钟摆后面卡着一小片深色布料。
[小黑.害怕]:那不是我的。
<fx:prop.clear>:
<background><black_pass_up_major=28>:bg_study
<BGM>:音乐_弦乐
<fx:prop.show>:name=手电筒,pos=(1268,612)
<fx:fx.vignette>:amount=(0.45,0.45)
[KP]:书房里没有开灯。只有书桌上一盏绿罩台灯，把两个人的影子拉得很长。
[小白.default]:<w2w=4>你听见了吗？
<wait>:20
[KP]:阁楼上传来一声很轻的响动，像有人把箱子合上。
[小黑.冷淡]:……老管家说他今晚不在城里。
[老管家]:少爷，门我没有锁。
<fx:camera.push>:time=(0,45),amount=(1.18,1.18)
<fx:fx.flash>:time=(0,45),amount=(0.55,0.55)
[KP]:雷声落下来的那一瞬，窗玻璃上映出第三个人影。
<fx:prop.clear>:
<background><cross=20>:bg_window
<fx:weather.rain>:amount=(1,1)
<BGM>:stop
[小白.生气]:跑。{音效_雷;6}
<wait>:30
#s 第二幕 · 阁楼
<background><cross=30>:bg_study
<BGM>:音乐_弦乐
<fx:weather.clear>:
<fx:fx.vignette>:amount=(0.35,0.35)
<fx:prop.show>:name=旧照片
[KP]:照片上是二十年前的旧宅，门口站着四个人。第四个被剪掉了。
[小黑.思考]:剪口很整齐。不是临时起意。
[小白.释然]:……我知道是谁了。
<dice>:(灵感,100,60,52)
[KP]:灵感成功。你想起老管家那句话里的破绽：他说“门我没有锁”，可他今晚根本不该有钥匙。
<fx:camera.reset>:time=(0,0)
<fx:fx.vignette>:amount=(0.6,0.6)
[小白.default]:<l2l>所以，第三个人一直在这栋房子里。
[KP]:[b]第一幕 · 完[/b]
#e
"#;
    let media = r#"# 位置
左位 = FreePos(120,760)
右位 = FreePos(1050,760)

# 背景
bg_street = Background(filepath='bg:street',pos=(0,0),label='雪夜街道')
bg_hall = Background(filepath='bg:hall',pos=(0,0),label='旧宅玄关')
bg_study = Background(filepath='bg:study',pos=(0,0),label='旧宅书房')
bg_window = Background(filepath='bg:window',pos=(0,0),label='雨夜窗')
bg_void = Background(filepath='bg:void',pos=(0,0),label='虚空')

# 立绘
bai = Animation(filepath='char:bai',pos=(438,1080),height=1010,scale=1.0,anchor='bottom')
hei = Animation(filepath='char:hei',pos=(1500,1080),height=1010,scale=1.0,anchor='bottom')

# 气泡
bubble_left = Bubble(pos=(96,690),size=(820,318),font_size=34,line_limit=18,shape='round',tail='left',fill='#F6F0E2',text_color='#211D18',name_plate='true')
bubble_right = Bubble(pos=(1004,690),size=(820,318),font_size=34,line_limit=18,shape='round',tail='right',fill='#F6F0E2',text_color='#231F1A',name_plate='true')
bubble_caption = Bubble(pos=(196,132),size=(1528,232),font_size=31,line_limit=36,shape='caption',tail='none',fill='rgba(8,10,14,0.58)',text_color='#EDE6D6',caption='true')

# 音乐与音效
音乐_雪夜 = BGM(filepath='bgm:snow',volume=0.5)
音乐_弦乐 = BGM(filepath='bgm:tension',volume=0.55)
音效_门 = Audio(filepath='sfx:door')
音效_雷 = Audio(filepath='sfx:thunder')
音效_翻页 = Audio(filepath='sfx:paper')

# 道具
怀表 = Animation(filepath='prop:watch',pos=(960,480),scale=1.0)
手电筒 = Animation(filepath='prop:flashlight',pos=(1268,612),scale=1.0,alpha=95)
旧照片 = Animation(filepath='prop:photo',pos=(760,558),scale=1.0,alpha=100)
"#;
    let chars =
        "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\tHeader\tHitPoint\n\
KP\tdefault\tNA\tbubble_caption\tNA\t240\t0\t旁白\tNA\n\
小白\tdefault\tbai\tbubble_left\tNA\t205\t0\t小白\tNA\n\
小白\t生气\tbai\tbubble_left\tNA\t195\t0\t小白\tNA\n\
小白\t释然\tbai\tbubble_left\tNA\t215\t0\t小白\tNA\n\
小白\t思考\tbai\tbubble_left\tNA\t210\t0\t小白\tNA\n\
小白\t开心\tbai\tbubble_left\tNA\t220\t0\t小白\tNA\n\
小白\t害怕\tbai\tbubble_left\tNA\t205\t0\t小白\tNA\n\
小黑\tdefault\thei\tbubble_right\tNA\t230\t0\t小黑\tNA\n\
小黑\t冷淡\thei\tbubble_right\tNA\t225\t0\t小黑\tNA\n\
小黑\t思考\thei\tbubble_right\tNA\t210\t0\t小黑\tNA\n\
小黑\t开心\thei\tbubble_right\tNA\t240\t0\t小黑\tNA\n\
小黑\t害怕\thei\tbubble_right\tNA\t210\t0\t小黑\tNA\n\
小黑\t生气\thei\tbubble_right\tNA\t215\t0\t小黑\tNA\n\
老管家\tdefault\tNA\tbubble_caption\tNA\t190\t0\t老管家\tNA\n";
    let mut portraits = BTreeMap::new();
    portraits.insert(
        "小白".to_string(),
        BTreeMap::from([
            ("default".to_string(), "bai-normal".to_string()),
            ("生气".to_string(), "bai-angry".to_string()),
            ("释然".to_string(), "bai-relieved".to_string()),
            ("思考".to_string(), "bai-think".to_string()),
            ("开心".to_string(), "bai-happy".to_string()),
            ("害怕".to_string(), "bai-scared".to_string()),
        ]),
    );
    portraits.insert(
        "小黑".to_string(),
        BTreeMap::from([
            ("default".to_string(), "hei-normal".to_string()),
            ("冷淡".to_string(), "hei-cold".to_string()),
            ("思考".to_string(), "hei-think".to_string()),
            ("开心".to_string(), "hei-happy".to_string()),
            ("害怕".to_string(), "hei-scared".to_string()),
            ("生气".to_string(), "hei-angry".to_string()),
        ]),
    );
    ProjectDoc {
        meta: ProjectMeta {
            name: "雪夜旧宅".into(),
            describe: "一场雪夜里的旧宅探访。演示：台词卡、气泡、立绘、骰子、镜头与天气。".into(),
            author: "摸工坊演示".into(),
            cover: String::new(),
            licence: "CC BY-NC-SA".into(),
            look: "ink".into(),
        },
        config: Config::default(),
        rgl: rgl.into(),
        media: media.into(),
        chars: chars.into(),
        overrides: Overrides::default(),
        portraits,
    }
}
/// 诊断教学单独提供，正常示例不带故障，练习只在此处注入三种真实问题。
pub fn troubleshooting_doc() -> ProjectDoc {
    let mut d = sample_doc();
    d.meta.name = "雪夜旧宅 · 排错练习".into();
    d.meta.describe = "在问题清单中找出缺少的角色、差分和立绘。".into();
    d.chars = d
        .chars
        .lines()
        .filter(|s| !s.starts_with("老管家\t") && !s.starts_with("小黑\t害怕\t"))
        .collect::<Vec<_>>()
        .join("\n");
    if let Some(p) = d.portraits.get_mut("小黑") {
        p.remove("害怕");
    }
    d.rgl = d.rgl.replace("<fx:prop.show>:name=怀表", "<animation>:遗失的怀表");
    d
}
