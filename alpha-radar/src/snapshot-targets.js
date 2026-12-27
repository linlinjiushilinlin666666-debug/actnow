// T30 fixed snapshot target list. ONLY supervisor-signed targets
// (2026-12-27T13:20Z, two consecutive fetches with identical hash).
// Never add unverified URLs here; new targets need sign-off + noise test.
// docs.pancakeswap.finance measured 503 on 2026-12-27, NOT included.
export const SNAPSHOT_TARGETS = [
  { id: "bnb-chain-blog", name: "BNB Chain Blog",
    url: "https://www.bnbchain.org/en/blog", kind: "html",
    interval_sec: 3600, min_change_chars: 20, max_changes: 50,
    enabled: true, signed_at: "2026-12-27",
    // measured: hash=189b29f7b8236546ae6f70df3eaca719e75a3b1a3413ef0594dc766380b78c0b paragraphs=168
    measured_hash: "189b29f7b8236546ae6f70df3eaca719e75a3b1a3413ef0594dc766380b78c0b",
    measured_paragraphs: 168 },
  { id: "venus-docs-v4", name: "Venus Docs V4",
    url: "https://docs-v4.venus.io/", kind: "html",
    interval_sec: 3600, min_change_chars: 20, max_changes: 50,
    enabled: true, signed_at: "2026-12-27",
    // measured: hash=ee1859df365ae37d27afa380fc01c3801ab8171b9165fb7e8d4ba7e2e618d23b paragraphs=8
    measured_hash: "ee1859df365ae37d27afa380fc01c3801ab8171b9165fb7e8d4ba7e2e618d23b",
    measured_paragraphs: 8 },
  { id: "fourmeme-docs", name: "Four.meme Docs",
    url: "https://four-meme.gitbook.io/four.meme/", kind: "html",
    interval_sec: 3600, min_change_chars: 20, max_changes: 50,
    enabled: true, signed_at: "2026-12-27",
    // measured: hash=5a0d064cbe99725a67a36098f06dec0af0d20116fef55c7b57c34e2a9d60a788 paragraphs=48
    measured_hash: "5a0d064cbe99725a67a36098f06dec0af0d20116fef55c7b57c34e2a9d60a788",
    measured_paragraphs: 48 },
];
