// ActNow · AI 协作办公室 · 可复用流程模板（前后端共用同一份定义）
// 前端只通过 GET /api/office/state 的 templates 摘要 + POST /api/office/action {action:'apply_template'} 读取/套用，
// 不在 office.js 里再写一份步骤文案；模板步骤以兼容 stepsTrack 的结构合并进项目主记录（不建第二事实源）。
import { fail, str } from './_office-lib.js';

export const TEMPLATE_MODES = ['append', 'replace_pending'];

// 每个步骤字段：id（工程内唯一短 id）/ title / instruction（具体动作）/ evidenceRequired / evidenceHint（交什么证据）
// / prep（需要准备）/ risks（易漏点）。额外字段会由 normalizeSteps 保留（仅当非空）。
const MEDIA_V1 = {
  id: 'media-v1',
  name: '自媒体内容生产 · P5',
  shortName: 'P5 自媒体',
  logName: '自媒体内容生产模板 P5',
  description: '自媒体内容生产 · P5（8 步）：选题与热点核实 → 素材与事实核对 → 脚本与分镜 → 配音与字幕 → 剪辑与包装 → 标题与封面定稿（含 $BTC 标签与免责声明检查）→ 发布与归档 → 24h/72h 数据复盘。可复用，不绑定任何具体项目样例。',
  steps: [
    {
      id: 'm1',
      title: '选题与热点核实',
      instruction: '写清热点来源、发生时间、为什么现在做（受众 / 平台 / 时效窗口），定下这条内容唯一的核心观点；在记录里写明目标平台与受众，并附 2 个可核查信源链接（官方公告 / 主流媒体 / 链上数据页）。',
      evidenceRequired: true,
      evidenceHint: '2 个可核查信源链接（http/https）+ 一句话说明热点发生时间与选题理由（可写在补充说明或链接文档里）',
      prep: '2–3 条热点线索；目标平台与受众；信源收藏（官方公告 / 主流媒体 / 数据页）',
      risks: '把旧闻当热点；信源不可核查或断章取义；忽略平台合规与素材版权',
    },
    {
      id: 'm2',
      title: '素材与事实核对',
      instruction: '列出核心事实、数据与截图链接；每个数字必须写成「数值 + UTC 时间 + 来源」；把事实与观点分开写，删掉无法核实的说法，不把二手转述当原始出处。',
      evidenceRequired: true,
      evidenceHint: '事实核对清单链接（每项含数值 + UTC 时间 + 来源）与关键截图链接',
      prep: '官方公告、行情或链上数据页、原始截图；所有时间统一记为 UTC',
      risks: '数据过期或口径不一致；把本地时间当成 UTC；把推测写成事实',
    },
    {
      id: 'm3',
      title: '脚本与分镜',
      instruction: '写正文结构（开头 3 秒钩子 → 3–5 个信息点 → 结尾引导），列出分镜 / 画面清单：每个镜头的画面、字幕要点、素材来源与时长，标出预计总时长。',
      evidenceRequired: true,
      evidenceHint: '脚本与分镜文档链接（含钩子、正文结构、分镜 / 画面清单与预计时长）',
      prep: '选题结论；2–3 条同题材参考（只借鉴结构）；分镜表模板',
      risks: '钩子与正文不符；分镜缺少素材来源；结尾没有明确引导',
    },
    {
      id: 'm4',
      title: '配音与字幕',
      instruction: '完成配音（真人或 AI 配音需注明音色与工具）与字幕稿；逐句校对数字、币种名、专有名词；记录成片时长，字幕与配音逐句对齐。',
      evidenceRequired: true,
      evidenceHint: '配音文件 / 音色说明、字幕稿链接与成片时长（秒）',
      prep: '定稿脚本；配音工具或真人录音；字幕工具',
      risks: '字幕错别字、数字或币种名读错；AI 配音未注明；时长超出平台限制',
    },
    {
      id: 'm5',
      title: '剪辑与包装',
      instruction: '完成剪辑与包装并导出成片（竖屏 9:16，建议 1080×1920；或按目标平台要求），制作封面，检查字幕、音量、转场与素材版权；保存成片文件 / 链接与工程文件位置。',
      evidenceRequired: true,
      evidenceHint: '成片链接 / 文件、封面截图与字幕检查结论（注明比例 9:16 或平台要求）',
      prep: '剪辑软件；封面模板；无版权素材或授权记录；导出设置',
      risks: '比例 / 分辨率不符；字幕遮挡关键信息；背景音乐或素材侵权',
    },
    {
      id: 'm6',
      title: '标题与封面定稿',
      instruction: '定稿标题与封面文案（不标题党、不做收益承诺）；检查币种标签与免责声明：如发布到币安广场必须带 $BTC 币种标签（并按内容补相关币种），不臆造不存在的交易对；确认免责声明完整。',
      evidenceRequired: true,
      evidenceHint: '定稿标题 + 封面文案截图 + 标签 / 免责声明检查清单（含是否带 $BTC 币种标签）',
      prep: '平台标题字数与标签规范；免责声明模板；封面定稿',
      risks: '标题党或收益承诺；漏带 $BTC 币种标签或臆造交易对；漏写免责声明',
    },
    {
      id: 'm7',
      title: '发布与归档',
      instruction: '按平台发布（或定时发布），记录发布链接、发布时间（带时区）、平台与所用账号；把成片、封面、脚本、字幕与素材归档到固定位置，并确认链接可公开访问。',
      evidenceRequired: true,
      evidenceHint: '发布后的公开链接 + 发布时间（含时区）/ 平台 / 所用账号记录',
      prep: '已登录的发布账号；发布时间表；归档目录 / 云盘',
      risks: '发错账号或草稿外泄；发布时间未记时区；链接不可公开访问导致无法核验',
    },
    {
      id: 'm8',
      title: '数据复盘',
      instruction: '记录发布后 24h / 72h 的播放量、互动（点赞 / 评论 / 转发 / 收藏）与涨粉数据（注明截图时间与来源后台）；写下一条内容要改的 1–3 件事并存进复盘记录。',
      evidenceRequired: true,
      evidenceHint: '24h 与 72h 创作者后台截图链接（播放 / 互动 / 涨粉）+ 下次改进清单',
      prep: '创作者后台权限；固定复盘表（24h / 72h 两列）',
      risks: '只看播放不看互动与涨粉；24h / 72h 口径不一致；复盘没有可执行改进',
    },
  ],
};

export const OFFICE_TEMPLATES = [MEDIA_V1];

export function getTemplate(templateId) {
  const id = str(templateId, 60);
  if (!id) return null;
  return OFFICE_TEMPLATES.find((t) => t.id === id) || null;
}

// 前端下拉 / 说明用的摘要（同一份定义生成，避免前后端两处写死）
export function templateSummaries() {
  return OFFICE_TEMPLATES.map((t) => ({
    id: t.id,
    name: t.name,
    shortName: t.shortName || t.name,
    description: t.description,
    stepCount: t.steps.length,
  }));
}

// 把模板步骤变成兼容 stepsTrack 的结构（status/assignee/证据字段与 normalizeSteps 一致）
export function buildTemplateSteps(tpl) {
  if (!tpl || typeof tpl !== 'object' || !Array.isArray(tpl.steps) || !tpl.steps.length) {
    fail(500, 'invalid_template', '流程模板定义不完整');
  }
  const seenIds = {};
  return tpl.steps.map((s, i) => {
    const id = str(s && s.id, 24);
    const title = str(s && s.title, 200);
    const instruction = str(s && s.instruction, 600) || title;
    if (!/^[a-z][a-z0-9]{0,23}$/.test(id)) fail(500, 'invalid_template', '模板步骤 id 不合法：' + id);
    if (seenIds[id]) fail(500, 'invalid_template', '模板步骤 id 重复：' + id);
    seenIds[id] = 1;
    if (!title) fail(500, 'invalid_template', '模板第 ' + (i + 1) + ' 步缺少标题');
    if (!instruction) fail(500, 'invalid_template', '模板步骤缺少动作说明：' + id);
    const evidenceHint = str(s.evidenceHint, 300);
    const prep = str(s.prep, 300);
    const risks = str(s.risks, 400);
    const out = {
      id, title, instruction,
      status: 'pending',
      evidenceRequired: s.evidenceRequired === true,
      evidenceUrl: '',
      evidenceNote: '',
      completedAt: null,
      verifiedBy: '',
      assignee: '',
      updatedAt: null,
    };
    if (evidenceHint) out.evidenceHint = evidenceHint;
    if (prep) out.prep = prep;
    if (risks) out.risks = risks;
    return out;
  });
}

// 幂等合并：已存在同 id 的步骤默认不覆盖（保护已完成/已有证据/进度日志）；缺失的按模板顺序追加。
// mode='replace_pending' 时，已存在且仍为 pending 且没有证据/完成时间的步骤只刷新模板字段（不重置 status）。
// 纯函数：只读 existing，不修改传入对象；返回新的 steps 数组与新增/跳过/刷新 id 列表。
export function mergeTemplateSteps(existingSteps, tpl, mode) {
  const m = mode || 'append';
  if (TEMPLATE_MODES.indexOf(m) < 0) fail(400, 'bad_mode', 'mode 只支持 append 或 replace_pending');
  const base = Array.isArray(existingSteps) ? existingSteps.map((s) => Object.assign({}, s)) : [];
  const templateSteps = buildTemplateSteps(tpl);
  const seen = {};
  base.forEach((s) => { if (s && s.id) seen[s.id] = s; });
  const addedIds = [];
  const skippedIds = [];
  const replacedIds = [];
  const steps = base.slice();
  for (const t of templateSteps) {
    const cur = seen[t.id];
    if (!cur) {
      steps.push(t);
      seen[t.id] = t;
      addedIds.push(t.id);
      continue;
    }
    const pristinePending = cur.status === 'pending' && !cur.evidenceUrl && !cur.completedAt && !cur.assignee;
    if (m === 'replace_pending' && pristinePending) {
      // 仅刷新模板文案字段；id / status / 证据字段保持原样
      cur.title = t.title;
      cur.instruction = t.instruction;
      cur.evidenceRequired = t.evidenceRequired;
      if (t.evidenceHint) cur.evidenceHint = t.evidenceHint; else delete cur.evidenceHint;
      if (t.prep) cur.prep = t.prep; else delete cur.prep;
      if (t.risks) cur.risks = t.risks; else delete cur.risks;
      replacedIds.push(t.id);
    } else {
      skippedIds.push(t.id);
    }
  }
  return { steps, addedIds, skippedIds, replacedIds, templateStepIds: templateSteps.map((s) => s.id) };
}
