// 粘贴图片的落盘位置:<导图名>.assets/img-<yyyyMMdd-HHmmss>[-n].<ext>,路径相对 .wmind 所在目录

export function assetsDir(docStem: string): string {
  return `${docStem}.assets`;
}

function stamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/** 生成不重名的相对路径;exists 判断某个相对路径是否已被占用 */
export async function newImagePath(docStem: string, ext: string, exists: (rel: string) => boolean | Promise<boolean>, now = new Date()): Promise<string> {
  const base = `${assetsDir(docStem)}/img-${stamp(now)}`;
  let rel = `${base}.${ext}`;
  for (let n = 2; await exists(rel); n++) rel = `${base}-${n}.${ext}`;
  return rel;
}
