// 新闻关键词过滤回归用例：直接抽取 market-scan.js 标记段的真实代码测试，不复制逻辑。
// 运行：node scripts/test-news-filter.mjs
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../functions/api/market-scan.js", import.meta.url), "utf8");
const block = src.split("// __NEWS_FILTER_START__")[1].split("// __NEWS_FILTER_END__")[0];
const { jin10Match, celebMatch } = new Function(block + "; return { jin10Match, celebMatch };")();

let fail = 0;
function check(name, got, want) {
  const ok = Boolean(got) === want;
  if (!ok) fail++;
  console.log((ok ? "PASS" : "FAIL") + " " + name + " => " + (got ? JSON.stringify(got) : "null"));
}

// 金十：不应触发（歧义词误命中）
check("加密三峡库区高速路网", jin10Match("重庆江龙高速建成通车 加密三峡库区高速路网。"), false);
check("加密巡查力度", jin10Match("某市加密巡查力度，筑牢防汛安全网"), false);
check("高速公路网加密布局", jin10Match("全省高速公路网加密布局，新增通车里程200公里"), false);
check("数据加密技术", jin10Match("数据加密技术标准正式发布，通信安全再升级"), false);
check("黄金ETF", jin10Match("黄金ETF规模创新高，避险资金涌入"), false);
check("科创50ETF净流入", jin10Match("科创50ETF单日净流入超百亿"), false);
check("银行间清算量", jin10Match("银行间市场清算量创新高"), false);
check("资金清算处置", jin10Match("违规资金清算处置工作稳步推进"), false);

// 金十：应触发
check("加密资产市场", jin10Match("加密资产市场总市值突破4万亿美元"), true);
check("加密货币监管", jin10Match("加密货币监管法案推进，交易所合规成本上升"), true);
check("加密行业", jin10Match("加密行业迎来合规框架，机构入场加速"), true);
check("加密资产高速增长不误剔", jin10Match("加密资产市场高速增长，交易量翻倍"), true);
check("加密ETF申请", jin10Match("多家机构提交加密ETF申请"), true);
check("比特币现货ETF", jin10Match("比特币现货ETF单日净流入5亿美元"), true);
check("合约清算", jin10Match("合约市场24小时清算金额超10亿美元，多头爆仓"), true);
check("永续清算无爆仓词", jin10Match("永续合约清算规模扩大，杠杆资金撤退"), true);
check("数字货币试点", jin10Match("数字货币试点扩围，新增多个城市"), true);
check("稳定币法案", jin10Match("稳定币法案通过参议院投票"), true);
check("美联储降息", jin10Match("美联储降息预期升温，美元指数走弱"), true);

// 名人：不应触发（子串/裸字误命中）
check("generate含rate", celebMatch("We will generate incredible results for America"), false);
check("method含eth", celebMatch("This method works together with the team"), false);
check("人民币裸币", celebMatch("人民币汇率保持基本稳定"), false);
check("加密路网", celebMatch("重庆加密三峡库区高速路网"), false);

// 名人：应触发
check("Bitcoin发言", celebMatch("Bitcoin is going to the moon"), true);
check("加密货币发言", celebMatch("加密货币是未来"), true);
check("tariff发言", celebMatch("New tariff on imports starts Monday"), true);

console.log(fail ? "\n" + fail + " 个用例失败" : "\n全部用例通过");
process.exit(fail ? 1 : 0);
