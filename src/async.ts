/**
 * 事件回调里跑异步动作。
 *
 * addEventListener 的回调返回 void，把 async 函数直接塞进去等于丢掉了返回值：
 * 没人接这个 Promise，抛错就变成 unhandled rejection，用户只看到「点了没反应」。
 * 统一包一层 —— 出错只记日志，不打断交互。
 */
export function onAsync<A extends unknown[]>(
  fn: (...args: A) => Promise<void>,
): (...args: A) => void {
  return (...args: A) => {
    void fn(...args).catch((e) =>
      console.warn('[freediving-os] async action failed', e),
    )
  }
}
