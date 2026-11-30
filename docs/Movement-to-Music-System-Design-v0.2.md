# Movement-to-Music System — 系统设计文档

> 版本：v0.2 | 状态：MVP 设计草案 | 交互模式：Mode A — Discrete Trigger（离散动作触发）

## 1. 项目背景与目标

本项目源于 `Proposal.txt` 中的 AI-Assisted Movement-to-Music System 构想：使用摄像头识别上、下肢动作，将动作转换为实时音乐反馈，并让音乐治疗师通过现场吉他伴奏与 client 共同参与音乐活动。系统应根据个体舒适的活动范围调整，而不是要求统一的动作幅度。

潜在治疗活动目标包括增加肢体活动、关节活动范围、双侧协调、运动计划、注意力以及主动参与音乐创作。本系统提供交互工具，不自动判断临床疗效，也不替代治疗师的专业评估。

### 1.1 MVP 范围

- 使用单个摄像头识别单个参与者的预设姿势。
- 每次完成有效动作，播放一次对应音符或和弦；维持姿势不重复发声。
- 支持治疗师配置动作、音高、音量与识别参数，并为不同参与者选择或训练适合的模型。
- 支持现场吉他伴奏，音乐反馈尽可能及时，不依赖固定伴奏节拍。
- 在浏览器内运行推理及声音合成；原型不要求业务后端。

非 MVP 范围：连续动作控制音高、独立多肢体同时识别、自动生成完整歌曲、自动测量关节活动范围、临床疗效评估、多人识别及云端病历存储。

### 1.2 两类角色与交互流程

- **Music Therapist（音乐治疗师）— Design Mode**：设计、校准、试听、验证并保存 Movement-Music Mapping Profile。
- **Client（客户/参与者）— Play Mode**：使用治疗师已经准备好的 Profile，通过身体动作参与音乐活动，无须训练模型或设置音乐参数。
- 两个流程通过已验证并发布的 Mapping Profile 衔接；治疗师可在客户使用时现场伴奏、暂停或静音，并在退出活动后修改配置。
- MVP 使用同一网页的两个工作模式，不要求两个账户或两台设备；模式区分是交互约束，不是身份认证或安全权限隔离。

## 2. 关键技术决策

| 模块 | 技术 | 选择原因 |
| --- | --- | --- |
| 模型训练 | Google Teachable Machine（Pose Project） | 低代码采集样本、训练与导出姿势分类模型 |
| 实时识别 | TensorFlow.js + `@teachablemachine/pose` | 浏览器内加载模型并推理 |
| 应用逻辑 | JavaScript / TypeScript | 实现映射、状态机及配置管理 |
| 音频引擎 | Tone.js / Web Audio API | 支持实时单音、多音合成与音量控制 |
| 用户界面 | HTML/CSS/JavaScript | 降低原型开发复杂度 |
| 部署 | HTTPS 静态网页或 localhost | 满足浏览器摄像头安全上下文要求 |

Teachable Machine 的调用方式是加载导出的模型文件并在客户端推理，而非将摄像头数据发送至一个托管的 REST 推理 API。模型可使用发布 URL 或自行托管导出文件。依赖版本需在实施时锁定并完成兼容性测试。

## 3. 系统架构

```mermaid
flowchart TD
    A[Camera] --> B[Pose Recognition: tmPose / TensorFlow.js]
    M[Exported Model] --> B
    B --> C[Confidence Filter and Stabilization]
    C --> D[Discrete Trigger State Machine]
    D --> E[Movement-to-Music Mapping]
    E --> F[Tone.js Audio Engine]
    F --> G[Speaker / Headphones]
    T[Therapist Design Mode] --> V[Validate and Publish Mapping Profile]
    V --> P[Local Profile Store]
    P --> Q[Client Play Mode]
    Q --> H[Read-only Session Configuration]
    H --> C
    H --> D
    H --> E
    H --> F
    D --> I[Session Events and UI]
```

数据流：摄像头帧 → 姿势估计 → 类别与预测概率 → 稳定动作事件 → 音乐映射 → 单次发声 → 界面反馈。

| 模块 | 输入 | 输出 |
| --- | --- | --- |
| Camera | 摄像头权限、视频帧 | 当前图像 |
| Pose Recognition | 图像、模型 | 类别概率数组、可用姿势关键点 |
| Stabilizer | 预测结果、时间戳 | 稳定类别或未知状态 |
| Trigger State Machine | 稳定类别、会话状态 | 去重后的 movement event |
| Music Mapper | movement event、配置 | 音符数组、时值、力度 |
| Audio Engine | 音乐指令 | 音频及播放反馈 |

## 4. 动作识别设计

### 4.1 模型训练与导出

1. 在 Teachable Machine 创建 Pose Project。
2. 建立 `Neutral`、`RightArmUp`、`LeftArmUp` 等类别；根据参与者能力增加腿部及双手动作。
3. 在实际使用环境中采集多样化样本，覆盖舒适动作幅度、轻微角度变化、动作起止过程和可能的干扰姿势。类别数量保持精简；不要把不明确的过渡动作都标成有效动作，可增加 `Other` 类。
4. 训练后使用未参与训练的独立动作序列验证，关注误触发、漏触发及不同类别混淆。
5. 导出 TensorFlow.js 模型，保存模型版本及类别名称；可选择本地托管以避免公开上传个性化模型。

`Neutral` 表示参与者可以舒适返回的休息姿势，不一定是标准站姿。左右方向以参与者自身身体为准，预览镜像不应改变类别语义。

### 4.2 推理接口示例

```javascript
// 已加载兼容版本的 TensorFlow.js 和 tmPose。
const base = '/models/client-profile-v1/';
const model = await tmPose.load(
  base + 'model.json', base + 'metadata.json'
);
const webcam = new tmPose.Webcam(400, 400, true);
await webcam.setup();
await webcam.play();

async function inferFrame() {
  webcam.update();
  const { pose, posenetOutput } = await model.estimatePose(webcam.canvas);
  const predictions = await model.predict(posenetOutput);
  return { pose, predictions };
}
```

示例仅展示核心接口。实际应用应在 Start 按钮之后初始化，采用单个异步推理循环，避免多个推理任务堆积，并在 Stop 时取消循环、释放摄像头。需处理无人体、关键点可信度不足、低置信度和模型加载失败等情况。

### 4.3 稳定性参数（建议初值）

| 参数 | 初始值 | 用途 |
| --- | --- | --- |
| activationConfidence | 0.85 | 接受动作类别的最低预测概率 |
| neutralConfidence | 0.80 | 接受休息类别的最低预测概率 |
| activationHoldMs | 150 ms | 有效动作最短连续稳定时间 |
| neutralHoldMs | 200 ms | 重新武装前休息姿势稳定时间 |
| cooldownMs | 300 ms | 两次发声的最短间隔 |
| maxFrameGapMs | 250 ms | 超过此间隔则重新累计稳定时间 |

以上为工程试验参数，不是临床推荐值。分类概率不是动作完成度或真实识别准确率。降低概率阈值不能代替个性化动作范围校准。

## 5. Mode A：离散动作触发状态机

### 5.1 交互规则

参与者从稳定的休息姿势开始，完成一个有效动作即触发一次音乐事件。动作保持期间不重复播放。只有稳定返回 `Neutral`，并满足冷却时间后，才可触发下一次动作。未知、低置信度、人体丢失均不作为休息姿势，不得直接重新武装。

```mermaid
stateDiagram-v2
    [*] --> WAIT_NEUTRAL
    WAIT_NEUTRAL --> ARMED: Stable Neutral + cooldown satisfied
    ARMED --> LOCKED: Stable valid movement / emit once
    LOCKED --> ARMED: Stable Neutral + cooldown satisfied
    ARMED --> WAIT_NEUTRAL: Pose lost or session interrupted
    LOCKED --> WAIT_NEUTRAL: Pose lost or session interrupted
```

| 当前状态 | 条件 | 行为 |
| --- | --- | --- |
| WAIT_NEUTRAL | 稳定 Neutral 且冷却结束 | 进入 ARMED |
| ARMED | 有效动作持续达到阈值 | 发声一次，进入 LOCKED |
| LOCKED | 保持动作或直接切换另一动作 | 不发声 |
| LOCKED | 稳定 Neutral 且冷却结束 | 进入 ARMED |
| 任意状态 | 暂停、人体丢失或会话中断 | 清除稳定计时，等待重新确认 Neutral |

示例：`Neutral → RightArmUp → RightArmUp → Neutral → LeftArmUp`，仅播放 C4、E4 各一次。直接从右手举起切换到左手举起而没有返回 Neutral 不会播放第二个音，这是 MVP 有意采用的严格防重复策略。

### 5.2 核心算法（参考实现）

```javascript
const cfg = {
  activationConfidence: 0.85, neutralConfidence: 0.80,
  activationHoldMs: 150, neutralHoldMs: 200,
  cooldownMs: 300, maxFrameGapMs: 250
};
const mapping = {
  RightArmUp: ['C4'], LeftArmUp: ['E4'],
  RightLegLift: ['G4'], LeftLegLift: ['A4'],
  BothArmsUp: ['C4', 'E4', 'G4']
};
let state = 'WAIT_NEUTRAL';
let candidate = null, since = 0;
let lastFrame = -Infinity, lastTrigger = -Infinity;

function processFrame(predictions, trackingOk, now = performance.now()) {
  if (!trackingOk || now - lastFrame > cfg.maxFrameGapMs) {
    state = 'WAIT_NEUTRAL';
    candidate = null;
  }
  lastFrame = now;
  if (!trackingOk || !predictions.length) {
    candidate = null;
    return;
  }
  const best = predictions.reduce((a, b) =>
    a.probability >= b.probability ? a : b);
  const neutral = best.className === 'Neutral';
  const valid = Object.hasOwn(mapping, best.className);
  const threshold = neutral ? cfg.neutralConfidence : cfg.activationConfidence;
  if ((!neutral && !valid) || best.probability < threshold) {
    candidate = null;
    return;
  }
  if (candidate !== best.className) {
    candidate = best.className;
    since = now;
  }
  const stableMs = now - since;
  const cooled = now - lastTrigger >= cfg.cooldownMs;
  if (neutral && stableMs >= cfg.neutralHoldMs && cooled) {
    state = 'ARMED';
  } else if (valid && state === 'ARMED' && cooled &&
             stableMs >= cfg.activationHoldMs) {
    state = 'LOCKED';
    lastTrigger = now;
    playMovement(best.className, best.probability, now);
  }
}
```

`trackingOk` 由实际应用根据人体关键点置信度、视野及模型输出判断；以上算法不包含该检测模块。暂停、模型切换及会话重新开始时应重置状态机，并使用单调时钟计算持续时间。

## 6. 音乐映射与播放

### 6.1 默认映射

采用 C 大调五声音阶（C、D、E、G、A），以便与治疗师的简单调性伴奏配合。默认设置并不保证适合所有歌曲；治疗师应根据和声进行调整。

| Class name | Movement | Output |
| --- | --- | --- |
| Neutral | 休息姿势 | Silence（不触发新声音） |
| RightArmUp | 右手举起 | C4 |
| LeftArmUp | 左手举起 | E4 |
| RightLegLift | 右腿抬起 | G4 |
| LeftLegLift | 左腿抬起 | A4 |
| BothArmsUp | 双手举起 | C4 + E4 + G4（C major chord） |
| Other | 未定义姿势 | 不触发 |

### 6.2 音乐配置

- 默认音色：柔和合成器音色；后续可通过 Tone.Sampler 使用具备合法授权的钢琴采样。
- 默认时值：0.35 秒（固定时值，不强制与节拍对齐）。
- 默认力度：0.55（0–1）；主音量初值 −18 dB，可由治疗师调整。
- 支持调整调性（例如整体移调）、音域、单音/和弦和音量，便于配合现场吉他。
- MVP 每次只接受一个姿势类别；双手和弦来自独立的 `BothArmsUp` 类，不代表系统独立检测了两只手。

### 6.3 Tone.js 播放接口

```javascript
// 已加载兼容版本的 Tone.js；在用户点击 Start 时执行。
let synth;
async function initAudio() {
  await Tone.start();
  synth = new Tone.PolySynth(Tone.Synth).toDestination();
  synth.volume.value = -18;
}
function playMovement(className, confidence, timestamp) {
  if (!synth) return;
  const notes = mapping[className];
  if (!notes?.length) return;
  synth.triggerAttackRelease(notes, 0.35, Tone.now(), 0.55);
  // 将事件传给 UI 或本地会话统计模块。
}
```

Audio Engine 应在 AudioContext 解锁后才允许开启识别会话。Stop/Pause 时停止接受新事件、释放活动音符；结束会话时释放音频资源。音量应从较低设置开始，并提供立即静音功能。

## 7. 个性化校准（Calibration）

治疗师应与参与者共同选择舒适、可重复的动作，不要求达到统一高度或角度。Teachable Machine MVP 通过个性化样本训练实现适应，而不是直接设置关节角度。

| 步骤 | 操作 |
| --- | --- |
| 1. 选择活动 | 确定本次可安全执行的动作与舒适 Neutral |
| 2. 样本采集 | 记录舒适动作范围内的多种姿势，包含休息及过渡样本 |
| 3. 训练与选择模型 | 在 Teachable Machine 中训练并导出，应用选择对应模型 |
| 4. 调整参数 | 按误触发与漏触发情况调节置信度及稳定时间 |
| 5. 试奏 | 治疗师确认动作能可靠触发，并调整音符和音量 |

MVP 的校准工作流需要在 Teachable Machine 中完成模型训练，网页不内置训练功能。后续可考虑 MediaPipe Pose 等关键点方案，通过相对坐标、个性化角度阈值和迟滞规则实现更细粒度的范围校准及多肢体独立触发。

## 8. 双角色交互流程与界面设计

### 8.1 总体工作流

```mermaid
flowchart LR
    T[Music Therapist] --> D[Design Mode]
    D --> V[Calibrate and Test]
    V -->|Pass| P[Publish Mapping Profile]
    V -->|Revise| D
    P --> L[Local Profile Library]
    L --> S[Select Published Profile]
    C[Client] --> S
    S --> R[Play Mode]
    R --> E[Session Summary]
    E -->|Therapist review| D
```

首页提供 `Design Mapping` 和 `Play Music` 两个入口。客户可以在治疗师协助下选择已发布 Profile；不需要进入设计界面。若尚无已发布 Profile，提示治疗师先完成配置。

### 8.2 流程 A：音乐治疗师设计 Movement-Music Mapping

**目标：** 为具体客户或活动设计一套可执行、音乐上适合现场伴奏的动作与音乐映射。

**输入：** 客户舒适活动能力、活动目标、已导出的姿势模型、音乐偏好或伴奏调性。**输出：** 已验证的版本化 Mapping Profile。

| 步骤 | 治疗师操作 | 系统响应 |
| --- | --- | --- |
| A1 创建 | 新建或复制 Profile，填写活动名称 | 创建 Draft，不影响既有版本 |
| A2 定义动作 | 选择舒适 Neutral 和可执行动作，必要时在 Teachable Machine 采样、训练 | 导入模型 URL，读取类别并展示可用动作；不在应用内训练 |
| A3 建立映射 | 为每个选定动作设置单音或和弦、时值、力度 | 校验音符和类别，Neutral 与 Other 保持无声 |
| A4 设置音乐 | 调性、音色、主音量；点击各行试听 | 使用同一 Audio Engine 试听，不计入正式会话 |
| A5 校准 | 客户在治疗师协助下实际尝试动作，调整识别阈值及稳定时间 | 显示当前类别、置信度、状态和触发结果；实际试奏采用 Mode A |
| A6 验证 | 测试所有启用动作及 Neutral 返回、保持动作、防误触发 | 展示测试结果；模型、音频或映射无效时禁止发布 |
| A7 发布 | 确认试奏结果并保存 Profile | 生成不可变的已发布版本，供 Play Mode 选择 |

```mermaid
flowchart TD
    A[Create or duplicate draft] --> B[Select or import pose model]
    B --> C[Choose movements and Neutral]
    C --> D[Assign notes or chords]
    D --> E[Preview audio]
    E --> F[Calibrate and camera-test]
    F --> G{Validation passed and therapist confirmed?}
    G -->|No| C
    G -->|Yes| H[Publish version]
    H --> I[Open Play Mode or return to library]
```

设计页面布局：

```text
+------------------------------------------------------------------+
| Design Mapping | Profile name | Draft | [Save Draft] [Publish]   |
+---------------------------+--------------------------------------+
| Model URL / Load Model    | Movement     Notes       [Preview]   |
| Model classes             | RightArmUp   C4          [Play]      |
| Camera calibration        | LeftArmUp    E4          [Play]      |
| Pose / confidence / state | BothArmsUp   C4 E4 G4    [Play]      |
+---------------------------+--------------------------------------+
| Key / Timbre / Volume / Duration / Confidence / Hold / Cooldown  |
| [Start Test] [Stop Test] [Mute]  Validation results              |
+------------------------------------------------------------------+
```

发布条件：模型可加载；存在明确 Neutral 类别；至少一个启用动作；映射类别存在且唯一；音符、时值、音量及识别参数合法；音频已试听；治疗师确认选定动作和 Neutral 实测可用。结构校验由系统执行，动作适宜性及实测确认由治疗师负责。未发布草稿可以保存，但不能启动正式活动。编辑已发布 Profile 时创建新草稿，重新验证后发布新版本。

### 8.3 流程 B：客户使用 Movement-Music Mapping

**目标：** 在无需理解模型或音符配置的情况下，通过舒适的身体动作主动参与音乐活动。

**输入：** 已发布 Profile 的固定版本。**输出：** 实时音乐反馈和可选的会话摘要。

| 步骤 | 客户/治疗师操作 | 系统响应 |
| --- | --- | --- |
| B1 选择 | 客户在治疗师协助下选择活动 | 显示动作提示与活动名称，加载固定 Profile 版本 |
| B2 准备 | 点击 Start，授权摄像头并启用音频 | 检查模型、摄像头、音频和人体是否可用 |
| B3 就绪 | 返回舒适休息姿势 | 显示 Ready，状态机进入 ARMED |
| B4 动作 | 执行任意已配置动作 | 稳定识别后播放一次对应音符或和弦并显示视觉反馈 |
| B5 重复 | 返回休息姿势，再执行下一动作 | 重新武装；保持动作时不重复播放；治疗师可同步现场伴奏 |
| B6 暂停/恢复 | 客户或治疗师按 Pause/Resume | 暂停释放活动音符；恢复须重新确认 Neutral |
| B7 结束 | 按 Stop | 停止推理、释放摄像头及音频资源，展示会话摘要 |

```mermaid
flowchart TD
    A[Select published profile] --> B[Start and check camera/audio/model]
    B --> C{Ready?}
    C -->|No| D[Explain error and retry or exit]
    D --> B
    C -->|Yes| E[Wait for stable Neutral]
    E --> F[Ready for movement]
    F --> G[Recognize stable mapped movement]
    G --> H[Play once and show feedback]
    H --> I[Hold: no repeat]
    I --> E
    E --> J[Pause or Stop]
    F --> J
    I --> J
    J -->|Resume| E
    J -->|Stop| K[Release resources and show summary]
```

客户页面布局：

```text
+-------------------------------------------------------------+
| Play Music | Activity name                  [Mute] [Stop]   |
+----------------------------+--------------------------------+
| Camera preview (optional)  | Ready / Move / Rest            |
|                            | Large movement cue             |
|                            | Last sound: C4                 |
|                            | Visual musical feedback        |
+----------------------------+--------------------------------+
|                [Start / Pause / Resume]                    |
+-------------------------------------------------------------+
```

客户界面不展示模型 URL、阈值、复杂音乐参数或默认置信度数值。动作提示仅邀请参与，不强制按顺序完成；提供大按钮、文字与图形反馈，不只依赖颜色或声音。无人体、低置信度或遮挡时不发新声音，不要求客户增加动作幅度。治疗师可即时静音或停止；编辑配置必须退出正式会话并返回 Design Mode，重新发布后开启新会话。

### 8.4 两个流程的共享数据与生命周期

| 状态 | 可编辑 | 可正式使用 |
| --- | --- | --- |
| Draft | 是 | 否 |
| Published（版本化快照） | 否，须复制为新草稿 | 是 |
| Active session（固定版本） | 否 | 是，仅当前会话 |

应用本地保存多个 Profile，支持 JSON 导入/导出。导入后作为草稿重新验证；模型文件独立管理，JSON 本身不包含模型权重。MVP 建议 IndexedDB 或等效本地存储；不保证跨设备同步。会话开始时复制已发布配置，确保运行中修改草稿不影响声音输出。设计试听、校准试奏和正式活动分别管理事件，不混合计数；切换模式须停止上一模式的摄像头及音频资源。

## 9. 数据与隐私

建议使用本地 Profile 库保存配置，以浏览器内存管理会话；默认不存储原始摄像头图像、不上传视频、不保存可识别个人身份的信息。个性化模型、导出的日志及任何保留的数据仍可能涉及隐私，应由实际使用机构明确授权、保留和删除规则。外部 CDN 或模型托管仍可能产生网络请求，离线或高隐私部署宜自托管依赖和模型。

配置示例：

```json
{
  "profileId": "demo-01",
  "name": "Upper Limb Music Activity",
  "version": 1,
  "status": "published",
  "modelVersion": "v1",
  "neutralClass": "Neutral",
  "modelBaseUrl": "/models/demo-01/v1/",
  "activationConfidence": 0.85,
  "neutralConfidence": 0.8,
  "activationHoldMs": 150,
  "neutralHoldMs": 200,
  "cooldownMs": 300,
  "maxFrameGapMs": 250,
  "volumeDb": -18,
  "durationSeconds": 0.35,
  "velocity": 0.55,
  "mapping": {
    "RightArmUp": ["C4"],
    "LeftArmUp": ["E4"],
    "BothArmsUp": ["C4", "E4", "G4"]
  }
}
```

Profile 的 `mapping` 键即启用动作列表；未启用的模型类别不触发。发布版本应绑定稳定的模型文件版本；如果文件内容变化，须重新验证。正式会话只读取已发布配置，参考算法中的 `cfg` 与 `mapping` 应在会话初始化时从该快照注入，而非继续硬编码。MVP 的 `neutralClass` 固定为 `Neutral`，与参考算法一致。

可选事件记录：`profileId`、`profileVersion`、`sessionId`、相对会话时间 `elapsedMs`、`movement`、`confidence`、`notes`、`modelVersion`。动作计数仅代表系统触发次数，不等同于实际动作次数或临床测量结果。日志默认只在当前会话内存在，显式导出需获得适当授权。

## 10. 工程目录建议

```text
movement-to-music/
  index.html
  package.json
  public/models/             # 导出的模型及权重文件
  src/
    main.js                  # 应用生命周期
    pose.js                  # 摄像头与推理
    trigger.js               # 稳定过滤和状态机
    mapping.js               # 音乐映射与移调
    audio.js                 # 音频引擎
    config.js                # 个性化配置与验证
    profile-store.js         # 草稿、发布版本、本地存储
    design-ui.js             # 治疗师配置、试听与校准
    play-ui.js               # 客户活动界面
    ui.js                    # 模式路由与共享状态显示
    session.js               # 可选本地事件统计
  tests/
    trigger.test.js
    mapping.test.js
  README.md
```

## 11. 测试与验收

以下为拟定的工程验收标准，需在目标设备和参与者实际使用环境中验证，不是已实现或已测得的性能。

| 场景 | 预期结果 |
| --- | --- |
| 治疗师创建、保存并重新打开草稿 | 配置完整恢复；草稿不可正式使用 |
| 映射类别不存在或未配置 Neutral | 阻止发布并提示修正 |
| 试听与校准 | 正确发声，不计入正式活动 |
| 发布后客户选择 Profile | 正确加载固定模型与映射版本 |
| 编辑已发布 Profile | 新草稿不改变原版本及活动中的会话 |
| 从设计切换到客户模式 | 释放旧模式资源，客户无需配置模型 |
| 无已发布 Profile | 提示治疗师准备活动，不启动推理 |
| 开始时已举手 | 不发声，等待稳定 Neutral |
| Neutral → 有效动作 | 恰好一次正确的音符/和弦 |
| 保持有效动作 5 秒 | 不重复发声 |
| 返回 Neutral 后重复相同动作 | 再播放一次 |
| 未回 Neutral 直接切换动作 | 不产生第二次发声 |
| 低置信度、短暂抖动、Other | 无新声音 |
| 人体丢失后重新进入画面 | 先确认 Neutral，防止意外触发 |
| 双手举起 | 同时播放配置中的三个音 |
| 暂停、静音或停止 | 不产生可听的新声音；停止后释放摄像头 |
| 摄像头权限拒绝或模型加载失败 | 可理解的错误提示，不启动会话 |
| 个性化小幅动作 | 用适配模型验证可重复触发，无须强制标准动作幅度 |

建议性能目标：在指定设备上以至少 20 次独立动作试验评估，正确触发率初步目标 ≥ 90%，保持动作时重复触发次数为 0；稳定动作确认后至音频开始的延迟中位数目标 ≤ 100 ms，包含 150 ms 稳定窗口的端到端延迟另行测量（初步中位数目标 ≤ 350 ms）。同时记录误触发、漏触发及 P95 延迟。真实声学延迟需通过外部录音或等效测量验证，不能只用 JavaScript 调度时间替代。样本数量与目标均可在可行性测试后调整。

## 12. 开发路线

| 阶段 | 交付物 | 验收重点 |
| --- | --- | --- |
| MVP 1 | Neutral、左右手三个类别的训练模型和摄像头预览 | 独立样本可区分类别 |
| MVP 2 | 音乐映射、Tone.js 播放和离散触发状态机 | 正确播放且无连续重复音 |
| MVP 3 | Design Mode、映射编辑、试听、本地草稿及发布 | 治疗师可独立设计并发布 Profile |
| MVP 4 | Play Mode、Profile 选择、个性化校准、隐私与会话控制 | 客户可使用已发布版本完成活动；两个流程贯通 |
| MVP 5 | 本地会话摘要、设备兼容性及实际使用测试 | 验收指标、可用性、问题记录 |

## 13. 风险与待确认事项

- Teachable Machine 为姿势分类工具，无法天然区分同时发生的多个独立动作；组合姿势需要独立类别。
- 摄像头视角、遮挡、坐姿、辅助器具及光照可能导致误识别，尤其是下肢不在视野内时。
- 快速动作可能短于稳定窗口；严格 Neutral 重新武装会限制快速交替及无法返回休息姿势的参与者。
- 音乐映射、C 大调、时值、置信度、延迟指标和严格重新武装策略均为本设计建议，尚未由治疗师或参与者确认。
- 目标浏览器、设备、音色、个性化模型管理方式、是否需要保存日志及现场伴奏的调性仍待确定。
- 双模式同设备、本地版本化 Profile、人工确认发布、正式会话配置冻结均为新增工程设计建议；是否需要独立治疗师账户、跨设备分发或机构级权限管理尚待确认。
- 本文代码为参考实现，尚未连接真实训练模型、未运行端到端测试，不能作为临床验证结果。

## 14. 参考资料

- 项目原始构想：`Proposal.txt`（AI-Assisted Movement-to-Music System）。
- Google Teachable Machine: https://teachablemachine.withgoogle.com/
- Teachable Machine Pose Library: https://github.com/googlecreativelab/teachablemachine-community/tree/master/libraries/pose
- TensorFlow.js: https://www.tensorflow.org/js
- Tone.js: https://tonejs.github.io/
- Web Audio API: https://developer.mozilla.org/en-US/docs/Web/API/Web_Audio_API

本设计以原始 proposal 与此前讨论的 Mode A 为基础；架构、具体参数、代码和验收标准是新增的工程设计建议，并非原 proposal 已确定的要求。
