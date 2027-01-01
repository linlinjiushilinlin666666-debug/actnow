// AI 协作办公室 · 测试种子数据（黑马骑士样例，按任务书「黑马项目的验收样例」口径）
function pad2(n) { return (n < 10 ? '0' : '') + n; }
export function dateStrPlus(days) {
  const d = new Date(Date.now() + 8 * 3600 * 1000 + days * 86400000);
  return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
}

export const DARKHORSE = {
  id: 'p-darkhorse',
  name: 'DarkHorse Genesis（黑马骑士）',
  platform: 'DarkHorse',
  chain: 'DarkHorse Chain',
  sector: '空投任务',
  status: 'claimed',
  completed: true,
  priority: 'A',
  cost: 0,
  wear: null,
  gain: null,
  rewardUsd: null,
  rewardText: '黑马骑士身份（UDA 待平台发放）；1,000 马蹄铁（已领取）；算力 110（身份保底 100）；挖矿每日约 25 马蹄铁（需定期领取，未领取部分每轮销毁）；邀请奖励直推 +200、二级 +50',
  nextDate: '',
  event: '',
  url: 'https://example.com/darkhorse',
  tags: ['羊毛', '空投'],
  note: '马蹄铁仅为未来代币积分凭证，未发币无价格；每日产出记得领取。',
  steps: [
    '打开官网，连接钱包并签名登录',
    '绑定 X 账号并完成关注验证',
    '加入 Discord 并完成身份组验证',
    '领取「黑马骑士」身份（UDA，待平台发放）',
    '领取 1,000 马蹄铁与算力 110',
    '开启每日挖矿（约 25 马蹄铁/日）',
    '设置每日领取提醒，避免未领取部分被销毁',
  ].map((t, i) => (i + 1) + '. ' + t).join('\n'),
  missingSteps: '准备一个常用邮箱\n准备好接收验证码的手机\n钱包留少量 Gas',
  caution: '同一邮箱/钱包只能参与一次\n不要用临时邮箱，容易收不到验证码\n马蹄铁未发币、无公开价格，不要按想象价格算收益\n每日产出必须当天领取，未领取部分每轮销毁',
  logs: [],
  createdAt: Date.now() - 5 * 86400000,
  updatedAt: Date.now() - 3600000,
};

export const ACTIVE_PROJECT = {
  id: 'p-active-farm',
  name: '测试网交互 · 每日任务',
  platform: 'TestnetX',
  chain: 'TestnetX',
  sector: '测试网',
  status: 'farm',
  completed: false,
  priority: 'B',
  cost: 12,
  wear: null,
  gain: 0,
  rewardUsd: null,
  rewardText: '测试网积分（待 TGE，未发币无价格）',
  nextDate: dateStrPlus(1),
  event: '快照',
  url: 'https://example.com/testnet',
  tags: ['测试网'],
  note: '每天 10 分钟，连续 14 天。',
  steps: '1. 领取测试币\n2. 完成一次跨链\n3. 提交反馈表单',
  missingSteps: '准备一个独立钱包',
  caution: '不要用主钱包',
  logs: [],
  createdAt: Date.now() - 2 * 86400000,
  updatedAt: Date.now() - 600000,
};
