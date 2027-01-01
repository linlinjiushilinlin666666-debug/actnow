// ActNow · AI 协作办公室 3D 场景数据（只放真实在册 Agent；未指派工位不放假员工）
// 工位：0 豆包 / 1 WorkBuddy / 2 Muse-1 / 3 Muse-2 / 4、5 未分派
export const AGENTS = [
  { id: 'doubao', name: '豆包', role: '总控 / 任务教练', color: '#ff9a62', hex: 0xff9a62, desk: 0, accessory: 'headset', screen: 'coach' },
  { id: 'workbuddy', name: 'WorkBuddy', role: '系统与数据 / 收益测算', color: '#5aa7ff', hex: 0x5aa7ff, desk: 1, accessory: 'glasses', screen: 'data' },
  { id: 'muse-1', name: 'Muse-1', role: '执行员 / 取证', color: '#a78bfa', hex: 0xa78bfa, desk: 2, accessory: 'beret', screen: 'exec' },
  { id: 'muse-2', name: 'Muse-2', role: '监控 / 质检 / 播报', color: '#3ee08f', hex: 0x3ee08f, desk: 3, accessory: 'cap', screen: 'qa' },
  { id: 'empty-1', name: '未分派', role: '未分派工位', color: '#5b6684', hex: 0x5b6684, desk: 4, accessory: 'none', screen: 'empty', unassigned: true },
  { id: 'empty-2', name: '未分派', role: '未分派工位', color: '#5b6684', hex: 0x5b6684, desk: 5, accessory: 'none', screen: 'empty', unassigned: true },
];

export const BOSS = {
  id: 'boss', name: '你', role: '审核官', color: '#ffc857', hex: 0xffc857, accessory: 'crown',
  x: 8.3, z: 0.72,
};

export const DESK_SLOTS = [
  { x: -9.6, z: -4.4 },
  { x: -6.0, z: -4.4 },
  { x: -2.4, z: -4.4 },
  { x: -9.6, z: 0.9 },
  { x: -6.0, z: 0.9 },
  { x: -2.4, z: 0.9 },
];

export function seatOf(deskIdx) {
  const d = DESK_SLOTS[deskIdx % DESK_SLOTS.length];
  return { x: d.x, z: d.z - 1.06, deskZ: d.z, deskX: d.x };
}

// 审核台前的四个等候位：真实「待你确认的问题 / 待审核反馈」包裹停在这里
export const SPOTS = [
  { x: 5.62, z: 3.44 },
  { x: 7.02, z: 3.68 },
  { x: 8.42, z: 3.74 },
  { x: 9.82, z: 3.62 },
];

export const LOUNGE_SPOT = { x: 1.3, z: 7.25 };
export const VISITOR_SLOTS = [
  { x: -0.15, z: 7.05, yaw: 0.9 },
  { x: 2.55, z: 7.15, yaw: -0.7 },
];
export const AISLE_X = 0.9;
export const LANE_Z = 4.82;
