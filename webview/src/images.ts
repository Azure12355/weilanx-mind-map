// 图片路径解析与原始尺寸缓存。.wmind 里只存相对路径,显示时由宿主给的 baseUri 拼成可访问的地址
import { IMAGE_MAX_WIDTH, type TopicImage } from "../../src/core/types";

let baseUri = "";
/** 预览模式下粘贴的图片只存在内存里:相对路径 → blob URL */
const blobs = new Map<string, string>();

export function setBaseUri(uri: string | undefined): void {
  baseUri = uri ? (uri.endsWith("/") ? uri : uri + "/") : "";
}

export function registerBlob(src: string, url: string): void {
  blobs.set(src, url);
}

/** 相对路径 → 可以放进 <img src> / <image href> 的地址 */
export function resolveSrc(src: string): string {
  if (!src) return src;
  if (/^(https?:|data:|blob:|vscode-|app:|file:)/i.test(src)) return src;
  // Markdown 里的路径可能已经转义过(空格写成 %20),先还原
  let rel = src.replace(/^\.\//, "");
  try {
    rel = decodeURI(rel);
  } catch {
    // 不是合法的转义序列,保留原样
  }
  const blob = blobs.get(rel);
  if (blob) return blob;
  return baseUri + rel.split("/").map(encodeURIComponent).join("/");
}

// ---------- 原始尺寸 ----------

const natural = new Map<string, { w: number; h: number } | "loading" | "error">();
const listeners = new Set<() => void>();

/** 有图片加载完成(尺寸可知或加载失败)时通知,用于重新排版 */
export function onImageSize(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function load(src: string): void {
  natural.set(src, "loading");
  const img = new Image();
  img.onload = () => {
    natural.set(src, { w: img.naturalWidth || 1, h: img.naturalHeight || 1 });
    listeners.forEach((f) => f());
  };
  img.onerror = () => {
    natural.set(src, "error");
    listeners.forEach((f) => f());
  };
  img.src = resolveSrc(src);
}

export function naturalSize(src: string): { w: number; h: number } | null {
  const n = natural.get(src);
  if (n === undefined) load(src);
  return n && typeof n === "object" ? n : null;
}

export function imageBroken(src: string): boolean {
  return natural.get(src) === "error";
}

/** 先登记已知的原始尺寸(刚粘贴的图片),免得再加载一遍 */
export function primeSize(src: string, w: number, h: number): void {
  natural.set(src, { w, h });
}

/** 按最大宽度等比缩放 */
export function fitSize(w: number, h: number, max = IMAGE_MAX_WIDTH): { w: number; h: number } {
  if (w <= max) return { w: Math.round(w), h: Math.round(h) };
  return { w: max, h: Math.round((h * max) / w) };
}

/** 节点上图片的显示尺寸。原始尺寸未知时先给一个占位尺寸,加载完再重排 */
export function displaySize(img: TopicImage): { w: number; h: number } {
  // 宽高都写了也要探测一次,才能发现图片丢失
  const n = naturalSize(img.src);
  if (img.width && img.height) return { w: img.width, h: img.height };
  if (!n) return { w: img.width ?? 160, h: img.height ?? 100 };
  if (img.width) return { w: img.width, h: Math.round((img.width * n.h) / n.w) };
  if (img.height) return { w: Math.round((img.height * n.w) / n.h), h: img.height };
  return fitSize(n.w, n.h);
}
