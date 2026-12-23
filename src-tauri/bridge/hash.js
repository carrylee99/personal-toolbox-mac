import sha1 from "js-sha1";

// 兼容原有 Markdown Case 的稳定文件标识。
export function createHash(name) {
  if (name !== "sha1") {
    throw new Error("未知的 Case 标识算法");
  }
  return { update: value => ({ digest: () => sha1(value) }) };
}
