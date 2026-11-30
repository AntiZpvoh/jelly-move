export const CLASS_ORDER = [
  'Neutral',
  'RightArmUp',
  'LeftArmUp',
  'RightLegLift',
  'LeftLegLift',
  'BothArmsUp',
  'Other',
];

const CLASS_TITLES = {
  Neutral: '休息',
  RightArmUp: '右手举起',
  LeftArmUp: '左手举起',
  RightLegLift: '右腿抬起',
  LeftLegLift: '左腿抬起',
  BothArmsUp: '双手举起',
  Other: '其他',
};

export const TRIGGER_TEXT = {
  IDLE: '尚未开始',
  WAIT_NEUTRAL: '等待休息',
  ARMED: '可以动作',
  LOCKED: '已触发',
  PAUSED: '已暂停',
};

export const STATUS_TEXT = {
  'no-person': '未检测到人体',
  'low-keypoints': '关键点可信度不足',
  'low-confidence': '置信度不足',
  'no-prediction': '没有分类结果',
  waiting: '等待画面',
  idle: '尚未开始',
};

export function classTitle(name) {
  return CLASS_TITLES[name] ?? name;
}
