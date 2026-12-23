export async function call(op, ...args) {
  try {
    return await window.__TAURI__.core.invoke("dispatch", { op, args });
  } catch (message) {
    const error = new Error(String(message));
    if (message === "ENOENT") {
      error.code = message;
    }
    throw error;
  }
}

// 仅映射虚拟目录。真实的目录、允许的文件和原子替换全部由 Rust 管理。
export const readFile = file => call("file:read", file);
export const writeFile = (file, text) => call("file:write", file, text);
export const access = file => call("file:stat", file);
export const stat = async file => ({ mtime: new Date(await access(file)) });
export const unlink = file => call("file:remove", file);
export const rename = (from, to) => call("file:rename", from, to);
export const copyFile = (from, to) => call("file:copy", from, to);
export const mkdir = async () => {}; // 写操作在验证相对路径后创建父目录。
export const readdir = async dir => (await call("file:list", dir)).map(([name, folder]) => ({
  name, isDirectory: () => folder, isFile: () => !folder
}));
