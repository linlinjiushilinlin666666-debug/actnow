// PWA 图标 icon-192.png：推送工具只支持 UTF-8 文本，PNG 以 base64 内嵌由 Pages Function 返回。
const B64 =
  "iVBORw0KGgoAAAANSUhEUgAAAMAAAADACAYAAABS3GwHAAAFHUlEQVR4nO3aS1IjRxSGUYklmN3greGR2ZrZDd4CPbDpUNN61COf" +
  "9Z8z7kAl4n43U6LPp8G8vnx89n4G6nl7fz73foZLXR/GsHM69Y2i+Qsbeu5pHUOzFzP4rNEqhOovYvDZo3YI1X64waekWiEU/6EG" +
  "n5pKh/BU8ocZfmorPWNFajL49FDiNNh9Ahh+eikxe7sCMPz0tncGNwdg+BnFnlncFIDhZzRbZ3J1AIafUW2ZzVUBGH5Gt3ZGFwdg" +
  "+JnFmlldFIDhZzZLZ/ZhAIafWS2Z3aL/FQJmczcA25/ZPZrhmwEYfo7i3iy7AhHtagC2P0dza6adAET7LQDbn6O6NttOAKL9EoDt" +
  "z9F9n3EnANF+BmD7k+Jy1p0ARBMA0Z5OJ9cf8nzNvBOAaAIgmgCIJgCinX0AJpkTgGgCIJoAiCYAogmAaAIgmgCIJgCiCYBoAiCa" +
  "AIgmgM7+/ueP3o8QTQBEE0BHX9vfKdCPAIgmgE6+b32nQB8CIJoAOri17Z0C7QmAaAJo7NGWdwq0JQCiCaChpdvdKdCOAIgmgEbW" +
  "bnWnQBsCIJoAGti6zZ0C9QmAaAIgmgAq23uNcQ2qSwBEE0BFpba3U6AeARBNAJWU3tpOgToEQDQBVFBrWzsFyhMA0QRQWO0t7RQo" +
  "SwBEE0BBrbazU6AcARBNAIW03spOgTIEQDQBEE0ABfS6jrgG7ScAoglgp95buPfrz04ARBPADqNs31GeY0YCIJoANhpt6472PLMQ" +
  "ANEEsMGo23bU5xqZADr7689/ez9CNAGsNPqWHf35RiOAjr62v1OgHwGsMMt2neU5RyAAogmgk+/XHtegPgSw0GzXitmetxcBdHBr" +
  "2zsF2hPAArNu01mfuyUBNPZoyzsF2hLAA7Nv0dmfvzYBEE0Ad5TenkuvN6WvQU6B2wRANAHc0Gv7b/33jzgFrhMA0QRwxVG35VHf" +
  "1x4CaGDrdcbfBOoTwDdH35JHf39rCaCyvVvcKVCXAIgmgAsp14OU97mEACoqdX1xDapHAP9L24pp7/cWAVRSems7BeoQwCl3G6a+" +
  "70sCqKDWtnYKlBcfQPoWTH//8QGQLTqAGtuv9jWlxs9PPgWiA4DYAGbc/jVfJ/UUiA0ATqfQAFK33SOJv5fIAGpo/R29vwmUIQCi" +
  "xQUw84ffFq+bdg2KCwAuRQWQtt22Svo9RQVQQ+8Po71ff3YxASRttRJSfl8xAdQwyvYd5TlmFBFAyjYrLeH3FhFADaNt3dGeZxaH" +
  "DyBhi9V09N/f4QOAew4dQK3tNep1o9ZzHfkUOHQA8MhhA0jb/l+cAuscNgBY4vz68vHZ+yGgFycA0QRANAEQTQBEEwDRBEA0ARBN" +
  "AEQTANEEQDQBEE0ARBMA0QRANAEQTQBEe3p7fz73fgjo4e39+ewEIJoAiCYAogmAaE+n038fBno/CLT0NfNOAKIJgGg/A3ANIsXl" +
  "rDsBiPZLAE4Bju77jDsBiPZbAE4BjurabDsBiHY1AKcAR3Nrpp0ARLsZgFOAo7g3y3dPABEwu0cz7ApEtIcBOAWY1ZLZXXQCiIDZ" +
  "LJ3ZxVcgETCLNbO66jOACBjd2hld/SFYBIxqy2xu+hZIBIxm60xu/hpUBIxizyzu+juACOht7wzu/kOYCOilxOwVHd7Xl4/Pkj8P" +
  "rim5dIv+VwinAbWVnrFqA+s0oKRay7X6xhYCe9S+VTS7sgiBNVpdp5vf2YXAPa0/R3b90CoGTqe+X54M962NKI5ttG8KfwCui4P3" +
  "rE2ieQAAAABJRU5ErkJggg==";
export function onRequest() {
  const bin = atob(B64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Response(bytes, {
    headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=604800" },
  });
}
