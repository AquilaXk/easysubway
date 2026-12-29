// 홈 MinIO 사설 릴레이 endpoint 허용 규칙.
// 공개 인터넷 HTTP·자격증명 포함 URL·경로 포함 URL은 거부하고, 루프백 19000 또는
// tailnet MagicDNS(*.ts.net)의 사설 relay 포트(1024-65535)만 허용한다.
export const HOME_MINIO_NAMESPACE = "home";
export const HOME_MINIO_BUCKET = "easysubway-datapacks";
export const HOME_MINIO_PUBLIC_BASE_URL = "https://datapack.aquilaxk.site";

const TAILNET_HOST = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.ts\.net$/u;

export function isAllowedHomeMinioEndpoint(value) {
  if (typeof value !== "string" || value.length === 0 || value.trim() !== value) return false;
  let url;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (value !== url.origin) return false;
  if (url.protocol !== "http:" || url.username || url.password) return false;
  if (url.hostname === "127.0.0.1" || url.hostname === "localhost") return url.port === "19000";
  if (!TAILNET_HOST.test(url.hostname)) return false;
  const port = Number(url.port);
  return Number.isInteger(port) && port >= 1024 && port <= 65535;
}
