# 身体追踪优化设计：MediaPipe Pose Landmarker（Full）

> 状态：已实现。在现有 Jelly Move 上替换找人的模型，保留治疗师采集、质心比对、离散触发和播放流程。运行时锁定 `@mediapipe/tasks-vision@0.10.35`，模型为 float16 `pose_landmarker_full.task`。距离下限 `DISTANCE_FLOOR` 为 0.6。

## 1. 结论

当前找人用的是 Teachable Machine 自带的 PoseNet（MobileNetV1，输入约 257 像素，通道倍率 0.75）。推理跑在摄像头画面的正中方块上。认动作则把 13 个关节点收成一个向量，和每个动作的平均姿势做最近质心比较。

这次只更换找人的模型，换成浏览器里的 **MediaPipe Pose Landmarker Full**（BlazePose GHUM，33 个点，带可见性和髋部原点的三维坐标）。采集、活动存储、触发状态机、声音和界面流程保持不变。

PoseNet 的 Neutral / RightArmUp / LeftArmUp 分类器现在没有参与认动作，替换后不再加载。

## 2. 保持不变

- 治疗师用日常语言命名动作，在 Camera 步骤采集，在 Sound 步骤配音符，在 Try 和 Play 里出声。
- 每个动作至少 8 帧样本。样本是关节点向量，不保存摄像头画面。
- 活动仍只存在这台浏览器的 `localStorage`。没有业务后端。
- Rest 不能改名、不能删除、不出声。会话从 Rest 开始。同一个动作按住不重复出声；换成另一个已教会的动作可以接着出声；跟丢或帧间隔过大后，仍要先回到 Rest。
- 触发时间保持现在的数值：动作稳住 150 ms，Rest 稳住 200 ms，冷却 300 ms，帧间隔上限 250 ms。
- 匹配松紧仍是 loose / normal / strict，对应分离度 0.2 / 0.35 / 0.55。Play 上不展示这项。
- 界面继续用英文，不出现模型地址、置信度数字或 PoseNet。

## 3. 为什么要换，以及换完仍要改的比对方式

Full 模型直接针对现在不准的几个原因：

| 现在的问题 | Full 模型提供的条件 |
| --- | --- |
| 手举出正中方块后，腕点消失 | 对整幅画面推理，不再先裁成正方形 |
| 关节点抖，尤其是腕和踝 | 33 点的全身模型，并带跨帧跟踪 |
| 看不见的点被记成肩膀中心，姿势突然变形 | 每个点有 `visibility`，比对时可以丢掉这个点 |
| 人靠近或侧身时，平面肩宽坐标整个人被放大 | `worldLandmarks` 以两髋中点为原点，并带深度 |

只换模型、仍把缺失点写成 `(0, 0, 0)`，手腕一丢还是会像“手收到胸口”。所以特征值和距离计算要一起改。旧样本和这个新向量不是同一种坐标，不能混用。

## 4. 运行时

使用 `@mediapipe/tasks-vision` 的 `PoseLandmarker`。版本在实现时锁定，不用 `latest`。

模型文件和 WASM 都放进仓库，页面从本机路径加载。第一次开摄像头不再去公网临时下载模型。

| 文件 | 位置 |
| --- | --- |
| `pose_landmarker_full.task`（float16） | `public/models/pose/pose_landmarker_full.task` |
| Tasks Vision 的 WASM | `public/vendor/mediapipe/wasm/` |

实现时从当时锁定的 npm 版本拷贝 WASM，从 MediaPipe 的 full float16 模型地址下载 `.task` 并提交进 `public/`。文档不绑定一个会过期的 “latest” URL。

创建参数：

| 参数 | 值 | 原因 |
| --- | --- | --- |
| `runningMode` | `VIDEO` | 网页端实时摄像头用 `detectForVideo`。Web 没有移动端那种 `LIVE_STREAM` |
| `numPoses` | `1` | 只认画面里的一个人 |
| `delegate` | 先 `GPU`，失败再 `CPU` | 笔记本上 Full 可以实时跑；没有 WebGL 时仍能打开 |
| `minPoseDetectionConfidence` | `0.5` | 官方默认值，第一版不调 |
| `minPosePresenceConfidence` | `0.5` | 同上 |
| `minTrackingConfidence` | `0.5` | 同上 |
| `outputSegmentationMasks` | `false` | 不需要人像遮罩，省掉这块开销 |

`detectForVideo(video, timestampMs)` 是同步调用。时间戳用 `performance.now()`，并且保证单调增加。循环里如果上一帧还没画完，就丢掉这一帧，避免推理堆叠。这和现在的 `busy` 标志是同一件事。

GPU 初始化或第一次推理失败时，销毁这个实例，用 `delegate: "CPU"` 再创建一次。两次都失败，Camera / Play 显示现在这类人话错误（身体追踪没有加载成功，请刷新），并释放摄像头。

## 5. 摄像头

去掉 `tmPose.Webcam`。改用页面上的 `<video>`，`getUserMedia` 打开前置或默认摄像头。

推理输入是这路原始视频的整幅画面，不再调用会把画面裁成正方形的 `cropTo()`。

Camera、Try、Play 三处预览都画这幅完整画面，镜像，等比缩放，不裁切。治疗师在方框里看到的范围，就是模型在看的范围。Play 现有的 16:9 全画面可以保持。Camera / Try 如果外框仍是方形，框内用上下或左右留边来容纳完整画面，而不是放大后切掉头顶和手。

骨架画在镜像后的画面上。MediaPipe 给出的是未镜像图像坐标，绘制前把归一化的 `x` 换成 `1 - x`。这样绿点和人在镜子里的位置重合。

离开 Camera、Try，或 Play 里 Stop，都停止视频轨道并关掉 landmarker 的当次使用。和现在一样，没有单独的关闭摄像头按钮。

`public/vendor/tf.min.js`、`teachablemachine-pose.min.js` 和 `public/models/mvp1/right-left/` 已退出运行路径并删除。`src/config.js` 使用本地的 `POSE_TASK_PATH` 与 `POSE_WASM_PATH`。

## 6. 点位和特征值

模型输出 33 个点。画面上的骨架可以画全身。写进活动里的向量只用现在已经在用的 13 个身体点，避免脸的转向主导“举手”和“休息”的距离。

| 现在的部位 | Full 模型序号 |
| --- | --- |
| nose | 0 |
| leftShoulder | 11 |
| rightShoulder | 12 |
| leftElbow | 13 |
| rightElbow | 14 |
| leftWrist | 15 |
| rightWrist | 16 |
| leftHip | 23 |
| rightHip | 24 |
| leftKnee | 25 |
| rightKnee | 26 |
| leftAnkle | 27 |
| rightAnkle | 28 |

手指（17–22）和脚（29–32）先只用于绘制，不进入向量。以后若某个动作专门区分“张手”或“抬脚尖”，再把对应点加进向量，并再次升级存储。

左右以治疗师在镜像预览里看到的一侧为准，和现在对着画面采集的习惯一致。特征在镜像之后计算：归一化坐标使用 `1 - x`，世界坐标使用 `-x`。Teach、Try、Play 用同一次镜像，避免采集的“左侧”和播放时的“左侧”相反。

一个人是否在画面里，只看两侧肩膀的 `visibility` 是否都 ≥ 0.5。不够就得到空向量，界面仍是 “Sit in the middle.” / “Both shoulders need to show.”

在人可见的前提下，每个部位写 4 个数：`x, y, z, present`。

- 坐标来自 `worldLandmarks`，原点在两髋中点。
- 再除以两侧肩膀在世界坐标里的距离，减轻模型“深度只是相对比例”带来的尺度差。肩距过小（人几乎没被看见）时，这一帧作废。
- `visibility` ≥ 0.5 时 `present = 1`，否则该点写成 `0, 0, 0, 0`，不再假装它在肩膀中心。

一条样本长度是 13 × 4 = 52。采集节奏不变：认到人之后大约每 200 ms 存一帧，存满目标帧数即停止。

两边都 `present = 1` 的部位比较坐标。一边看得见、另一边看不见时，这个部位计 1 的差距，不能直接跳过，否则“举左手”和“举右手”会只剩下相同的躯干。两边都看不见则不计入。重叠的有效部位少于 3 个时，这一帧视为没认出来。质心只保留至少一半样本都看见的部位。一个样本是否靠近自己的类别，也用这个距离。两类看起来太像的规则仍是：超过 20% 的样本找不到唯一的最近类别。

`maxDistance` 不能沿用现在的下限 0.45。那个数是旧的 39 维肩宽平面向量上的经验值。新向量先取 `max(训练中本类样本的最大距离 × 3, 新下限)`。新下限在一组重新采集的动作上测定后再写进 `buildModel`，第一版实现时用测试夹具定一个能分开“休息 / 单手举起”的数，并记在测试里。

`classifyPose` 的分离度算法不变：`(第二近距离 − 最近距离) / 第二近距离`。松紧门槛的三个数先不动。若换模型后正常幅度的动作经常达不到 0.35，再单独调门槛，不在这次把门槛和模型绑死。

## 7. 抖动

世界坐标在进入特征之前做一次轻量平滑，只在连续看见肩膀时累积。人一离开画面就清空平滑状态，避免把手放下之前的位置拖进下一次出现。

第一版用 One Euro 滤波器，位置和深度各走各的通道。起点可以是最小截止频率 1 Hz、速度系数 0.01、采样频率按实际帧间隔计算。平滑只为了让按住的姿势少跳，不能大到把一次明确的换动作拖过 150 ms 的触发窗口。试玩时如果举手明显变慢，就提高最小截止频率。

## 8. 已保存的活动

存储键从 `jelly-move.activities.v1` 升到 `jelly-move.activities.v2`。

读取旧键时保留活动名称、动作名称、音符和松紧。向量长度不是 52 的样本全部丢掉。这些活动回到 “Not taught yet”，需要在 Camera 里重新 Capture。不要用旧的 39 维向量去和新质心比较。

播放中的快照、暂停后续接、以及 “Back to list” 会保存，这些行为都不改。只是保存下去的样本变成新向量。

## 9. 代码落点

| 位置 | 改动 |
| --- | --- |
| `index.html` | 去掉 TensorFlow.js 和 Teachable Machine 的脚本。视频元素供推理和预览共用 |
| `src/pose.js` | `PoseSession` 改为创建 Pose Landmarker、打开 `video`、`detectForVideo`、输出统一的 `pose`。预览改为整幅画面镜像绘制，骨架不再调用 `tmPose.drawKeypoints` |
| `src/body-model.js` | 新的 52 维特征、带遮罩的距离、肩膀可见性门槛、重新测定的距离下限 |
| `src/config.js` | 模型改为本地 `.task` 路径。删除指向 mvp1 的 `MODEL_PATH` |
| `src/main.js` | 打开摄像头时加载本地 Full 模型，不再 `loadUrl` PoseNet。采集、Try、Play 仍调用 `inferBody` 和 `featuresFromPose` |
| `src/activity-store.js` | 存储键改为 v2，并迁移旧活动的名称和音符 |
| `src/trigger.js` | 不改状态机 |
| 测试 | 特征镜像、缺肩膀、缺手腕按“没看见”计差距而不是当成髋部原点、左右手对举能分开、旧向量被丢弃、触发测试保持通过 |

治疗师界面不新增模型选择，也不显示 Full、GPU、WASM 这些词。

## 10. 验收

在同一台已能打开摄像头的笔记本上，用重新采集的活动检查：

1. 手举到画面上缘或左右边缘时，腕点仍在骨架上，并且能触发这个动作。这是相对正中裁切的直接对比。
2. 按住同一个动作不出第二次声。换成另一个动作，不必先回 Rest 也能出声。跟丢后再出现，要先回 Rest。
3. 采集时身体稍近、稍远，只要动作形状相同，Try 仍能认出来。这个距离差应比现在的肩宽平面向量小。
4. 人侧过约 45 度，若采集时也包含这个朝向，播放时能认出来。完全侧对、一侧肩膀看不见时，应显示坐回中间，而不是误触发。
5. 旧的 v1 活动还在列表里，名称和音符还在，状态是尚未教会，打开后不会报错，也不会用旧样本出声。
6. 离开 Camera、Try，或 Stop，摄像头灯关闭。
7. 本地存储里仍然只有向量，没有图像。
8. Full 模型在这台机器上能跟上预览。若明显卡顿，再记一笔是否改用 Lite；Lite 不作为本设计的默认。

现有触发单元测试应原样通过。新增的特征测试不依赖摄像头。

## 11. 不做的事

- 不换最近质心以外的分类器，也不把 33 个点全部写进向量。
- 不改 Rest、连做动作、倒数 5 秒、播放卡片这些已经定下的交互。
- 不上多人识别、关节角度测量、临床记录或后端数据库。
- 不在界面里提供 PoseNet 和 MediaPipe 的切换开关。

## 12. 参考

- 当前实现：`src/pose.js` 的 `inferBody`，`src/body-model.js` 的 `featuresFromPose` 与 `buildModel`。
- 产品行为：`docs/Movement-to-Music-System-Design-v0.2.md` 的离散触发。那份文档第 2 节和第 4 节里的 Teachable Machine 描述以当时的 MVP 为准；实现本设计后，以本文的追踪路径为准。
- MediaPipe Pose Landmarker：https://developers.google.com/edge/mediapipe/solutions/vision/pose_landmarker
- 浏览器任务库：https://www.npmjs.com/package/@mediapipe/tasks-vision
