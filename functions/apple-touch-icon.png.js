// PWA 图标 apple-touch-icon.png：推送工具只支持 UTF-8 文本，PNG 以 base64 内嵌由 Pages Function 返回。
const B64 =
  "iVBORw0KGgoAAAANSUhEUgAAALQAAAC0CAYAAAA9zQYyAAAEgUlEQVR4nO3dS1ocNwCF0WqWEHbjbM0Zha2F3ThbsAcODuB+1EMq" +
  "SVfnLKCpD35d1M2Ay9KBr1++fW/9DBz38vp8af0MTR5AwHNoEfhpX1DEczsr7qpfRMRcUzPuKi8sZNaoEfZT6RcUM2vVaKXYCREy" +
  "R5Ra6yILLWaOKtXQoVMhZGo4sta7F1rM1HKkrV1Bi5na9ja2OWgxc5Y9rW0KWsycbWtzq4MWM61saW9V0GKmtbUNPgxazPRiTYvF" +
  "//QNLd0N2jrTm0dN3gxazPTqXpuuHES5GrR1pne3Gv0taDEzimutunIQ5UPQ1pnRfG7WQhNF0ET5FbTrBqN6366FJoqgifK0LK4b" +
  "jO+tYQtNFEETRdBEubg/k8RCE0XQRBE0UQRNFEETRdBEETRRBE0UQRNF0EQRNFEEfZK///mj9SNMQdBEEfQJ3tbZStcnaKIIurLP" +
  "q2yl6xI0UQRd0a01ttL1CJoogq7k0Qpb6ToETRRBV7B2fa10eYImiqAL27q6VrosQRNF0AVZ2/YE3QEHoRxBFyLKPgi6Ew5EGYIu" +
  "QIz9EHRHHIzjBH2QCPsi6M44IMcImiiCPqDWmlrp/QRNFEHvVHtFrfQ+giaKoHc4az2t9HaCJoqgN7KafRN05xygbQS9gbj6J+gB" +
  "OEjrCXolUY1B0INwoNYR9ApiGoegB+JgPSboB0Q0FkGf5K8//y3yOg7YfYK+QzzjEfQJ3tbZStcn6BtEMyZBV1ZqlVlH0Cdz7ahL" +
  "0FeIZVyCrujWGlvpegT9iUjGJuhKznoz6AB+JOh3zozDpx91CDqAlf6foP9TMoq162ulyxN0CCv9k6CXNutMHYJurOQBsNKCts5h" +
  "pg+6B1a6nKmDnv2Hn2jqoEty3ejDtEH3ts6uHWVMG3RJ1rkfUwbd64JZ6eOmDJpc0wVderl6vm7MuNLTBd27ng/ICAR9wAjxzbbS" +
  "UwU92w93RlMFXVLNdS792jMd5GmCnumHOrNpgh6Nld5niqBn+qhudlMEzTzigx55nV07tosPmrlEB52wSFZ6m+igS/NmsH+xQacv" +
  "0RHJ35vYoEtruc5+M6wXGXTyApWS+j2KDLq0Hhayh2cYQVzQqctTQ+L3Ki5o5hYVdI3F6elXfY1nSVvpqKAhJuj0dX5jpe+LCRqW" +
  "ZVkuX798+976IaAUC00UQRNF0EQRNFEETRRBE0XQRBE0UQRNFEETRdBEETRRBE0UQRNF0EQRNFGeXl6fL60fAkp4eX2+WGiiCJoo" +
  "gibK07L8vHu0fhA44q1hC00UQRPlV9CuHYzqfbsWmiiCJsqHoF07GM3nZi00UX4L2kozimutXl1oUdO7W426chDlZtBWml7da/Pu" +
  "Qoua3jxq0pWDKA+DttL0Yk2LqxZa1LS2tsHVVw5R08qW9jbdoUXN2bY2t/lNoag5y57Wdn3KIWpq29vY7o/tRE0tR9oqEqX/RksJ" +
  "JUayyB9WrDVHlWqoeIjWmi1Kj2HxP31ba9aq0UrV+Kw119QcvdPWVNxzO+s3d5Prgbjn0OL62cV9V+AZenj/9AMk+GgtxLLuRAAA" +
  "AABJRU5ErkJggg==";
export function onRequest() {
  const bin = atob(B64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Response(bytes, {
    headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=604800" },
  });
}
