/**
 * 自检夹具：一个「不吃 Ctrl+C」的长跑进程。
 * 用于验证「停止」的兜底强杀：只写 Ctrl+C 停不掉它，必须升级到强杀子进程。
 */
process.on('SIGINT', () => {
  console.log('ignore-sigint: 收到 Ctrl+C，故意忽略')
})

console.log('ignore-sigint: started')
setTimeout(() => {
  console.log('ignore-sigint: finished')
}, 30_000)
