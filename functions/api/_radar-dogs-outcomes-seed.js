// 旧 kvdb outcomes 一次性迁移种子（2026-12-28）：CF 出口打 kvdb.io 持续
// 429，Supabase 快照 mergePending 期间旧 9 条（PERC/USFF/INFI(推广)/
// HAVSTOP/RUSH/Chndrg/SOL/RUSHPAD/Hedwig，最后采样 2026-12-28T01:29:12Z）
// 无法经 kvdb 合并、账本只剩新触发。以下为 2026-12-28 从 kvdb
// radar-dogs-outcomes-v1 原样复制的真实记录（非编造），lib 仅在
// mergePending 时并入并随下次 sync 写回 Supabase；mergePending 清除后
// 不再应用（防过期记录复活）。kvdb 可达后仍走正常合并取更新采样。
// 迁移确认落库后可删本文件与 lib 内种子逻辑。
export const OUTCOMES_KVDB_SEED = {
 "solana:2egvfkeDNvEShcRkRCyWitcm7eR5pRxJaarHyyXRperc": {
  "key": "solana:2egvfkeDNvEShcRkRCyWitcm7eR5pRxJaarHyyXRperc",
  "chain": "solana",
  "address": "2egvfkeDNvEShcRkRCyWitcm7eR5pRxJaarHyyXRperc",
  "symbol": "PERC",
  "pairAddress": "53croVXNrGUCW9JpnMPHnrREHr5eCsduJShM7U7m7FZv",
  "grade": "B",
  "triggerPrice": 7.35e-05,
  "triggeredAt": 1798397723981,
  "lastPrice": 0.0001257,
  "lastSampledAt": 1798421352903,
  "samples": 37,
  "episode": 1,
  "horizons": {
   "h1": {
    "maxGainPct": 47.2108843537415,
    "maxDrawdownPct": 0,
    "lastPct": 26.816326530612255,
    "samples": 9,
    "complete": true,
    "hit20": true,
    "drawdown20": false
   },
   "h6": {
    "maxGainPct": 153.60544217687075,
    "maxDrawdownPct": -61.34693877551021,
    "lastPct": 147.48299319727894,
    "samples": 36,
    "complete": true,
    "hit20": true,
    "drawdown20": true
   },
   "h24": {
    "maxGainPct": 153.60544217687075,
    "maxDrawdownPct": -61.34693877551021,
    "lastPct": 71.02040816326529,
    "samples": 37,
    "complete": false,
    "hit20": true,
    "drawdown20": true
   }
  }
 },
 "solana:47MpD2CfEZEmJESzkrAmtGi74ieuWC96o1hRRbTDpump": {
  "key": "solana:47MpD2CfEZEmJESzkrAmtGi74ieuWC96o1hRRbTDpump",
  "chain": "solana",
  "address": "47MpD2CfEZEmJESzkrAmtGi74ieuWC96o1hRRbTDpump",
  "symbol": "USFF",
  "pairAddress": "5PmBVYvNWeLwChQDprwf3H3CtHQpT9bbjXcAVAemTToY",
  "grade": "A",
  "triggerPrice": 0.02509,
  "triggeredAt": 1798401920200,
  "lastPrice": 0.03127,
  "lastSampledAt": 1798421352903,
  "samples": 31,
  "episode": 1,
  "horizons": {
   "h1": {
    "maxGainPct": 3.905938620964511,
    "maxDrawdownPct": 0,
    "lastPct": 3.905938620964511,
    "samples": 3,
    "complete": true,
    "hit20": false,
    "drawdown20": false
   },
   "h6": {
    "maxGainPct": 24.631327222000788,
    "maxDrawdownPct": 0,
    "lastPct": 24.631327222000788,
    "samples": 31,
    "complete": false,
    "hit20": true,
    "drawdown20": false
   },
   "h24": {
    "maxGainPct": 24.631327222000788,
    "maxDrawdownPct": 0,
    "lastPct": 24.631327222000788,
    "samples": 31,
    "complete": false,
    "hit20": true,
    "drawdown20": false
   }
  }
 },
 "base:0x9f4c76f421f47b3c234f841f477897f1d895177d": {
  "key": "base:0x9f4c76f421f47b3c234f841f477897f1d895177d",
  "chain": "base",
  "address": "0x9f4c76F421f47b3C234f841F477897f1D895177D",
  "symbol": "INFI",
  "pairAddress": "0xeDb67E8E9F77b8e48A4Ff81b376699D5c8ba2C98",
  "grade": "B",
  "promoted": true,
  "triggerPrice": 0.01146,
  "triggeredAt": 1798407503399,
  "lastPrice": 0.01092,
  "lastSampledAt": 1798421352903,
  "samples": 24,
  "episode": 1,
  "horizons": {
   "h1": {
    "maxGainPct": 0,
    "maxDrawdownPct": -0.2617801047120505,
    "lastPct": -0.2617801047120505,
    "samples": 10,
    "complete": true,
    "hit20": false,
    "drawdown20": false
   },
   "h6": {
    "maxGainPct": 0,
    "maxDrawdownPct": -4.712041884816753,
    "lastPct": -4.712041884816753,
    "samples": 24,
    "complete": false,
    "hit20": false,
    "drawdown20": false
   },
   "h24": {
    "maxGainPct": 0,
    "maxDrawdownPct": -4.712041884816753,
    "lastPct": -4.712041884816753,
    "samples": 24,
    "complete": false,
    "hit20": false,
    "drawdown20": false
   }
  }
 },
 "solana:C4uoZs42kiEBN7PQNx4wpRrgfYtMXXw7MhKjQENAbonk": {
  "key": "solana:C4uoZs42kiEBN7PQNx4wpRrgfYtMXXw7MhKjQENAbonk",
  "chain": "solana",
  "address": "C4uoZs42kiEBN7PQNx4wpRrgfYtMXXw7MhKjQENAbonk",
  "symbol": "HAVSTOP",
  "pairAddress": "BauLTTYLCAwAgXvBSjpWpkuD56SWCz8K4DwRduHXL4nz",
  "grade": "B",
  "promoted": false,
  "triggerPrice": 0.02005,
  "triggeredAt": 1798409770626,
  "lastPrice": 0.03348,
  "lastSampledAt": 1798421352903,
  "samples": 18,
  "episode": 1,
  "horizons": {
   "h1": {
    "maxGainPct": 66.98254364089777,
    "maxDrawdownPct": 0,
    "lastPct": 66.98254364089777,
    "samples": 7,
    "complete": true,
    "hit20": true,
    "drawdown20": false
   },
   "h6": {
    "maxGainPct": 66.98254364089777,
    "maxDrawdownPct": 0,
    "lastPct": 66.98254364089777,
    "samples": 18,
    "complete": false,
    "hit20": true,
    "drawdown20": false
   },
   "h24": {
    "maxGainPct": 66.98254364089777,
    "maxDrawdownPct": 0,
    "lastPct": 66.98254364089777,
    "samples": 18,
    "complete": false,
    "hit20": true,
    "drawdown20": false
   }
  }
 },
 "solana:SATqS9DYpLQsM2z51P4QCoqJRHa5wboV4qjJerJRUSH": {
  "key": "solana:SATqS9DYpLQsM2z51P4QCoqJRHa5wboV4qjJerJRUSH",
  "chain": "solana",
  "address": "SATqS9DYpLQsM2z51P4QCoqJRHa5wboV4qjJerJRUSH",
  "symbol": "RUSH",
  "pairAddress": "AFdizLL2M716aPcV8gu4azEL3JxFpT7wWFgjVwNU3RNm",
  "grade": "A",
  "promoted": false,
  "triggerPrice": 88.97,
  "triggeredAt": 1798412228447,
  "lastPrice": 93.43,
  "lastSampledAt": 1798421352903,
  "samples": 13,
  "episode": 1,
  "horizons": {
   "h1": {
    "maxGainPct": 13.330336068337644,
    "maxDrawdownPct": 0,
    "lastPct": 13.330336068337644,
    "samples": 8,
    "complete": true,
    "hit20": false,
    "drawdown20": false
   },
   "h6": {
    "maxGainPct": 14.937619422277182,
    "maxDrawdownPct": 0,
    "lastPct": 5.012925705293925,
    "samples": 13,
    "complete": false,
    "hit20": false,
    "drawdown20": false
   },
   "h24": {
    "maxGainPct": 14.937619422277182,
    "maxDrawdownPct": 0,
    "lastPct": 5.012925705293925,
    "samples": 13,
    "complete": false,
    "hit20": false,
    "drawdown20": false
   }
  }
 },
 "solana:i62b6pVJeqMotVtQFrY4FpC3dbzJ6vQZiNoppiNbonk": {
  "key": "solana:i62b6pVJeqMotVtQFrY4FpC3dbzJ6vQZiNoppiNbonk",
  "chain": "solana",
  "address": "i62b6pVJeqMotVtQFrY4FpC3dbzJ6vQZiNoppiNbonk",
  "symbol": "Chndrg",
  "pairAddress": "Fvfz3UP4PJUzE1Vx6GJGiAUhNGQgH2YvHoNB2rpBrfjA",
  "grade": "B",
  "promoted": false,
  "triggerPrice": 0.04879,
  "triggeredAt": 1798413430164,
  "lastPrice": 0.08275,
  "lastSampledAt": 1798421352903,
  "samples": 11,
  "episode": 1,
  "horizons": {
   "h1": {
    "maxGainPct": 69.60442713670835,
    "maxDrawdownPct": 0,
    "lastPct": 69.60442713670835,
    "samples": 9,
    "complete": true,
    "hit20": true,
    "drawdown20": false
   },
   "h6": {
    "maxGainPct": 69.60442713670835,
    "maxDrawdownPct": 0,
    "lastPct": 69.60442713670835,
    "samples": 11,
    "complete": false,
    "hit20": true,
    "drawdown20": false
   },
   "h24": {
    "maxGainPct": 69.60442713670835,
    "maxDrawdownPct": 0,
    "lastPct": 69.60442713670835,
    "samples": 11,
    "complete": false,
    "hit20": true,
    "drawdown20": false
   }
  }
 },
 "solana:So11111111111111111111111111111111111111112": {
  "key": "solana:So11111111111111111111111111111111111111112",
  "chain": "solana",
  "address": "So11111111111111111111111111111111111111112",
  "symbol": "SOL",
  "pairAddress": "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE",
  "grade": "A",
  "promoted": false,
  "triggerPrice": 59.61,
  "triggeredAt": 1798413597596,
  "lastPrice": 59.52,
  "lastSampledAt": 1798421352903,
  "samples": 11,
  "episode": 1,
  "horizons": {
   "h1": {
    "maxGainPct": 0.3355141754739277,
    "maxDrawdownPct": -0.385841301794998,
    "lastPct": -0.2684113403791266,
    "samples": 9,
    "complete": true,
    "hit20": false,
    "drawdown20": false
   },
   "h6": {
    "maxGainPct": 0.3355141754739277,
    "maxDrawdownPct": -0.385841301794998,
    "lastPct": -0.15098137896325525,
    "samples": 11,
    "complete": false,
    "hit20": false,
    "drawdown20": false
   },
   "h24": {
    "maxGainPct": 0.3355141754739277,
    "maxDrawdownPct": -0.385841301794998,
    "lastPct": -0.15098137896325525,
    "samples": 11,
    "complete": false,
    "hit20": false,
    "drawdown20": false
   }
  }
 },
 "solana:ANDAZaNMuZvhzZHegLxxfRHyuvtmv3cyuo2MHVmMVyZ": {
  "key": "solana:ANDAZaNMuZvhzZHegLxxfRHyuvtmv3cyuo2MHVmMVyZ",
  "chain": "solana",
  "address": "ANDAZaNMuZvhzZHegLxxfRHyuvtmv3cyuo2MHVmMVyZ",
  "symbol": "RUSHPAD",
  "pairAddress": "GwHP43PfnaJaZ3wQftaASVC9PEvQrALT9La5QxGDG229",
  "grade": "B",
  "promoted": false,
  "triggerPrice": 3.992e-05,
  "triggeredAt": 1798415729913,
  "lastPrice": 1.548e-09,
  "lastSampledAt": 1798421352903,
  "samples": 6,
  "episode": 1,
  "horizons": {
   "h1": {
    "maxGainPct": 0,
    "maxDrawdownPct": -99.99612224448899,
    "lastPct": -99.99612224448899,
    "samples": 5,
    "complete": true,
    "hit20": false,
    "drawdown20": true
   },
   "h6": {
    "maxGainPct": 0,
    "maxDrawdownPct": -99.99612224448899,
    "lastPct": -99.99612224448899,
    "samples": 6,
    "complete": false,
    "hit20": false,
    "drawdown20": true
   },
   "h24": {
    "maxGainPct": 0,
    "maxDrawdownPct": -99.99612224448899,
    "lastPct": -99.99612224448899,
    "samples": 6,
    "complete": false,
    "hit20": false,
    "drawdown20": true
   }
  }
 },
 "solana:6uTQQfueodqZrf82yCcjkqfv8BUjY4afwLTT5Y8SgEuR": {
  "key": "solana:6uTQQfueodqZrf82yCcjkqfv8BUjY4afwLTT5Y8SgEuR",
  "chain": "solana",
  "address": "6uTQQfueodqZrf82yCcjkqfv8BUjY4afwLTT5Y8SgEuR",
  "symbol": "Hedwig",
  "pairAddress": "5fv8eRaBuZYqnoQJCuUqJvBcmR4X2tCLu4iLJrYiPKsu",
  "grade": "B",
  "promoted": false,
  "triggerPrice": 5.971e-07,
  "triggeredAt": 1798416887038,
  "lastPrice": 9.915e-07,
  "lastSampledAt": 1798421352903,
  "samples": 3,
  "episode": 1,
  "horizons": {
   "h1": {
    "maxGainPct": 4.555350862502094,
    "maxDrawdownPct": 0,
    "lastPct": 4.555350862502094,
    "samples": 2,
    "complete": true,
    "hit20": false,
    "drawdown20": false
   },
   "h6": {
    "maxGainPct": 66.05258750628036,
    "maxDrawdownPct": 0,
    "lastPct": 66.05258750628036,
    "samples": 3,
    "complete": false,
    "hit20": true,
    "drawdown20": false
   },
   "h24": {
    "maxGainPct": 66.05258750628036,
    "maxDrawdownPct": 0,
    "lastPct": 66.05258750628036,
    "samples": 3,
    "complete": false,
    "hit20": true,
    "drawdown20": false
   }
  }
 }
};
