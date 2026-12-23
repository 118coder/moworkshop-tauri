//! 互动式对话演出系统（移植自 RMVA《又一对话框》YAWMP v5.1.0，并在摸工坊扩展为多人座位）。
//!
//! 负责统一管理五项互动能力：
//! 1. 【镜像翻转】按侧边（左/右）或角色独立水平镜像翻转。
//! 2. 【互动式对话】（Turn 模式）：从双人到十人，各自有固定座位，发言者在前排激活，其余退后待命。
//! 3. 【互动式对话-主角模式】（Host 模式）：主角常驻主侧，其他角色在对侧轮换客席。
//! 4. 【角色交替进场退场】：进场滑入淡入、退场滑出淡出、未发言方支持 dim / opacity / blur / exit 弱化并退后下沉。
//! 5. 【立绘中途切换】：台词内 `\S[差分或立绘名]` / `[switch:...]` 按可见字符进度推算切换帧并随同帧播放确定性生效。
//!
//! 开场规则（摸工坊扩展）：互动模式打开后并不是每句都排位。场上还没有互动座位上的角色时，
//! 只有「这一句之后场上有两个及以上有立绘的角色」才开场；与没有立绘的说话者同句
//! （如「[旁白,小明]」）或只有一个有立绘的角色时，立绘按普通模式站在预设位置。
//!
//! 模块拆分（公共路径仍为 `crate::interactive::*`）：
//! - `config`：模式/开关枚举、`InteractiveConfig`、座位几何 `seat_coords`；
//! - `directive`：`<set:*>` / `<interactive:*>` 指令解析与镜像查询；
//! - `seats`：座位占用者、座位切换、进出场与精灵收集；
//! - `turn`：单席/双席与主角模式的发言编排；
//! - `state`：场景精灵同步、开关/回位滑动与普通模式应用；
//! - `switch`：台词内中途切换 `\S[...]` 的解析与帧定位。

use std::collections::BTreeMap;

use crate::model::SpriteState;

// 互动能力子模块：保持 `interactive.rs` 作为公共入口，
// 所有原 `crate::interactive::*` 公共路径与 `interactive::tests` 测试路径继续可用。
#[path = "features/interactive/config.rs"]
mod config;
#[path = "features/interactive/directive.rs"]
mod directive;
#[path = "features/interactive/seats.rs"]
mod seats;
#[path = "features/interactive/turn.rs"]
mod turn;
#[path = "features/interactive/state.rs"]
mod state;
#[path = "features/interactive/switch.rs"]
mod switch;
#[cfg(test)]
#[path = "features/interactive/tests.rs"]
mod tests;

pub use config::{
    parse_turn_seats, resolve_exit_spec, seat_coords, ExitMotion, InteractiveConfig,
    InteractiveMode, SeatLayout, SeatSystem, Side, SwitchTiming, WeakenType,
    MAX_INTERACTIVE_SEATS,
};

#[derive(Debug, Clone)]
struct SlotOccupant {
    /// 座位号：交替模式从主侧一端数起，主角模式 0 是主侧、1 是对侧。
    seat: usize,
    /// 朝外的方向：左侧为负、右侧为正、中座为 0。弱化后退和滑入滑出都沿这个方向。
    sign: f64,
    sprite: SpriteState,
    active: bool,
    was_active: bool,
    enter_start: u64,
    enter_dur: u64,
    state_start: u64,
    state_dur: u64,
    exit_start: Option<u64>,
    exit_dur: u64,
    /// 最近一次发言的帧。满座时这个数最小的让位。
    last_spoke: u64,
    /// 保留入座时的原位置（首次进入互动/已在场/剧本显式摆放）：之后再开口也不吸到座位锚点。
    keep_pos: bool,
    /// 本次退场使用的动画类型；写入精灵 interactive.weaken 的 `exit:<mode>` 供前端按模式播放。
    exit_motion: ExitMotion,
}

#[derive(Debug, Clone, Default)]
pub struct PortraitManager {
    pub cfg: InteractiveConfig,
    /// 场上座位。交替模式有 `seats` 个，主角模式固定两个。
    seats: Vec<Option<SlotOccupant>>,
    exiting: Vec<SlotOccupant>,
    /// 最近发言的座位。新角色优先坐离它最远的空位。
    last_active: Option<usize>,
    /// 还没开场时按普通模式站在场上的立绘；开场时据此判断谁已经在了。
    stage: Vec<SpriteState>,
    /// 座位对应的布局（模式、座位数、主侧、同场席位制、阵型）。布局变了才重新摆位，不动用户显式摆放的坐标。
    layout: Option<(InteractiveMode, usize, Side, SeatSystem, SeatLayout)>,
    /// 进入互动前普通模式里各角色的位置（name -> x, y），供首次入座时滑向座位。
    open_from: BTreeMap<String, (f64, f64)>,
    /// 关闭互动时座位上各角色的位置（name -> x, y），供回到普通模式时滑回原位。
    return_from: BTreeMap<String, (f64, f64)>,
    /// 刚从普通模式切到互动模式，等待下一次 sync_scene_sprites 捕获普通站位。
    opening: bool,
}
