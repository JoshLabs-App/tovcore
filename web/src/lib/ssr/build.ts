// 打开时才生成的页面（D-132）：正式构建只出外壳 + 数据；本机 dev、或 TOVCORE_STATIC=1 构建（拿来和线上版逐页比对）照旧每页一个文件。
export const SHELL_ONLY = import.meta.env.PROD && process.env.TOVCORE_STATIC !== '1';
