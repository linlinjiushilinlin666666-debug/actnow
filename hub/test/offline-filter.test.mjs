import test from "node:test"; import assert from "node:assert/strict";
import { isOfflineOnlyItem } from "../../functions/api/deals.js";
test("offline only filtered, online kept", () => {
  assert.equal(isOfflineOnlyItem({title:"到店领取免费咖啡"}), true);
  assert.equal(isOfflineOnlyItem({title:"线下核销领券"}), true);
  assert.equal(isOfflineOnlyItem({title:"门店自提0元购"}), true);
  assert.equal(isOfflineOnlyItem({category:"到店任务",title:"霸王餐"}), true);
  assert.equal(isOfflineOnlyItem({title:"APP线上领取外卖红包 无需到店 线上核销"}), false);
  assert.equal(isOfflineOnlyItem({title:"网页任务领积分 可选自提"}), false);
  assert.equal(isOfflineOnlyItem({title:"远程兼职 线上交付"}), false);
});
