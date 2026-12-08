# Jelly Move — Virtual Guitar & Instrument Engine

> 模块设计文档 v0.1 · MVP · Mode A（Discrete Trigger） · 状态：待实现与验证

## 1. 背景与目标

Jelly Move 原始项目希望将客户的身体动作实时转换为音乐反馈，由音乐治疗师现场进行吉他伴奏，并根据客户舒适的活动范围进行个性化校准。本模块在此基础上新增虚拟吉他能力：客户的一次有效动作可以触发一个吉他音符、完整和弦、扫弦或分解和弦。虚拟吉他是可选音源，并不取代治疗师的现场演奏。

### 1.1 MVP 范围

- 通过 Tone.js Sampler 播放真实吉他采样，优先支持 Nylon Guitar 和 Acoustic Guitar（钢弦）。
- 支持 Single Note、Block Chord、Strumming、Arpeggio 四种演奏方式。
- 支持治疗师在 Design Mode 中逐动作配置乐器、音符/和弦、演奏方式、方向、速度、时值和力度，并试听、保存和发布。
- 客户在 Play Mode 中选择已发布 Mapping Profile，通过 Mode A 触发音乐；不需要操作虚拟琴弦。
- 支持音源预加载、音量、静音、暂停、停止和异常处理。
- 保持现有动作识别及离散触发状态机不变。

非 MVP：实时连续空气吉他、手势识别扫弦方向、真实弦/品位物理建模、自动伴奏、自动和声生成、自动节拍同步、录音及多轨混音。Electric Guitar 和更多乐器作为后续扩展。

## 2. 技术选型

| 方案 | 用途 | 取舍 |
| --- | --- | --- |
| Tone.Sampler + 吉他采样 | 主音源 | 自然音色；依赖采样质量、下载、解码与授权 |
| Tone.PluckSynth | 可选轻量备用音源 | 无须采样；不保证真实吉他音色，多音需独立声部管理 |
| SoundFont / smplr | 后续可选适配器 | 可扩充标准乐器音色；引入额外资源与依赖 |

MVP 使用已有 Tone.js 音频架构，不引入音频后端。采样资源建议自托管。tonejs-instruments 可作为候选资源来源，但必须逐项核实实际文件、原始采样来源与再分发/商用许可；仓库可访问不意味着所有录音都可自由部署。未核验资源不得进入正式发布包。

## 3. 模块架构

```mermaid
flowchart TD
  A[Teachable Machine pose recognition] --> B[Mode A trigger engine]
  B --> C[Movement event]
  C --> D[Mapping resolver]
  P[Published Mapping Profile] --> D
  T[Therapist preview] --> D
  D --> E[Performance planner]
  E --> F[Instrument manager]
  R[Sample manifest and loader] --> F
  F --> G[Guitar sampler]
  F --> H[Other instrument adapters]
  G --> I[Session gain and limiter]
  H --> I
  I --> J[Audio destination]
  E --> K[Playback status and UI]
```

| 组件 | 职责 |
| --- | --- |
| MappingResolver | 根据固定 Profile 版本解析动作与演奏配置 |
| ChordLibrary | 将和弦名转换为有序的真实吉他 voicing |
| PerformancePlanner | 将单次事件展开为有序音符和相对时间偏移 |
| InstrumentManager | 加载、缓存、获取、释放音源适配器 |
| GuitarSampler | 使用 Tone.Sampler 调度吉他采样 |
| AudioSession | 控制会话生命周期、取消未来音符、静音、限音 |
| PreviewController | 隔离治疗师试听与正式活动 |

## 4. 音乐治疗师流程：Design Mode

1. 打开 Mapping Designer，创建或编辑 Draft Profile，选择已配置动作。
2. 为该动作选择 Instrument：Nylon Guitar / Acoustic Guitar；也可保留已有钢琴或合成器音色。
3. 选择 Playing Style：Single Note / Block Chord / Strumming / Arpeggio。
4. 选择音符或和弦；扫弦模式选择 Downstroke 或 Upstroke；分解和弦选择 Low-to-high 或 High-to-low。
5. 调整音符时值、力度、主音量、弦间隔；试听单条映射。
6. 使用摄像头校准并试奏，确认动作仅触发一次演奏事件、音乐与现场伴奏协调。
7. 保存草稿，验证配置和音源后由治疗师确认发布。编辑已发布配置时创建新版本。

```mermaid
flowchart LR
  A[Select movement] --> B[Choose instrument]
  B --> C[Choose playing style]
  C --> D[Set note or chord]
  D --> E[Preview]
  E --> F[Camera test]
  F --> G{Valid and confirmed?}
  G -->|No| C
  G -->|Yes| H[Publish profile]
```

### 4.1 界面建议

```text
Jelly Move / Mapping Designer                         Draft
Movement        Right Arm Up
Instrument      Acoustic Guitar             [Ready]
Playing style   Arpeggio
Chord           C Major (open voicing)
Direction       Low to high
String interval 50 ms
Note duration   0.8 s
Velocity        0.55
                [Preview] [Stop preview]
[Camera Test]   [Save Draft]   [Publish]
```

采用网站现有 Lovable-inspired 视觉风格：暖中性色背景、清晰炭黑文字、柔和圆角、克制渐变。此示例沿用用户刚才在交互原型中选择的 Acoustic Guitar / RightArmUp / C / Arpeggio / 50 ms；不是全局强制默认值。

Single Note 仅显示音符选择；Block Chord 不显示弦间隔；Strumming / Arpeggio 才显示方向与间隔。无效字段明确提示，不静默纠正。试听必须在音源就绪后启用，重复点击试听先取消旧试听。试听事件不计入客户会话统计。

## 5. 客户流程：Play Mode

```mermaid
flowchart TD
  A[Select published activity] --> B[Start: unlock audio and preload samples]
  B --> C{Model and audio ready?}
  C -->|No| D[Show error and retry or exit]
  C -->|Yes| E[Wait for stable Neutral]
  E --> F[ARMED]
  F --> G[Stable movement]
  G --> H[Play one performance plan]
  H --> I[LOCKED: no repeat]
  I -->|Stable Neutral and cooldown| F
  I -->|Pause / Stop| J[Cancel playback and release resources as appropriate]
  J -->|Resume| E
```

客户只需选择活动、点击开始、完成舒适动作、返回休息姿势并重复。界面反馈使用简明的 Ready / Move / Rest、当前声音或音符以及可选动画，不展示复杂乐器参数。治疗师可暂停、静音、停止，并同时提供现场吉他伴奏。

保持动作不重复发声。一个扫弦或分解和弦虽然包含多个音符，但只计为一次 movement event。自然音尾可以延续至下一次事件，是否允许重叠由音频策略控制，而非改变动作识别状态机。

## 6. 吉他音符与和弦模型

标准调弦由低音弦到高音弦为 E2、A2、D3、G3、B3、E4（6→1 弦）。使用 MIDI 音高或科学音高记法。吉他和弦必须保留真实的弦序和重复音，不能将和弦简单去重为 C4/E4/G4。

| Chord | 指法（6→1；x=不弹） | 实际音符（低弦到高弦） |
| --- | --- | --- |
| C | x32010 | C3 E3 G3 C4 E4 |
| G | 320003 | G2 B2 D3 G3 B3 G4 |
| Am | x02210 | A2 E3 A3 C4 E4 |
| Em | 022000 | E2 B2 E3 G3 B3 E4 |
| D | xx0232 | D3 A3 D4 F#4 |
| A | x02220 | A2 E3 A3 C#4 E4 |
| E | 022100 | E2 B2 E3 G#3 B3 E4 |
| A7 | x02020 | A2 E3 G3 C#4 E4 |
| B7 | x21202 | B2 D#3 A3 B3 F#4 |
| E7 | 020100 | E2 B2 D3 G#3 B3 E4 |

MVP 支持上述开放和弦和自定义音符数组。自定义数组按治疗师输入顺序演奏，不声称一定对应真实可弹的吉他指法。移调时应重新选择合适 voicing，不能仅修改和弦标签；自动指法搜索后续实现。

## 7. 演奏方式及时间调度

| Style | 音符数 | 调度规则 | 推荐初始间隔 |
| --- | --- | --- | --- |
| single-note | 1 | t0 | 无 |
| block-chord | 多个 | 所有音符 t0 | 0 ms |
| strum | 多个 | t0 + i × interval | 30 ms（10–80 ms 可调） |
| arpeggio | 多个 | t0 + i × interval | 150 ms（50–350 ms 可调） |

Downstroke 按低弦到高弦；Upstroke 相反。Arpeggio 同样支持正序和逆序，后续可扩展自定义指序。

示例：C 大调分解和弦，50 ms 间隔（当前原型选择）。

| 音符 | 相对触发时间 |
| --- | ---: |
| C3 | 0 ms |
| E3 | 50 ms |
| G3 | 100 ms |
| C4 | 150 ms |
| E4 | 200 ms |

最后一音的起始偏移 = (N−1) × interval。音符时值不等于演奏事件总长度；若每音持续 0.8 s，该示例的计划结束时间为约 1.0 s（另加采样 release 音尾）。默认不强制节拍对齐，优先保持动作与音乐的及时反馈。

### 7.1 纯函数 PerformancePlanner

```ts
type Style = 'single-note' | 'block-chord' | 'strum' | 'arpeggio';
type Mapping = {
  instrumentId: string;
  style: Style;
  notes: string[]; // 已解析且验证的 voicing，低弦→高弦
  direction?: 'forward' | 'reverse';
  intervalMs?: number;
  durationSeconds: number;
  velocity: number;
};
type PlannedNote = {
  note: string; offsetSeconds: number;
  durationSeconds: number; velocity: number;
};

function buildPlan(m: Mapping): PlannedNote[] {
  // 调用前须完成配置校验，包括音高、有限数值、时值及音符数量。
  const notes = m.direction === 'reverse' ? [...m.notes].reverse() : [...m.notes];
  const sequential = m.style === 'strum' || m.style === 'arpeggio';
  const spacing = sequential ? (m.intervalMs ?? (m.style === 'strum' ? 30 : 150)) / 1000 : 0;
  return notes.map((note, i) => ({
    note, offsetSeconds: i * spacing,
    durationSeconds: m.durationSeconds, velocity: m.velocity
  }));
}
```

## 8. 音源加载与音频适配器

建议用资源清单记录实际采样音高、文件路径、版本、来源和授权。采样文件名与音高由真实资源决定，以下为示例而非已取得的素材：

```ts
const guitar = new Tone.Sampler({
  urls: { E2: 'E2.mp3', A2: 'A2.mp3', D3: 'D3.mp3',
          G3: 'G3.mp3', B3: 'B3.mp3', E4: 'E4.mp3' },
  baseUrl: '/samples/guitar-acoustic/v1/',
  release: 0.6
});
```

Tone.Sampler 对缺失音高使用附近采样移调。真实吉他同音异弦、拨弦力度及琴弦共鸣在此方案中只是近似。音色质量不足时优先增加采样密度，而非增加无意义的效果器。

适配器接口：

```ts
interface InstrumentAdapter {
  load(): Promise<void>;
  isReady(): boolean;
  playNote(note: string, duration: number, audioTime: number, velocity: number): void;
  releaseAll(audioTime: number): void;
  dispose(): void;
}
```

- 在用户点击 Start/Preview 时通过 `await Tone.start()` 解锁 AudioContext。
- 预加载当前 Profile 涉及的所有音源，并等待加载/解码成功；使用 Sampler 的 onload/onerror 或等效 Promise 包装及超时。未就绪不得启动正式识别。
- 使用单个共享 AudioContext 与 master bus；按乐器 ID + 资源版本缓存音源，不为每个动作创建新的 Sampler。
- 加载失败时提供 Retry；只有治疗师明确接受备用音源后才能替换，不静默改变音乐活动。
- `Tone.Sampler` 与 `Tone.PluckSynth` 的播放能力不同，备用适配器必须经过独立多音测试，不直接将其视为可互换的复音乐器。

## 9. 调度取消、音量和资源生命周期

为防止分解和弦后续音符在暂停后仍然响起，采用每个会话独立的调度队列及输出总线。不要一次性将长序列全部提交给不可取消的音频节点。

MVP 推荐用 Tone.Transport 的一次性事件调度每个 PlannedNote，记录事件 ID，并在回调中检查 session generation / 状态。使用回调提供的精确 audio time 调用 Sampler，避免用普通 setTimeout 直接作为音频时钟。Transport API 依赖所锁定的 Tone.js 版本，实现时验证 `scheduleOnce`、`clear`、`getSecondsAtTime` 等实际接口。应用独占 Transport，若已有其他音乐功能共享 Transport，需改为隔离调度器，不应全局停止其他乐器。

```text
play(event, mapping):
  reject unless session READY and instrument loaded
  plan = buildPlan(mapping)
  generation = current generation
  for each planned note:
    schedule once at base audio timeline + note offset
    callback(audioTime):
      if generation still current and session active:
        adapter.playNote(note, duration, audioTime, velocity)
  register scheduled IDs and remove each after execution

pause/stop/mute:
  increment generation
  clear all pending IDs for this session
  close session gain gate with short ramp (~10 ms)
  release active notes
  retire old output bus / sources as needed
```

已提交给 Web Audio 的未来声音可能无法仅通过清除 Transport 事件取消。暂停、静音、停止须同步关闭会话输出门；恢复时不得重新打开可能残留未来音符的旧总线。必要时隔离并重建会话播放节点，复用已解码资源，旧节点静音后释放。Resume 重新确认 Neutral，不补播暂停期间的事件。

推荐初始 master volume −18 dB、velocity 0.55，使用短增益渐变和 limiter（例如 −1 dBFS 阈值）防止突变和数字削波。dBFS 不代表实际声压安全，治疗师应从低音量开始调节设备。每次最多 6 个吉他音符；设置全局声部预算（例如 24 个计划/活动音符），超出时取消最早未完成计划、渐弱其可控声部；若适配器无法单独释放声部，采用整事件隔离总线或保守拒绝新音频计划并记录原因。以上策略不应导致系统误报已播放。

## 10. Mapping Profile 扩展与兼容性

建议 schemaVersion 2，将旧的动作→音符数组扩展为动作→演奏配置。继续保留现有模型、识别阈值、Neutral、稳定窗口、冷却时间及发布版本字段。

```json
{
  "schemaVersion": 2,
  "profileId": "guitar-demo",
  "version": 1,
  "status": "published",
  "audio": { "masterVolumeDb": -18 },
  "mapping": {
    "RightArmUp": {
      "instrumentId": "guitar-acoustic",
      "instrumentVersion": "v1",
      "style": "arpeggio",
      "chord": "C",
      "notes": ["C3", "E3", "G3", "C4", "E4"],
      "direction": "forward",
      "intervalMs": 50,
      "durationSeconds": 0.8,
      "velocity": 0.55
    },
    "LeftArmUp": {
      "instrumentId": "guitar-nylon",
      "instrumentVersion": "v1",
      "style": "single-note",
      "notes": ["E4"],
      "durationSeconds": 0.6,
      "velocity": 0.55
    }
  }
}
```

此 JSON 仅为音频相关字段示例，不是完整的 Profile。`notes` 为发布时冻结的实际音符序列，`chord` 为可选显示标签；标签与 voicing 不一致时阻止发布。Neutral/Other 不得配置为发声动作。

旧版 `mapping.RightArmUp = ["C4"]` 迁移为原默认乐器 + single-note；多音数组迁移为原默认乐器 + block-chord。保留旧版时值、力度与音量，不自动更换为吉他。迁移后作为草稿验证并发布新版本。

### 10.1 配置验证

- 类别必须存在于模型且已启用；Neutral/Other 保持无声。
- 乐器 ID、资源版本、演奏方式必须受支持；采样资源已就绪。
- 单音恰好一个音符；其他模式 2–6 个音符；科学音高有效且落在音源允许范围。
- 时值有限且为正（建议 0.1–3 秒），velocity 0–1，间隔按演奏方式约束；非序列模式忽略或拒绝无关字段，保持一致规则。
- 发布时冻结实际音符、音源版本与参数；正式活动使用不可变快照。

## 11. 会话事件与错误处理

每次有效动作创建唯一 eventId；日志区分 `movementTriggered`、`audioScheduled`、`audioStarted`（软件调度层确认）、`audioCancelled`、`audioFailed`。软件事件不证明声音实际从扬声器发出，不能等同临床动作完成度。设计试听与正式会话事件隔离。

| 异常 | 处理 |
| --- | --- |
| 音源下载失败、超时 | 不开始活动，显示 Retry / 返回设计模式 |
| AudioContext suspended | 暂停，提示点击恢复，重新确认 Neutral |
| 未知动作 | 不发声 |
| 模型丢失人体 | 按原状态机重置，不产生新事件 |
| Pause / Stop / 页面隐藏 | 取消未来音符、静音、释放活动音符；恢复不补播 |
| 切换 Profile / Instrument | 结束旧会话或试听，加载新配置及资源 |

默认不上传摄像头或音频，不录制现场伴奏；本地会话摘要仅保留必要事件数据。采样网络请求与日志存储须符合机构隐私要求。

## 12. 工程目录建议

```text
src/audio/
  audio-session.ts
  instrument-manager.ts
  sample-manifest.ts
  adapters/
    guitar-sampler.ts
    synth-adapter.ts
  chord-library.ts
  performance-planner.ts
  scheduler.ts
  preview-controller.ts
src/mapping/
  schema.ts
  migrate.ts
  validator.ts
public/samples/
  guitar-nylon/v1/
  guitar-acoustic/v1/
tests/
  chord-library.test.ts
  performance-planner.test.ts
  mapping-migration.test.ts
  audio-session.test.ts
  integration/
```

## 13. 测试与验收标准

| 场景 | 预期 |
| --- | --- |
| 单音 C4 | 一次动作触发一个 C4 |
| C 和弦 block | 五音同一计划起点，重复音高类别保留 |
| C downstroke / upstroke | 正序/逆序一致，30 ms 间隔 |
| C arpeggio 50 ms | 起点偏移 0/50/100/150/200 ms |
| 保持动作 5 秒 | 仅一个演奏事件 |
| 返回 Neutral 后重复 | 再产生一个演奏事件 |
| 分解和弦中途 Pause/Stop/Mute | 取消未播放音符，无残留可听声音；允许短淡出 |
| Resume | 等待 Neutral，无旧音符补播 |
| 设计试听 | 不进入正式会话计数 |
| Profile 迁移 | 原有乐器、音符、行为不变 |
| 音源失败 | 明确错误，无假播放成功 |
| 快速重复/重叠 | 声部数受限，无明显削波或资源泄漏 |
| 发布版本切换 | 当前活动不受草稿修改影响 |

工程试验目标（尚未验证）：音源预加载后，稳定动作确认至首音可听起点的中位延迟 ≤100 ms；端到端另计识别稳定窗口。通过外部录音或等效音频测量验证真实延迟。调度偏移可用离线测试和实际音频波形验证；试听与真实吉他的主观相似度由治疗师评估，不宣称临床效果。

## 14. 实施顺序

| 阶段 | 交付 |
| --- | --- |
| 1 | 合法采样资源清单、Sampler 适配器、单音与和弦试听 |
| 2 | ChordLibrary、PerformancePlanner、扫弦与分解和弦 |
| 3 | 安全调度取消、音量、静音、暂停、加载失败处理 |
| 4 | Mapping Designer 配置、校验、迁移、发布与 Play Mode 集成 |
| 5 | 浏览器兼容性、真实模型端到端测试、治疗师试用 |

## 15. 待确认与限制

- 原始 Proposal 提出现场吉他伴奏；虚拟吉他与上述实现是新增工程设计，而非原始需求已明确指定的技术。
- 默认优先尼龙弦，钢弦同属 MVP；具体采样、授权、音源大小、音色、参数及重叠策略需实际验证。
- 当前交互原型选择钢弦、C 和弦、分解和弦、50 ms 弦间隔，本设计将其保留为示例，不设为所有客户默认值。
- 参考代码为模块接口及核心算法示例，并非可直接部署的完整应用；未执行浏览器、音频或真实摄像头联调。
- 当前环境未找到此前生成的 v0.2 总体设计文件，本文依据对话中已确定的双流程、Mode A 及 Mapping Profile 约定编写独立补充设计，不声称已经修改原文档或核对现有代码仓库。

## 16. 参考资料

- 项目原始构想：Proposal.txt（AI-Assisted Movement-to-Music System）
- Tone.js 官方文档：https://tonejs.github.io/
- 候选采样仓库：https://github.com/nbrosowsky/tonejs-instruments
- Web Audio API：https://developer.mozilla.org/en-US/docs/Web/API/Web_Audio_API

