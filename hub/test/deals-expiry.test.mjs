// 截止日期写法单测：node --test hub/test/deals-expiry.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { extractExpiry } from "../../functions/api/deals.js";
const NOW = Date.parse("2026-12-27T12:00:00+08:00");
const bj = (ts) => ts && new Date(ts + 8 * 3600e3).toISOString().slice(0, 16);
test("截止日期各种原文明写写法", () => {
  for (const t of ["截止12月31日", "12月31日截止", "12月31日前领取", "活动12.27-12.31截止",
    "12月27日至12月31日", "有效期至2026-12-31", "12.31截止", "截至2026年12月31日"])
    assert.equal(bj(extractExpiry(t, NOW)), "2026-12-31T23:59", t);
  assert.equal(bj(extractExpiry("12月31日20:00截止", NOW)), "2026-12-31T20:00");
  assert.equal(bj(extractExpiry("今日截止", NOW)), "2026-12-27T23:59");
});
test("不推断：价格/月份范围/非法日期不认", () => {
  for (const t of ["花椒250g6.39元", "临期品27年2-3月到期", "2月30日截止", "限时优惠先到先得",
    "券后低至5.9元", "3.9-6.9元", "1.5-2.5米", "iOS 12.4前", "活动12.27-12.31", "至12.31",
    "截止时间待定，3.9-6.9元", "截止日期未公布 1.5-2.5米"])
    assert.equal(extractExpiry(t, NOW), null, t);
});

test("混合文案:价格区间不抢截止日期", () => {
  for (const t of ["3.9-6.9元 截止12月31日", "1.5-2.5米规格，12月31日截止", "3.9-6.9元，活动截止日12月31日"])
    assert.equal(bj(extractExpiry(t, NOW)), "2026-12-31T23:59", t);
  assert.equal(bj(extractExpiry("有效期12.27-12.31", NOW)), "2026-12-31T23:59");
});

test("版本号不误认+补充写法", () => {
  for (const s of ["版本12.4.1 截止12月31日", "客户端12.4.1 截止12月31日", "版本号12.4.1截止12月31日", "Android 12.4.1 截止12月31日",
    "截止日期:2026-12-31", "截止时间12月31日", "截止到12月31日"])
    assert.equal(bj(extractExpiry(s, NOW)), "2026-12-31T23:59", s);
  assert.equal(extractExpiry("v12.4.1截止", NOW), null);
});

test("关键词后无年份数字紧跟单位不认(价格/规格)", () => {
  for (const t of ["到期日:2.5折", "到期日2.5折", "到期日:3.9折", "到期日:5.9元",
    "到期日:1.5米", "有效期至5.9元", "截止:2.5折", "截止时间:2.5折"])
    assert.equal(extractExpiry(t, NOW), null, t);
  for (const t of ["到期日:12.31", "到期日:2026.12.31", "到期日:12月31日"])
    assert.equal(bj(extractExpiry(t, NOW)), "2026-12-31T23:59", t);
});
